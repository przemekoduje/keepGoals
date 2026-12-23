from __future__ import annotations

import datetime
import json
import uuid
import urllib.request
import urllib.error
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, status
from pydantic import BaseModel

from src.auth import verify_token
from src.database import get_db
from src.crud import create_note, get_notes_ref
from src.schemas import NoteCreate, NoteResponse
from src.services.ai_service import get_candidate_gemini_keys
from src.services.ai_guard import (
    enforce_ai_quota,
    record_gemini_usage,
    get_user_plan_and_limits,
)
from src.services.storage_service import (
    normalize_image_for_web,
    upload_photo_to_cloud_sync,
    save_media_file_local,
    upload_media_to_cloud_sync,
    make_blob_public_only,
)

router = APIRouter(prefix="/api/v1/live", tags=["live"])

LIVE_MODEL = "gemini-4-live"
AUTH_TOKENS_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/auth_tokens"


class LiveTokenResponse(BaseModel):
    token: str
    model: str
    expires_at: str
    new_session_expires_at: str
    max_duration_seconds: int = 300


class LivePhotoResponse(BaseModel):
    url: str
    caption: str


class LiveVideoResponse(BaseModel):
    media_url: str
    media_type: str


class LiveVideoPublicRequest(BaseModel):
    blob_path: str
    content_type: str = "video/mp4"


class LiveUsageSummary(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    estimated_cost_pln: float = 0.0


class ChecklistItemPayload(BaseModel):
    id: str
    section: str
    label: str
    status: str = "pending"  # pending | ok | issue | na
    notes: Optional[str] = ""


class DefectPayload(BaseModel):
    id: str
    room: str = "Ogólne"
    category: str = "Ogólne"
    severity: str = "medium"  # low | medium | high | critical
    title: str
    description: str
    recommendation: Optional[str] = ""
    photo_url: Optional[str] = None
    timestamp: str = ""


class EvidencePhotoPayload(BaseModel):
    id: str
    room: Optional[str] = ""
    caption: str = "Zdjęcie z przeglądu"
    url: str
    timestamp: str = ""


class TranscriptTurnPayload(BaseModel):
    role: str  # user | assistant
    text: str
    time: str = ""


class ManualVideoPayload(BaseModel):
    name: str = "Wideo z przeglądu"
    media_url: str
    media_type: str = "video/mp4"


class ManualInspectionReportRequest(BaseModel):
    property_label: Optional[str] = ""
    inspection_type: Optional[str] = "annual_building_inspection"
    notes_text: Optional[str] = ""
    raw_transcript: Optional[str] = ""
    photos: List[EvidencePhotoPayload] = []
    videos: List[ManualVideoPayload] = []
    project_id: Optional[str] = None
    is_real_estate: bool = False


class LiveReportRequest(BaseModel):
    property_label: Optional[str] = ""
    inspection_type: Optional[str] = "annual_building_inspection"
    checklist: List[ChecklistItemPayload] = []
    defects: List[DefectPayload] = []
    photos: List[EvidencePhotoPayload] = []
    transcript: List[TranscriptTurnPayload] = []
    duration_seconds: Optional[int] = 0
    is_real_estate: bool = True
    media_url: Optional[str] = None
    media_type: Optional[str] = None
    usage_summary: Optional[LiveUsageSummary] = None


@router.post("/token", response_model=LiveTokenResponse)
def mint_live_ephemeral_token(user: dict = Depends(verify_token), db=Depends(get_db)):
    """
    Wystawia krótkowieczny Ephemeral Token (v1beta/auth_tokens) dla klienta
    przeglądarkowego/mobilnego do bezpośredniego połączenia WebSocket z Gemini 4 Live.
    Klucz GEMINI_API_KEY nigdy nie opuszcza serwera.
    """
    plan, limits, _ = get_user_plan_and_limits(db, user)
    live_max_minutes = int(limits.get("live_max_minutes", 5))

    enforce_ai_quota(db, user, category="live", feature="live_token")
    record_gemini_usage(
        model=LIVE_MODEL,
        quantity=float(live_max_minutes * 60),
        feature_override="live_session_token",
    )
    keys = get_candidate_gemini_keys()
    if not keys:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": "Brak skonfigurowanego klucza GEMINI_API_KEY na serwerze."},
        )

    now = datetime.datetime.now(tz=datetime.timezone.utc)
    expire_time = (now + datetime.timedelta(minutes=live_max_minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")
    new_session_expire_time = (now + datetime.timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%SZ")

    payload = {
        "uses": 1,
        "expireTime": expire_time,
        "newSessionExpireTime": new_session_expire_time,
    }
    body_bytes = json.dumps(payload).encode("utf-8")

    last_error = "Nieznany błąd autoryzacji Gemini Live."
    for key in keys:
        req = urllib.request.Request(
            AUTH_TOKENS_ENDPOINT,
            data=body_bytes,
            headers={
                "x-goog-api-key": key,
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                token_name = data.get("name")
                if token_name:
                    return LiveTokenResponse(
                        token=token_name,
                        model=LIVE_MODEL,
                        expires_at=expire_time,
                        new_session_expires_at=new_session_expire_time,
                        max_duration_seconds=live_max_minutes * 60,
                    )
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            last_error = f"HTTP {e.code}: {err_body[:250]}"
            continue
        except Exception as e:
            last_error = str(e)
            continue

    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail={"message": f"Nie udało się wygenerować tokenu Gemini Live: {last_error}"},
    )


@router.post("/photo", response_model=LivePhotoResponse)
async def upload_live_inspection_photo(
    file: UploadFile = File(...),
    caption: str = Form("Zdjęcie z przeglądu"),
    user: dict = Depends(verify_token),
):
    """
    Zapisuje zdjęcie dowodowe wykonane w trakcie sesji Gemini Live (automatycznie
    przy rejestracji usterki lub ręcznie przyciskiem aparatu) w Firebase Storage.
    """
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": "Pusty plik zdjęcia."},
        )

    file_bytes, mime, ext = normalize_image_for_web(
        file_bytes,
        filename=file.filename or "",
        content_type=file.content_type or "image/jpeg",
    )
    filename = f"live_{uuid.uuid4().hex[:12]}.{ext}"

    cloud_url, _ = upload_photo_to_cloud_sync(file_bytes, filename, mime)
    if not cloud_url:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"message": "Nie udało się zapisać zdjęcia w Firebase Storage."},
        )

    return LivePhotoResponse(url=cloud_url, caption=caption or "Zdjęcie z przeglądu")


@router.post("/video", response_model=LiveVideoResponse)
async def upload_live_archive_video(
    file: UploadFile = File(...),
    user: dict = Depends(verify_token),
):
    """
    Synchronicznie zapisuje archiwalne wideo z sesji przeglądu Gemini Live (<=20 MB)
    w Firebase Storage bez uruchamiania ponownej transkrypcji AI.
    """
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": "Pusty plik wideo."},
        )

    raw_mime = (file.content_type or "video/mp4").split(";")[0].strip() or "video/mp4"
    ext = "webm" if "webm" in raw_mime else "mov" if "quicktime" in raw_mime else "mp4"
    filename = f"live_{uuid.uuid4().hex[:12]}.{ext}"
    filepath, _ = save_media_file_local(file_bytes, filename)
    cloud_url, clean_mime = upload_media_to_cloud_sync(filepath, filename, raw_mime)
    if not cloud_url:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"message": "Nie udało się zapisać archiwalnego wideo w Firebase Storage."},
        )
    return LiveVideoResponse(media_url=cloud_url, media_type=clean_mime)


@router.post("/video-public", response_model=LiveVideoResponse)
def finalize_live_archive_video_public(
    req: LiveVideoPublicRequest,
    user: dict = Depends(verify_token),
):
    """
    Upublicznia duże archiwalne wideo z sesji Gemini Live (>20 MB) wysłane bezpośrednio
    do Firebase Storage przez Signed PUT URL (bez obciążania RAM-u Cloud Run).
    """
    if not req.blob_path.startswith("uploads/"):
        raise HTTPException(status_code=400, detail={"message": "Nieprawidłowa ścieżka pliku w chmurze."})
    try:
        public_url = make_blob_public_only(req.blob_path)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": f"Nie udało się sfinalizować archiwalnego wideo: {str(e)}"},
        )
    clean_mime = (req.content_type or "video/mp4").split(";")[0].strip() or "video/mp4"
    return LiveVideoResponse(media_url=public_url, media_type=clean_mime)


@router.post("/report", response_model=NoteResponse, status_code=status.HTTP_201_CREATED)
def save_live_inspection_report(
    req: LiveReportRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Tworzy pełny Protokół Przeglądu Technicznego jako notatkę KeepGoals,
    z checklistą, wszystkimi usterkami, trwałymi zdjęciami dowodowymi w Firebase Storage
    oraz transkrypcją rozmowy z Gemini 4 Live (gotową do transferu do AgentOS).
    """
    from src.services.inspection_protocols import get_protocol_definition

    uid = user["uid"]
    now_local = datetime.datetime.now().strftime("%d.%m.%Y %H:%M")
    prop_label = (req.property_label or "").strip()
    proto = get_protocol_definition(req.inspection_type or "annual_building_inspection")
    proto_label = proto["label"] if proto else "Przegląd techniczny"
    proto_legal = proto["legal_basis"] if proto else "Prawo budowlane"
    resolved_inspection_type = proto["id"] if proto else "annual_building_inspection"

    title = (
        f"{proto_label}: {prop_label}"
        if prop_label
        else f"{proto_label} ({now_local})"
    )

    ok_count = sum(1 for c in req.checklist if c.status == "ok")
    issue_count = sum(1 for c in req.checklist if c.status == "issue")
    na_count = sum(1 for c in req.checklist if c.status == "na")
    checked_count = ok_count + issue_count + na_count

    sev_labels = {
        "critical": "🔴 Krytyczna",
        "high": "🟠 Wysoka",
        "medium": "🟡 Średnia",
        "low": "🟢 Drobna",
    }
    status_icons = {
        "ok": "✅ Bez uwag",
        "issue": "⚠️ Wykryto uwagi",
        "na": "➖ Nie dotyczy",
        "pending": "⬜ Nie sprawdzono",
    }

    lines = [
        f"# {proto_label}",
        "",
        f"**Podstawa prawna:** {proto_legal}",
        f"**Data przeglądu:** {now_local}",
        "**Tryb:** Gemini 4 Live (wideo + głos w czasie rzeczywistym)",
    ]
    if prop_label:
        lines.append(f"**Obiekt / Lokalizacja:** {prop_label}")
    if req.duration_seconds and req.duration_seconds > 0:
        mins = req.duration_seconds // 60
        secs = req.duration_seconds % 60
        lines.append(f"**Czas trwania:** {mins} min {secs:02d} s")
    if req.media_url:
        lines.append("**Archiwum wideo:** Zapisane w chmurze (dostępne w odtwarzaczu powyżej)")
    if req.usage_summary and req.usage_summary.total_tokens > 0:
        u = req.usage_summary
        lines.append(
            f"**Zużycie Gemini 4 Live:** {u.total_tokens:,} tokenów "
            f"(we: {u.input_tokens:,} / wy: {u.output_tokens:,}) • "
            f"szac. koszt: **~{u.estimated_cost_pln:.2f} zł** (${u.estimated_cost_usd:.3f})"
        )

    lines.append(
        f"**Podsumowanie:** Sprawdzono {checked_count}/{len(req.checklist)} punktów checklisty • "
        f"Zarejestrowane usterki: **{len(req.defects)}** • Zdjęcia dowodowe: **{len(req.photos) + sum(1 for d in req.defects if d.photo_url)}**"
    )
    lines.append("")

    # 1. Lista usterek ze zdjęciami
    if req.defects:
        lines.append(f"## ⚠️ Wykryte Usterki i Nieprawidłowości ({len(req.defects)})")
        lines.append("")
        for idx, d in enumerate(req.defects, start=1):
            sev = sev_labels.get(d.severity, "🟡 Średnia")
            ts_part = f" `[{d.timestamp}]`" if d.timestamp else ""
            lines.append(f"### {idx}. {d.title} — {d.room} ({sev}){ts_part}")
            lines.append(f"- **Kategoria:** {d.category}")
            lines.append(f"- **Opis techniczny:** {d.description}")
            if d.recommendation:
                lines.append(f"- **Zalecenie:** {d.recommendation}")
            if d.photo_url:
                lines.append("")
                lines.append(f"![Usterka {idx}: {d.title} ({d.room})]({d.photo_url})")
            lines.append("")
    else:
        lines.append("## ✅ Stan Techniczny")
        lines.append("Podczas przeglądu na żywo nie zarejestrowano usterek.")
        lines.append("")

    # 2. Checklista przeglądu
    if req.checklist:
        lines.append("## 📋 Checklista Przeglądu Technicznego")
        lines.append("")
        for item in req.checklist:
            icon = status_icons.get(item.status, "⬜ Nie sprawdzono")
            note_suffix = f" — *{item.notes.strip()}*" if item.notes and item.notes.strip() else ""
            checkbox = "x" if item.status in ("ok", "na") else " "
            lines.append(f"- [{checkbox}] **{item.section} — {item.label}**: {icon}{note_suffix}")
        lines.append("")

    # 3. Dodatkowe zdjęcia dowodowe
    defect_urls = {d.photo_url for d in req.defects if d.photo_url}
    extra_photos = [p for p in req.photos if p.url and p.url not in defect_urls]
    if extra_photos:
        lines.append(f"## 📷 Dokumentacja Fotograficzna ({len(extra_photos)})")
        lines.append("")
        for idx, p in enumerate(extra_photos, start=1):
            room_prefix = f"{p.room}: " if p.room else ""
            cap = f"{room_prefix}{p.caption}".strip() or f"Zdjęcie {idx}"
            lines.append(f"![{cap}]({p.url})")
            lines.append("")

    # 4. Pełna transkrypcja do raw_transcript (oraz skrót)
    transcript_lines = []
    for turn in req.transcript:
        who = "Inspektor" if turn.role == "user" else "Gemini Live"
        t_prefix = f"[{turn.time}] " if turn.time else ""
        if turn.text.strip():
            transcript_lines.append(f"{t_prefix}{who}: {turn.text.strip()}")
    raw_transcript = "\n".join(transcript_lines)

    if transcript_lines:
        lines.append("## 💬 Przebieg Rozmowy (Gemini 4 Live)")
        lines.append("")
        for t_line in transcript_lines:
            lines.append(f"- {t_line}")
        lines.append("")

    markdown_content = "\n".join(lines).strip()

    note_in = NoteCreate(
        title=title,
        content=markdown_content,
        note_type="technical_inspection",
        is_pinned=True,
        raw_transcript=raw_transcript or None,
        is_real_estate=req.is_real_estate,
        media_url=req.media_url or None,
        media_type=req.media_type or None,
        processing_status="completed",
        inspection_type=resolved_inspection_type,
    )
    created_note = create_note(db, uid, note_in)

    # Dopisz captured_photos dla pełnej kompatybilności z eksportem do AgentOS
    all_captured = []
    seen = set()
    for idx, d in enumerate(req.defects, start=1):
        if d.photo_url and d.photo_url not in seen:
            all_captured.append({"url": d.photo_url, "caption": f"Usterka {idx}: {d.title} ({d.room})"})
            seen.add(d.photo_url)
    for idx, p in enumerate(req.photos, start=1):
        if p.url and p.url not in seen:
            all_captured.append({"url": p.url, "caption": p.caption or f"Zdjęcie {idx}"})
            seen.add(p.url)

    if all_captured and created_note.get("id"):
        try:
            get_notes_ref(db, uid).document(created_note["id"]).update({
                "captured_photos": all_captured,
            })
        except Exception as e:
            print(f"[Live Report] Ostrzeżenie zapisu captured_photos: {e}")

    return created_note


@router.post("/manual-report", response_model=NoteResponse, status_code=status.HTTP_201_CREATED)
def save_manual_inspection_report(
    req: ManualInspectionReportRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Tworzy notatkę własną z przeglądu budowlanego (tryb testowy / import bez użycia AI):
    z wybranym typem przeglądu, transkrypcją audio, materiałami wideo oraz zdjęciami.
    """
    from src.services.inspection_protocols import get_protocol_definition

    uid = user["uid"]
    now_local = datetime.datetime.now().strftime("%d.%m.%Y %H:%M")
    prop_label = (req.property_label or "").strip()
    notes_text = (req.notes_text or "").strip()
    raw_transcript = (req.raw_transcript or "").strip()

    proto = get_protocol_definition(req.inspection_type or "annual_building_inspection")
    proto_label = proto["label"] if proto else "Przegląd budowlany"
    proto_legal = proto["legal_basis"] if proto else "Prawo budowlane"
    resolved_inspection_type = proto["id"] if proto else "annual_building_inspection"

    title = (
        f"{proto_label}: {prop_label}"
        if prop_label
        else f"{proto_label} (notatka własna • {now_local})"
    )

    primary_video = req.videos[0] if req.videos else None

    lines = [
        f"# {proto_label}",
        "",
        f"**Podstawa prawna:** {proto_legal}",
        f"**Data utworzenia:** {now_local}",
        "**Tryb:** Notatka własna z przeglądu (import materiałów — bez AI)",
    ]
    if prop_label:
        lines.append(f"**Obiekt / Lokalizacja:** {prop_label}")

    summary_parts = []
    if raw_transcript:
        summary_parts.append(f"Transkrypcja: **{len(raw_transcript):,} znaków**")
    if req.videos:
        summary_parts.append(f"Wideo: **{len(req.videos)}**")
    if req.photos:
        summary_parts.append(f"Zdjęcia: **{len(req.photos)}**")
    if summary_parts:
        lines.append(f"**Załączone materiały:** {' • '.join(summary_parts)}")
    lines.append("")

    if notes_text:
        lines.append("## 📝 Uwagi i notatki z oględzin")
        lines.append("")
        lines.append(notes_text)
        lines.append("")

    if req.videos:
        lines.append(f"## 🎥 Materiały wideo z przeglądu ({len(req.videos)})")
        lines.append("")
        for idx, vid in enumerate(req.videos, start=1):
            vid_name = (vid.name or f"Wideo {idx}").strip()
            badge = " *(główne nagranie w odtwarzaczu powyżej)*" if idx == 1 else ""
            lines.append(f"- [{vid_name}]({vid.media_url}){badge}")
        lines.append("")

    if req.photos:
        lines.append(f"## 📷 Dokumentacja fotograficzna ({len(req.photos)})")
        lines.append("")
        for idx, p in enumerate(req.photos, start=1):
            if not p.url:
                continue
            room_prefix = f"{p.room.strip()}: " if p.room and p.room.strip() else ""
            cap = f"{room_prefix}{(p.caption or '').strip()}".strip() or f"Zdjęcie {idx}"
            lines.append(f"![{cap}]({p.url})")
            lines.append("")

    if raw_transcript:
        lines.append("## 🎙️ Transkrypcja audio z przeglądu")
        lines.append("")
        lines.append(raw_transcript)
        lines.append("")

    markdown_content = "\n".join(lines).strip()

    note_in = NoteCreate(
        title=title,
        content=markdown_content,
        note_type="technical_inspection",
        project_id=req.project_id or None,
        project_ids=[req.project_id] if req.project_id else [],
        is_pinned=True,
        raw_transcript=raw_transcript or None,
        is_real_estate=req.is_real_estate,
        media_url=primary_video.media_url if primary_video else None,
        media_type=primary_video.media_type if primary_video else None,
        processing_status="completed",
        inspection_type=resolved_inspection_type,
    )
    created_note = create_note(db, uid, note_in)

    all_captured = []
    seen = set()
    for idx, p in enumerate(req.photos, start=1):
        if p.url and p.url not in seen:
            all_captured.append({"url": p.url, "caption": (p.caption or "").strip() or f"Zdjęcie {idx}"})
            seen.add(p.url)

    if all_captured and created_note.get("id"):
        try:
            get_notes_ref(db, uid).document(created_note["id"]).update({
                "captured_photos": all_captured,
            })
        except Exception as e:
            print(f"[Manual Report] Ostrzeżenie zapisu captured_photos: {e}")

    return created_note
