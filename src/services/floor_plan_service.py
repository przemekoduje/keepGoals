from __future__ import annotations

import base64
import json
import re
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from src.services.ai_service import get_candidate_gemini_keys
from src.services.ai_guard import record_gemini_usage

VALID_ROOM_TYPES = {
    "living",
    "bedroom",
    "kitchen",
    "bathroom",
    "wc",
    "hallway",
    "balcony",
    "storage",
    "other",
}

VALID_WALLS = {"top", "right", "bottom", "left"}
VALID_CUSTOM_WALL_KINDS = {"wall", "partition", "line"}

ROOM_TYPE_LABELS_PL: Dict[str, str] = {
    "living": "Salon",
    "bedroom": "Sypialnia",
    "kitchen": "Kuchnia",
    "bathroom": "Łazienka",
    "wc": "WC",
    "hallway": "Przedpokój",
    "balcony": "Balkon / Loggia",
    "storage": "Garderoba / Pom. gosp.",
    "other": "Pomieszczenie",
}


def _snap_quarter(val: Any, default: float = 0.0, min_v: Optional[float] = None, max_v: Optional[float] = None) -> float:
    try:
        num = float(val)
    except (TypeError, ValueError):
        num = default
    snapped = round(num * 4.0) / 4.0
    if min_v is not None:
        snapped = max(min_v, snapped)
    if max_v is not None:
        snapped = min(max_v, snapped)
    return round(snapped, 2)


def _normalize_openings(raw_list: Any, default_width: float) -> List[Dict[str, Any]]:
    if not isinstance(raw_list, list):
        return []
    result: List[Dict[str, Any]] = []
    for item in raw_list[:6]:
        if not isinstance(item, dict):
            continue
        wall = str(item.get("wall") or "").strip().lower()
        if wall not in VALID_WALLS:
            continue
        try:
            offset = float(item.get("offset", 0.5))
        except (TypeError, ValueError):
            offset = 0.5
        offset = round(max(0.15, min(0.85, offset)), 2)
        try:
            width_m = float(item.get("width_m", default_width))
        except (TypeError, ValueError):
            width_m = default_width
        width_m = round(max(0.5, min(4.0, width_m)), 2)
        item_dict: Dict[str, Any] = {
            "id": str(item.get("id") or f"op_{uuid.uuid4().hex[:8]}"),
            "wall": wall,
            "offset": offset,
            "width_m": width_m,
        }
        swing = str(item.get("swing") or "").strip().lower()
        if swing in ("in", "out"):
            item_dict["swing"] = swing
        result.append(item_dict)
    return result


def _normalize_polygon(raw_poly: Any, max_w: float, max_h: float) -> Optional[List[Dict[str, float]]]:
    if not isinstance(raw_poly, list) or len(raw_poly) < 3:
        return None
    pts: List[Dict[str, float]] = []
    for p in raw_poly[:24]:
        if not isinstance(p, dict):
            continue
        px = _snap_quarter(p.get("x"), default=0.0, min_v=0.0, max_v=max_w)
        py = _snap_quarter(p.get("y"), default=0.0, min_v=0.0, max_v=max_h)
        if not pts or pts[-1]["x"] != px or pts[-1]["y"] != py:
            pts.append({"x": px, "y": py})
    if len(pts) >= 2 and pts[0]["x"] == pts[-1]["x"] and pts[0]["y"] == pts[-1]["y"]:
        pts.pop()
    return pts if len(pts) >= 3 else None


def _room_area_m2(room: Dict[str, Any]) -> float:
    poly = room.get("polygon")
    if isinstance(poly, list) and len(poly) >= 3:
        acc = 0.0
        n = len(poly)
        for i in range(n):
            p1 = poly[i]
            p2 = poly[(i + 1) % n]
            acc += float(p1.get("x", 0)) * float(p2.get("y", 0)) - float(p2.get("x", 0)) * float(p1.get("y", 0))
        return round(abs(acc) * 0.5, 2)
    return round(float(room.get("width", 0)) * float(room.get("height", 0)), 2)


def _normalize_custom_walls(raw_list: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw_list, list):
        return []
    result: List[Dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, w in enumerate(raw_list[:60], start=1):
        if not isinstance(w, dict):
            continue
        x1 = _snap_quarter(w.get("x1"), default=0.0, min_v=-30.0, max_v=40.0)
        y1 = _snap_quarter(w.get("y1"), default=0.0, min_v=-30.0, max_v=40.0)
        x2 = _snap_quarter(w.get("x2"), default=0.0, min_v=-30.0, max_v=40.0)
        y2 = _snap_quarter(w.get("y2"), default=0.0, min_v=-30.0, max_v=40.0)
        if x1 == x2 and y1 == y2:
            continue
        kind = str(w.get("kind") or "wall").strip().lower()
        if kind not in VALID_CUSTOM_WALL_KINDS:
            kind = "wall"
        wid = str(w.get("id") or f"wall_{idx}").strip()
        if not wid or wid in seen_ids:
            wid = f"wall_{idx}_{uuid.uuid4().hex[:4]}"
        seen_ids.add(wid)
        result.append(
            {
                "id": wid,
                "x1": x1,
                "y1": y1,
                "x2": x2,
                "y2": y2,
                "kind": kind,
            }
        )
    return result


def normalize_floor_plan(raw: Any, fallback_title: str = "Rzut poglądowy mieszkania") -> Dict[str, Any]:
    """
    Waliduje, przyciąga do siatki 0,25 m i porządkuje dane rzutu mieszkania (JSON),
    gwarantując poprawne współrzędne (>= 0), wymiary, unikalne ID oraz spójny układ.
    """
    d = raw if isinstance(raw, dict) else {}
    raw_rooms = d.get("rooms") if isinstance(d.get("rooms"), list) else []

    rooms: List[Dict[str, Any]] = []
    seen_ids: set[str] = set()

    for idx, r in enumerate(raw_rooms[:20], start=1):
        if not isinstance(r, dict):
            continue
        rtype = str(r.get("type") or "other").strip().lower()
        if rtype not in VALID_ROOM_TYPES:
            rtype = "other"
        name = str(r.get("name") or ROOM_TYPE_LABELS_PL.get(rtype, f"Pomieszczenie {idx}")).strip()[:48]
        rid = str(r.get("id") or f"room_{idx}").strip()
        if not rid or rid in seen_ids:
            rid = f"room_{idx}_{uuid.uuid4().hex[:4]}"
        seen_ids.add(rid)

        x = _snap_quarter(r.get("x"), default=0.0, min_v=-30.0, max_v=40.0)
        y = _snap_quarter(r.get("y"), default=0.0, min_v=-30.0, max_v=40.0)
        w = _snap_quarter(r.get("width"), default=3.0, min_v=0.75, max_v=18.0)
        h = _snap_quarter(r.get("height"), default=3.0, min_v=0.75, max_v=18.0)

        windows = _normalize_openings(r.get("windows"), default_width=1.5)
        doors = _normalize_openings(r.get("doors"), default_width=0.9)
        polygon = _normalize_polygon(r.get("polygon"), max_w=w, max_h=h)

        room_entry: Dict[str, Any] = {
            "id": rid,
            "name": name or ROOM_TYPE_LABELS_PL.get(rtype, f"Pokój {idx}"),
            "type": rtype,
            "x": x,
            "y": y,
            "width": w,
            "height": h,
            "windows": windows,
            "doors": doors,
        }
        if polygon:
            room_entry["polygon"] = polygon
        rooms.append(room_entry)

    # Domyślny rzut zastępczy, gdyby AI zwróciło pustą listę
    if not rooms:
        rooms = [
            {
                "id": "room_living",
                "name": "Salon",
                "type": "living",
                "x": 0.0,
                "y": 0.0,
                "width": 5.0,
                "height": 4.25,
                "windows": [{"id": "w_1", "wall": "top", "offset": 0.5, "width_m": 2.0}],
                "doors": [{"id": "d_1", "wall": "bottom", "offset": 0.75, "width_m": 0.9}],
            },
            {
                "id": "room_kitchen",
                "name": "Kuchnia",
                "type": "kitchen",
                "x": 5.0,
                "y": 0.0,
                "width": 3.0,
                "height": 3.0,
                "windows": [{"id": "w_2", "wall": "top", "offset": 0.5, "width_m": 1.4}],
                "doors": [{"id": "d_2", "wall": "bottom", "offset": 0.4, "width_m": 0.8}],
            },
            {
                "id": "room_hall",
                "name": "Przedpokój",
                "type": "hallway",
                "x": 0.0,
                "y": 4.25,
                "width": 5.0,
                "height": 1.75,
                "windows": [],
                "doors": [{"id": "d_3", "wall": "bottom", "offset": 0.5, "width_m": 0.9}],
            },
            {
                "id": "room_bath",
                "name": "Łazienka",
                "type": "bathroom",
                "x": 5.0,
                "y": 3.0,
                "width": 3.0,
                "height": 3.0,
                "windows": [],
                "doors": [{"id": "d_4", "wall": "left", "offset": 0.7, "width_m": 0.8}],
            },
        ]

    custom_walls = _normalize_custom_walls(d.get("walls"))

    # Przesuń wszystkie pomieszczenia i własne ściany tak, aby min_x == 0 i min_y == 0
    all_xs = [r["x"] for r in rooms] + [w["x1"] for w in custom_walls] + [w["x2"] for w in custom_walls]
    all_ys = [r["y"] for r in rooms] + [w["y1"] for w in custom_walls] + [w["y2"] for w in custom_walls]
    min_x = min(all_xs) if all_xs else 0.0
    min_y = min(all_ys) if all_ys else 0.0
    if min_x != 0.0 or min_y != 0.0:
        for r in rooms:
            r["x"] = round(r["x"] - min_x, 2)
            r["y"] = round(r["y"] - min_y, 2)
        for w in custom_walls:
            w["x1"] = round(w["x1"] - min_x, 2)
            w["y1"] = round(w["y1"] - min_y, 2)
            w["x2"] = round(w["x2"] - min_x, 2)
            w["y2"] = round(w["y2"] - min_y, 2)

    try:
        north_deg = int(round(float(d.get("north_deg", 0)))) % 360
    except (TypeError, ValueError):
        north_deg = 0

    title = str(d.get("title") or fallback_title).strip()[:120] or fallback_title
    scale_note = str(
        d.get("scale_note") or "Rzut poglądowy (orientacyjny) · wymiary w metrach · siatka 0,25 m"
    ).strip()[:160]
    total_declared = str(d.get("total_area_declared") or "").strip()[:40]

    rendered_image_url = d.get("rendered_image_url")
    if not isinstance(rendered_image_url, str) or not rendered_image_url.strip():
        rendered_image_url = None
    else:
        rendered_image_url = rendered_image_url.strip()

    rendered_image_style = d.get("rendered_image_style")
    if not isinstance(rendered_image_style, str) or not rendered_image_style.strip():
        rendered_image_style = None
    else:
        rendered_image_style = rendered_image_style.strip()

    return {
        "title": title,
        "scale_note": scale_note,
        "north_deg": north_deg,
        "total_area_declared": total_declared or None,
        "rooms": rooms,
        "walls": custom_walls,
        "rendered_image_url": rendered_image_url,
        "rendered_image_style": rendered_image_style,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


def build_floor_plan_generation_prompt(
    note: Dict[str, Any],
    protocol_content: str = "",
    current_floor_plan: Optional[Dict[str, Any]] = None,
    refinement_instruction: str = "",
) -> str:
    """
    Tworzy precyzyjny prompt architektoniczny, który każe Gemini wygenerować (lub poprawić)
    spójny, przylegający, nienachodzący na siebie 2D rzut mieszkania w JSON.
    """
    schema_example = {
        "title": "Rzut poglądowy – 3-pokojowe mieszkanie, Gliwice ul. Ordona 5/34",
        "scale_note": "Rzut poglądowy (orientacyjny) · wymiary w metrach",
        "north_deg": 0,
        "total_area_declared": "64 m²",
        "rooms": [
            {
                "id": "salon",
                "name": "Salon",
                "type": "living",
                "x": 0.0,
                "y": 0.0,
                "width": 5.0,
                "height": 5.0,
                "windows": [{"id": "w1", "wall": "bottom", "offset": 0.5, "width_m": 2.4}],
                "doors": [{"id": "d1", "wall": "right", "offset": 0.3, "width_m": 0.9}],
            },
            {
                "id": "balkon",
                "name": "Balkon",
                "type": "balcony",
                "x": 0.5,
                "y": 5.0,
                "width": 4.0,
                "height": 1.25,
                "windows": [],
                "doors": [],
            },
            {
                "id": "przedpokoj",
                "name": "Przedpokój",
                "type": "hallway",
                "x": 5.0,
                "y": 0.0,
                "width": 2.0,
                "height": 5.0,
                "windows": [],
                "doors": [{"id": "d2", "wall": "top", "offset": 0.5, "width_m": 0.9}],
            },
        ],
    }

    mode_section = ""
    if current_floor_plan and isinstance(current_floor_plan, dict) and current_floor_plan.get("rooms"):
        current_clean = {
            "title": current_floor_plan.get("title"),
            "north_deg": current_floor_plan.get("north_deg", 0),
            "total_area_declared": current_floor_plan.get("total_area_declared"),
            "rooms": current_floor_plan.get("rooms"),
        }
        mode_section = (
            "\n--- AKTUALNY RZUT MIESZKANIA DO MODYFIKACJI ---\n"
            f"{json.dumps(current_clean, ensure_ascii=False, indent=2)}\n"
        )
        if refinement_instruction and refinement_instruction.strip():
            mode_section += (
                "\n--- POLECENIE POPRAWKI OD UŻYTKOWNIKA (PRIORYTET NAJWYŻSZY!) ---\n"
                f"{refinement_instruction.strip()}\n"
                "Zastosuj dokładnie tę zmianę na powyższym rzucie, zachowując resztę układu spójną i przylegającą!\n"
            )
    elif refinement_instruction and refinement_instruction.strip():
        mode_section = (
            "\n--- DODATKOWE WSKAZÓWKI UKŁADU OD UŻYTKOWNIKA ---\n"
            f"{refinement_instruction.strip()}\n"
        )

    return f"""Jesteś architektem wnętrz i specjalistą CAD przygotowującym przejrzysty, realistyczny rzut poglądowy mieszkania (2D) do protokołu odbioru i oferty sprzedaży nieruchomości.

Przeanalizuj poniższą notatkę z oględzin, transkrypcję oraz treść protokołu (i ewentualny bieżący rzut) i zwróć WYŁĄCZNIE poprawny obiekt JSON opisujący wszystkie pomieszczenia mieszkania.

ZASADY GEOMETRYCZNE (KRYTYCZNE!):
1. Układ współrzędnych jest w METRACH (`x` rośnie w prawo, `y` rośnie w dół), wszystkie współrzędne i wymiary MUSZĄ być wielokrotnościami `0.25` m (np. `1.5`, `2.25`, `3.75`, `5.0`).
2. Pomieszczenia MUSZĄ ściśle przylegać do siebie ścianami (np. jeśli Salon ma `x=0, width=5.0`, to sąsiedni Przedpokój zaczyna się dokładnie na `x=5.0`) i NIE MOGĄ na siebie nachodzić (zero nakładających się prostokątów!).
3. Cały obrys mieszkania (bez balkonu) powinien tworzyć zwarty, realistyczny prostokąt lub literę L — typowy polski układ mieszkania z centralnym przedpokojem/korytarzem łączącym pokoje, kuchnię, łazienkę i WC.
4. Jeśli w opisie podano konkretne wymiary (np. „salon 5×5 m”, „dwie sypialnie 2,5×4 m”) lub metraż całkowity (np. „64 m²”), dopasuj wymiary pokoi tak, aby ich suma (bez balkonu!) była maksymalnie zbliżona do podanego metrażu!
5. Balkon / loggia (`type: "balcony"`) musi przylegać na zewnątrz do ściany pokoju, z którego ma wyjście (zwykle salonu).
6. Dozwolone wartości `type`: `"living"`, `"bedroom"`, `"kitchen"`, `"bathroom"`, `"wc"`, `"hallway"`, `"balcony"`, `"storage"`, `"other"`.
7. Okna (`windows`) umieszczaj wyłącznie na ścianach zewnętrznych (nie graniczących z innym pokojem, poza ścianą wychodzącą na balkon). Drzwi (`doors`) umieszczaj na ścianach wejściowych lub łączących z przedpokojem.
8. Ustaw `north_deg` (0 = góra to Północ, 180 = dół to Północ) zgodnie z opisaną ekspozycją okien (np. jeśli salon ma okna na dole `wall: "bottom"` i jest „od strony południowej”, to `north_deg = 0`).
9. Zwróć WYŁĄCZNIE czysty JSON (bez ```json i bez komentarzy).

SCHEMAT JSON:
{json.dumps(schema_example, ensure_ascii=False, indent=2)}
{mode_section}
--- DANE Z OGLĘDZIN MIESZKANIA ---
Tytuł notatki: {note.get("title") or ""}

Treść notatki:
{(note.get("content") or "")[:10000]}

Surowa transkrypcja:
{(note.get("raw_transcript") or "")[:12000]}

Treść protokołu (fragment):
{(protocol_content or "")[:10000]}
"""


def _call_gemini_json_internal(parts: List[Dict[str, Any]], max_output_tokens: int = 4096) -> Tuple[Any, str]:
    candidates = get_candidate_gemini_keys()
    if not candidates:
        raise RuntimeError("Brak skonfigurowanego klucza GEMINI_API_KEY.")

    models = ["gemini-2.5-flash", "gemini-flash-latest", "gemini-3.5-flash-lite"]
    last_err: Optional[Exception] = None

    for key in candidates:
        key_invalid = False
        for model in models:
            if key_invalid:
                break
            for attempt in range(2):
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
                    payload = {
                        "contents": [{"role": "user", "parts": parts}],
                        "generationConfig": {
                            "temperature": 0.15,
                            "maxOutputTokens": max_output_tokens,
                            "responseMimeType": "application/json",
                        },
                    }
                    req = urllib.request.Request(
                        url,
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=60) as resp:
                        result = json.loads(resp.read().decode("utf-8"))

                    cand_list = result.get("candidates") or []
                    if cand_list:
                        out_parts = cand_list[0].get("content", {}).get("parts", [])
                        raw_text = "".join(p.get("text", "") for p in out_parts).strip()
                        if raw_text:
                            raw_text = re.sub(r"^```json\s*", "", raw_text)
                            raw_text = re.sub(r"^```\s*", "", raw_text)
                            raw_text = re.sub(r"\s*```$", "", raw_text).strip()
                            um = result.get("usageMetadata") or {}
                            record_gemini_usage(
                                model,
                                int(um.get("promptTokenCount", 0) or 0),
                                int(um.get("candidatesTokenCount", 0) or 0),
                                feature_override="floor_plan_json",
                            )
                            return json.loads(raw_text), model
                    break
                except urllib.error.HTTPError as e:
                    err_body = ""
                    try:
                        err_body = e.read().decode("utf-8", errors="ignore")[:300]
                    except Exception:
                        pass
                    last_err = RuntimeError(f"Gemini HTTP {e.code} ({model}): {err_body}")
                    if e.code in (401, 403) or (
                        e.code == 400
                        and any(tok in err_body for tok in ("API key not valid", "API_KEY_INVALID"))
                    ):
                        key_invalid = True
                        break
                    if e.code in (429, 503) and attempt == 0:
                        time.sleep(2.0)
                        continue
                    break
                except Exception as e:
                    last_err = e
                    break

    raise RuntimeError(f"Nie udało się wygenerować rzutu 2D w Gemini: {last_err}")


def generate_floor_plan_from_note(
    note: Dict[str, Any],
    protocol_content: str = "",
    current_floor_plan: Optional[Dict[str, Any]] = None,
    refinement_instruction: str = "",
    fallback_title: str = "Rzut poglądowy mieszkania",
) -> Tuple[Dict[str, Any], str]:
    """
    Generuje lub modyfikuje ustrukturyzowany rzut mieszkania 2D (JSON) przez Gemini.
    Zachowuje ewentualny istniejący `rendered_image_url`, jeśli użytkownik nie nadpisuje go jeszcze nowym renderem.
    """
    prompt = build_floor_plan_generation_prompt(
        note=note,
        protocol_content=protocol_content,
        current_floor_plan=current_floor_plan,
        refinement_instruction=refinement_instruction,
    )
    parsed, model_used = _call_gemini_json_internal([{"text": prompt}], max_output_tokens=4096)
    normalized = normalize_floor_plan(parsed, fallback_title=fallback_title)
    if current_floor_plan and isinstance(current_floor_plan, dict):
        if not normalized.get("rendered_image_url") and current_floor_plan.get("rendered_image_url"):
            normalized["rendered_image_url"] = current_floor_plan.get("rendered_image_url")
            normalized["rendered_image_style"] = current_floor_plan.get("rendered_image_style")
        if not normalized.get("walls") and isinstance(current_floor_plan.get("walls"), list):
            normalized["walls"] = _normalize_custom_walls(current_floor_plan.get("walls"))
    return normalized, model_used


def generate_furnished_floor_plan_image(
    floor_plan: Dict[str, Any],
    sketch_png_bytes: Optional[bytes] = None,
    style: str = "2d_furnished",
    extra_notes: str = "",
) -> Tuple[bytes, str, str]:
    """
    Wariant B: Na podstawie edytowanego rzutu 2D (oraz jego obrazu referencyjnego PNG)
    generuje profesjonalną, marketingową wizualizację rzutu mieszkania z meblami
    przez Gemini Image (Nano Banana: gemini-3.1-flash-image -> fallback gemini-2.5-flash-image).
    """
    candidates = get_candidate_gemini_keys()
    if not candidates:
        raise RuntimeError("Brak skonfigurowanego klucza GEMINI_API_KEY.")

    rooms = floor_plan.get("rooms") or []
    room_lines: List[str] = []
    for r in rooms:
        area = round(_room_area_m2(r), 1)
        shape_note = " (kształt nieregularny/wielokątny wg szkicu)" if r.get("polygon") else ""
        room_lines.append(
            f"- {r.get('name', 'Pomieszczenie')} ({r.get('type', 'other')}){shape_note}: "
            f"{r.get('width')} m × {r.get('height')} m ({area} m²), "
            f"pozycja ({r.get('x')}, {r.get('y')})"
        )
    rooms_summary = "\n".join(room_lines)

    is_3d = style == "3d_isometric"
    if is_3d:
        style_desc = (
            "Create a clean, bright, high-end architectural 3D ISOMETRIC CUTAWAY FLOOR PLAN (dollhouse view, 35-degree angle) "
            "for a Polish real estate sales listing. White studio background, soft natural daylight shadows, modern Scandinavian-style "
            "furniture matching each room's function (sofa, coffee table, TV unit in living room; beds and wardrobes in bedrooms; "
            "kitchen cabinets, counter, sink, stove in kitchen; bathtub/shower, sink, washing machine in bathroom; toilet in WC; "
            "balcony chairs/plants on balcony), realistic warm oak wood floors in living areas and light stone tiles in wet areas. "
            "Include subtle, crisp Polish room labels with m² (matching the reference floor plan exactly)."
        )
    else:
        style_desc = (
            "Create a clean, bright, high-end architectural TOP-DOWN 2D FURNISHED FLOOR PLAN (strictly orthographic 90-degree overhead view) "
            "for a Polish real estate brochure and listing. Pure white background, crisp dark charcoal architectural walls with clear white "
            "window glazing and door swing arcs, soft drop shadows, modern tasteful furniture layout in every room (sofa, rug, dining/coffee "
            "table in living room; beds and wardrobes in bedrooms; kitchen counter, sink, cooktop, fridge in kitchen; bathtub/shower, vanity "
            "in bathroom; toilet in WC; outdoor seating/plants on balcony), warm light wood flooring in rooms and light tiles in kitchen/bathroom. "
            "Keep crisp, readable Polish room names and m² labels matching the exact layout of the reference sketch."
        )

    extra_block = f"\nAdditional styling notes from user: {extra_notes.strip()}\n" if extra_notes and extra_notes.strip() else ""

    prompt = f"""{style_desc}

CRITICAL LAYOUT FIDELITY:
- You MUST follow the EXACT spatial arrangement, wall positions, room proportions, room adjacency, balcony position, windows, and doors shown in the attached 2D schematic floor plan!
- Do NOT invent extra rooms, do NOT move rooms to different sides, and do NOT change the apartment footprint.
- Make it look like a luxury European real estate marketing floor plan ready to publish on Otodom / real estate agency website.

EXACT ROOMS LIST:
{rooms_summary}
{extra_block}"""

    parts: List[Dict[str, Any]] = []
    if sketch_png_bytes:
        parts.append(
            {
                "inline_data": {
                    "mime_type": "image/png",
                    "data": base64.b64encode(sketch_png_bytes).decode("utf-8"),
                }
            }
        )
    parts.append({"text": prompt})

    image_models = ["gemini-3.1-flash-image", "gemini-2.5-flash-image"]
    last_err: Optional[Exception] = None

    for key in candidates:
        key_invalid = False
        for model in image_models:
            if key_invalid:
                break
            for attempt in range(2):
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
                    payload = {
                        "contents": [{"role": "user", "parts": parts}],
                        "generationConfig": {
                            "responseModalities": ["IMAGE", "TEXT"],
                        },
                    }
                    req = urllib.request.Request(
                        url,
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=120) as resp:
                        result = json.loads(resp.read().decode("utf-8"))

                    for cand in result.get("candidates") or []:
                        for part in cand.get("content", {}).get("parts", []):
                            inline = part.get("inlineData") or part.get("inline_data")
                            if isinstance(inline, dict) and inline.get("data"):
                                img_bytes = base64.b64decode(inline["data"])
                                mime = inline.get("mimeType") or inline.get("mime_type") or "image/png"
                                um = result.get("usageMetadata") or {}
                                record_gemini_usage(
                                    model,
                                    int(um.get("promptTokenCount", 0) or 0),
                                    int(um.get("candidatesTokenCount", 0) or 0),
                                    quantity=1.0,
                                    feature_override="floor_plan_render_visual",
                                )
                                return img_bytes, mime, model
                    last_err = RuntimeError(f"Model {model} nie zwrócił obrazu w odpowiedzi.")
                    break
                except urllib.error.HTTPError as e:
                    err_body = ""
                    try:
                        err_body = e.read().decode("utf-8", errors="ignore")[:350]
                    except Exception:
                        pass
                    last_err = RuntimeError(f"Gemini Image HTTP {e.code} ({model}): {err_body}")
                    print(f"[FloorPlan Visual] {last_err}")
                    if e.code in (401, 403) or (
                        e.code == 400
                        and any(tok in err_body for tok in ("API key not valid", "API_KEY_INVALID"))
                    ):
                        key_invalid = True
                        break
                    if e.code in (429, 503) and attempt == 0:
                        time.sleep(2.5)
                        continue
                    break
                except Exception as e:
                    last_err = e
                    print(f"[FloorPlan Visual] Błąd ({model}): {e}")
                    break

    raise RuntimeError(f"Nie udało się wygenerować wizualizacji rzutu (AI Image): {last_err}")
