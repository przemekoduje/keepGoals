from __future__ import annotations

import base64
import html
import mimetypes
import os
import re
import tempfile
import unicodedata
import urllib.parse
import zipfile
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

import httpx
from src.services.storage_service import _get_bucket


def sanitize_filename(name: str, max_len: int = 60, fallback: str = "material") -> str:
    """Zamienia tytuł / nazwę pliku na bezpieczną nazwę dla Windows i macOS."""
    raw = (name or "").strip()
    if not raw:
        return fallback
    # Zamiana polskich znaków na ASCII
    pl_map = str.maketrans("ąćęłńóśźżĄĆĘŁŃÓŚŹŻ", "acelnoszzACELNOSZZ")
    raw = raw.translate(pl_map)
    normalized = unicodedata.normalize("NFKD", raw).encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", normalized).strip("._-")
    if not cleaned:
        return fallback
    return cleaned[:max_len]


def _guess_extension(url: str, content_type: str = "", default_ext: str = ".bin") -> str:
    clean_mime = (content_type or "").split(";")[0].strip().lower()
    mime_map = {
        "video/mp4": ".mp4",
        "video/webm": ".webm",
        "video/quicktime": ".mov",
        "audio/mpeg": ".mp3",
        "audio/mp4": ".m4a",
        "audio/webm": ".webm",
        "audio/wav": ".wav",
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "application/pdf": ".pdf",
    }
    if clean_mime in mime_map:
        return mime_map[clean_mime]

    parsed_path = urllib.parse.urlparse(url).path
    if "." in os.path.basename(parsed_path):
        ext = os.path.splitext(parsed_path)[1].lower()
        if 1 < len(ext) <= 6 and re.match(r"^\.[a-z0-9]+$", ext):
            return ext

    guessed = mimetypes.guess_extension(clean_mime) if clean_mime else None
    return guessed or default_ext


def _extract_blob_path_from_url(url: str) -> Optional[str]:
    """Wyciąga ścieżkę obiektu w Firebase Storage z publicznego lub podpisanego URL-a."""
    if not url or not url.startswith("http"):
        return None
    parsed = urllib.parse.urlparse(url)
    host = parsed.netloc.lower()

    if "storage.googleapis.com" in host:
        parts = parsed.path.lstrip("/").split("/", 1)
        if len(parts) == 2:
            return urllib.parse.unquote(parts[1])

    if "firebasestorage.googleapis.com" in host and "/o/" in parsed.path:
        encoded = parsed.path.split("/o/", 1)[1]
        return urllib.parse.unquote(encoded)

    return None


def fetch_media_bytes(url: str) -> Tuple[Optional[bytes], str]:
    """
    Pobiera bajty pliku multimedialnego z data-URI, lokalnego /uploads,
    Firebase Storage (przez Admin SDK) lub HTTP(S).
    Zwraca (bytes | None, content_type).
    """
    if not url:
        return None, "application/octet-stream"

    # 1. Data URI
    if url.startswith("data:"):
        match = re.match(r"^data:([^;]+);base64,(.+)$", url, re.DOTALL)
        if not match:
            return None, "application/octet-stream"
        try:
            return base64.b64decode(match.group(2)), match.group(1)
        except Exception:
            return None, "application/octet-stream"

    # 2. Lokalny plik /uploads/...
    if url.startswith("/uploads/"):
        rel = url.lstrip("/")
        if os.path.isfile(rel):
            mime, _ = mimetypes.guess_type(rel)
            with open(rel, "rb") as f:
                return f.read(), mime or "application/octet-stream"
        return None, "application/octet-stream"

    # 3. Firebase Storage Admin SDK (najszybsze i bez limitów CORS)
    blob_path = _extract_blob_path_from_url(url)
    if blob_path:
        try:
            bucket = _get_bucket()
            if bucket:
                blob = bucket.blob(blob_path)
                if blob.exists():
                    blob.reload()
                    return blob.download_as_bytes(), blob.content_type or "application/octet-stream"
        except Exception as e:
            print(f"[Export] Fallback HTTP dla {blob_path}: {e}")

    # 4. Zdalny HTTP(S)
    if url.startswith("http://") or url.startswith("https://"):
        try:
            with httpx.Client(timeout=45.0, follow_redirects=True) as client:
                resp = client.get(url)
                if resp.status_code == 200:
                    ct = resp.headers.get("content-type", "application/octet-stream")
                    return resp.content, ct
        except Exception as e:
            print(f"[Export] Błąd pobierania {url}: {e}")

    return None, "application/octet-stream"


def _markdown_to_simple_html(md: str) -> str:
    """Lekki, deterministyczny konwerter Markdown (nagłówki, listy, tabele, pogrubienia) na czysty HTML do druku/Worda."""
    lines = (md or "").replace("\r\n", "\n").split("\n")
    out: List[str] = []
    in_list = False
    in_table = False
    table_header_done = False

    def _inline(text: str) -> str:
        s = html.escape(text)
        # Usuń linki do obrazków (zdjęcia są w osobnym folderze 02_Zdjecia)
        s = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"<em>[Zdjęcie: \1]</em>", s)
        s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
        s = re.sub(r"\*([^*]+)\*", r"<em>\1</em>", s)
        return s

    for line in lines:
        stripped = line.strip()

        # Tabele Markdown
        if stripped.startswith("|") and stripped.endswith("|"):
            if in_list:
                out.append("</ul>")
                in_list = False
            cells = [c.strip() for c in stripped.strip("|").split("|")]
            if all(re.match(r"^:?-{2,}:?$", c) for c in cells if c):
                table_header_done = True
                continue
            if not in_table:
                out.append("<table>")
                in_table = True
                table_header_done = False
            tag = "th" if not table_header_done else "td"
            row_html = "".join(f"<{tag}>{_inline(c)}</{tag}>" for c in cells)
            out.append(f"<tr>{row_html}</tr>")
            continue
        elif in_table:
            out.append("</table>")
            in_table = False
            table_header_done = False

        if not stripped:
            if in_list:
                out.append("</ul>")
                in_list = False
            continue

        if stripped.startswith("### "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<h3>{_inline(stripped[4:])}</h3>")
        elif stripped.startswith("## "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<h2>{_inline(stripped[3:])}</h2>")
        elif stripped.startswith("# "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<h1>{_inline(stripped[2:])}</h1>")
        elif re.match(r"^[-*•]\s+", stripped):
            if not in_list:
                out.append("<ul>")
                in_list = True
            bullet_text = re.sub(r"^[-*•]\s+", "", stripped)
            out.append(f"<li>{_inline(bullet_text)}</li>")
        else:
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<p>{_inline(stripped)}</p>")

    if in_list:
        out.append("</ul>")
    if in_table:
        out.append("</table>")

    return "\n".join(out)


def render_printable_html(title: str, markdown_body: str, subtitle: str = "") -> str:
    """Tworzy samodzielny dokument HTML gotowy do otwarcia w przeglądarce (Ctrl+P -> PDF) lub Microsoft Word."""
    body_html = _markdown_to_simple_html(markdown_body)
    safe_title = html.escape(title or "Dokument KeepGoals")
    safe_sub = html.escape(subtitle)
    return f"""<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <title>{safe_title}</title>
  <style>
    body {{ font-family: "Segoe UI", Arial, sans-serif; color: #191C23; max-width: 900px; margin: 32px auto; padding: 0 24px; line-height: 1.55; font-size: 14px; }}
    h1 {{ font-size: 22px; border-bottom: 2px solid #005BBF; padding-bottom: 8px; margin-bottom: 6px; }}
    .meta {{ color: #5F6368; font-size: 12px; margin-bottom: 24px; }}
    h2 {{ font-size: 17px; margin-top: 24px; color: #003A75; }}
    h3 {{ font-size: 15px; margin-top: 18px; }}
    table {{ width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px; }}
    th, td {{ border: 1px solid #DADCE0; padding: 8px 10px; text-align: left; vertical-align: top; }}
    th {{ background: #F1F4F9; font-weight: 600; }}
    ul {{ padding-left: 20px; }}
    li {{ margin-bottom: 4px; }}
    @media print {{ body {{ margin: 0; max-width: none; }} }}
  </style>
</head>
<body>
  <h1>{safe_title}</h1>
  <div class="meta">{safe_sub}</div>
  {body_html}
</body>
</html>"""


def collect_note_allowed_urls(db, uid: str, note: Dict[str, Any], note_id: str) -> set[str]:
    """Zbiera wszystkie dozwolone URL-e należące do tej notatki (ochrona anty-SSRF)."""
    allowed: set[str] = set()
    if note.get("media_url"):
        allowed.add(str(note["media_url"]).strip())

    content = note.get("content") or ""
    for m in re.finditer(r"!\[[^\]]*\]\(([^)]+)\)", content):
        u = m.group(1).strip()
        if u:
            allowed.add(u)

    for p in note.get("captured_photos") or []:
        u = (p.get("url") or "").strip()
        if u:
            allowed.add(u)

    # Sprawdź także podkolekcję sources i generated_documents
    if db:
        try:
            note_ref = db.collection("users").document(uid).collection("notes").document(note_id)
            for snap in note_ref.collection("sources").stream():
                s = snap.to_dict() or {}
                if s.get("url"):
                    allowed.add(str(s["url"]).strip())
            for snap in note_ref.collection("generated_documents").stream():
                gd = snap.to_dict() or {}
                for m in re.finditer(r"!\[[^\]]*\]\(([^)]+)\)", gd.get("markdown") or gd.get("content") or ""):
                    u = m.group(1).strip()
                    if u:
                        allowed.add(u)
        except Exception:
            pass

    return allowed


def build_note_zip_tempfile(
    db,
    uid: str,
    note_id: str,
    note: Dict[str, Any],
    include_media: bool = True,
) -> Tuple[str, str]:
    """
    Buduje kompletne archiwum .ZIP w pliku tymczasowym (oszczędność RAM na Cloud Run):
      01_Protokol/   -> protokoły (HTML do druku/PDF/Word + Markdown) + Notatka + Transkrypcja
      02_Zdjecia/    -> wszystkie zdjęcia z notatki i z nagrywania (ZIP_STORED)
      03_Nagrania/   -> surowe wideo / audio (gdy include_media=True, ZIP_STORED)
      04_Zalaczniki/ -> pliki źródłowe PDF/dokumenty (ZIP_STORED)
    Zwraca (ścieżka_pliku_tmp, sugerowana_nazwa_pliku_zip).
    """
    created_raw = note.get("created_at")
    if isinstance(created_raw, datetime):
        date_prefix = created_raw.strftime("%Y-%m-%d")
    else:
        date_prefix = datetime.utcnow().strftime("%Y-%m-%d")

    raw_title = (note.get("title") or "Notatka_KeepGoals").strip()
    safe_title = sanitize_filename(raw_title, max_len=50, fallback="Notatka")
    root_folder = f"{date_prefix}_{safe_title}"
    zip_filename = f"{root_folder}.zip"

    tmp = tempfile.NamedTemporaryFile(prefix="keepgoals_export_", suffix=".zip", delete=False)
    tmp_path = tmp.name
    tmp.close()

    with zipfile.ZipFile(tmp_path, mode="w", allowZip64=True) as zf:
        # 1. Notatka główna (HTML do druku/Worda + Markdown)
        content_md = note.get("content") or ""
        note_html = render_printable_html(
            title=raw_title,
            markdown_body=content_md,
            subtitle=f"Wyeksportowano z KeepGoals · Data utworzenia: {date_prefix}",
        )
        zf.writestr(
            f"{root_folder}/01_Protokol/{safe_title}_Notatka.html",
            note_html.encode("utf-8"),
            compress_type=zipfile.ZIP_DEFLATED,
        )
        zf.writestr(
            f"{root_folder}/01_Protokol/{safe_title}_Notatka.md",
            f"# {raw_title}\n\n{content_md}".encode("utf-8"),
            compress_type=zipfile.ZIP_DEFLATED,
        )

        # Transkrypcja
        raw_transcript = (note.get("raw_transcript") or "").strip()
        if raw_transcript:
            zf.writestr(
                f"{root_folder}/01_Protokol/Transkrypcja.txt",
                raw_transcript.encode("utf-8"),
                compress_type=zipfile.ZIP_DEFLATED,
            )

        # Wygenerowane protokoły (podkolekcja generated_documents)
        extra_image_urls: List[Tuple[str, str]] = []
        if db:
            try:
                note_ref = db.collection("users").document(uid).collection("notes").document(note_id)
                for idx, snap in enumerate(note_ref.collection("generated_documents").stream(), start=1):
                    gd = snap.to_dict() or {}
                    gd_title = gd.get("title") or gd.get("document_type") or f"Protokol_{idx}"
                    gd_md = gd.get("markdown") or gd.get("content") or ""
                    if not gd_md.strip():
                        continue
                    safe_gd = sanitize_filename(gd_title, max_len=45, fallback=f"Protokol_{idx}")
                    gd_html = render_printable_html(
                        title=gd_title,
                        markdown_body=gd_md,
                        subtitle=f"Protokół KeepGoals · {date_prefix}",
                    )
                    zf.writestr(
                        f"{root_folder}/01_Protokol/{idx:02d}_{safe_gd}.html",
                        gd_html.encode("utf-8"),
                        compress_type=zipfile.ZIP_DEFLATED,
                    )
                    zf.writestr(
                        f"{root_folder}/01_Protokol/{idx:02d}_{safe_gd}.md",
                        gd_md.encode("utf-8"),
                        compress_type=zipfile.ZIP_DEFLATED,
                    )
                    for m in re.finditer(r"!\[([^\]]*)\]\(([^)]+)\)", gd_md):
                        extra_image_urls.append((m.group(1) or f"protokol_foto_{idx}", m.group(2).strip()))
            except Exception as e:
                print(f"[Export ZIP] Błąd odczytu generated_documents: {e}")

        # 2. Zdjęcia (captured_photos + inline Markdown + zdjęcia z protokołów) — ZIP_STORED!
        photo_entries: List[Tuple[str, str]] = []
        seen_photo_urls: set[str] = set()

        for m in re.finditer(r"!\[([^\]]*)\]\(([^)]+)\)", content_md):
            u = m.group(2).strip()
            if u and u not in seen_photo_urls:
                seen_photo_urls.add(u)
                photo_entries.append((m.group(1) or "zdjecie", u))

        for p in note.get("captured_photos") or []:
            u = (p.get("url") or "").strip()
            if u and u not in seen_photo_urls:
                seen_photo_urls.add(u)
                photo_entries.append((p.get("caption") or "zdjecie_wideo", u))

        for label, u in extra_image_urls:
            if u and u not in seen_photo_urls:
                seen_photo_urls.add(u)
                photo_entries.append((label, u))

        for idx, (label, u) in enumerate(photo_entries, start=1):
            data, ct = fetch_media_bytes(u)
            if not data:
                continue
            ext = _guess_extension(u, ct, ".jpg")
            safe_lbl = sanitize_filename(label, max_len=35, fallback="zdjecie")
            zf.writestr(
                f"{root_folder}/02_Zdjecia/{idx:02d}_{safe_lbl}{ext}",
                data,
                compress_type=zipfile.ZIP_STORED,
            )

        # 3. Surowe nagranie wideo / audio (opcjonalne, domyślnie włączone) — ZIP_STORED!
        if include_media and note.get("media_url"):
            m_url = str(note["media_url"]).strip()
            m_type = str(note.get("media_type") or "")
            data, ct = fetch_media_bytes(m_url)
            if data:
                default_ext = ".mp4" if "video" in m_type.lower() else ".m4a"
                ext = _guess_extension(m_url, ct or m_type, default_ext)
                prefix = "nagranie_wideo" if "video" in (ct + m_type).lower() else "nagranie_audio"
                zf.writestr(
                    f"{root_folder}/03_Nagrania/{prefix}_{safe_title}{ext}",
                    data,
                    compress_type=zipfile.ZIP_STORED,
                )

        # 4. Załączniki źródłowe (sources) — ZIP_STORED!
        if db:
            try:
                note_ref = db.collection("users").document(uid).collection("notes").document(note_id)
                for idx, snap in enumerate(note_ref.collection("sources").stream(), start=1):
                    src_doc = snap.to_dict() or {}
                    s_url = (src_doc.get("url") or "").strip()
                    if not s_url:
                        continue
                    data, ct = fetch_media_bytes(s_url)
                    if not data:
                        continue
                    s_name = src_doc.get("name") or f"zalacznik_{idx}"
                    ext = _guess_extension(s_url, ct, ".pdf")
                    safe_s = sanitize_filename(os.path.splitext(s_name)[0], max_len=45, fallback=f"zalacznik_{idx}")
                    zf.writestr(
                        f"{root_folder}/04_Zalaczniki/{idx:02d}_{safe_s}{ext}",
                        data,
                        compress_type=zipfile.ZIP_STORED,
                    )
            except Exception as e:
                print(f"[Export ZIP] Błąd odczytu sources: {e}")

    return tmp_path, zip_filename
