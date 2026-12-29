from __future__ import annotations

import base64
import html
import io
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
from PIL import Image, ImageOps
from src.services.storage_service import _get_bucket


def sanitize_filename(name: str, max_len: int = 60, fallback: str = "material") -> str:
    """Zamienia tytuł / nazwę pliku na bezpieczną nazwę dla Windows i macOS."""
    raw = (name or "").strip()
    if not raw:
        return fallback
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
    Firebase Storage (Admin SDK) lub HTTP(S).
    """
    if not url:
        return None, "application/octet-stream"

    if url.startswith("data:"):
        match = re.match(r"^data:([^;]+);base64,(.+)$", url, re.DOTALL)
        if not match:
            return None, "application/octet-stream"
        try:
            return base64.b64decode(match.group(2)), match.group(1)
        except Exception:
            return None, "application/octet-stream"

    if url.startswith("/uploads/"):
        rel = url.lstrip("/")
        if os.path.isfile(rel):
            mime, _ = mimetypes.guess_type(rel)
            with open(rel, "rb") as f:
                return f.read(), mime or "application/octet-stream"
        return None, "application/octet-stream"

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


def _image_url_to_embedded_data_uri(url: str, max_dim: int = 1280) -> Optional[str]:
    """Pobiera zdjęcie, normalizuje orientację EXIF i kompresuje do lekkiego JPEG data-URI pod PDF."""
    raw_bytes, _ = fetch_media_bytes(url)
    if not raw_bytes:
        return None
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            elif img.mode == "L":
                img = img.convert("RGB")
            img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=84, optimize=True)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            return f"data:image/jpeg;base64,{b64}"
    except Exception as e:
        print(f"[Export PDF] Nie udało się przekonwertować zdjęcia {url}: {e}")
        return None


def _markdown_to_pdf_html(md: str) -> str:
    """Konwertuje Markdown protokołu (nagłówki, listy, tabele, obrazy inline) na HTML pod WeasyPrint."""
    lines = (md or "").replace("\r\n", "\n").split("\n")
    out: List[str] = []
    in_list = False
    in_table = False
    table_header_done = False

    def _inline(text: str) -> str:
        # Najpierw obsługujemy obrazki inline ![alt](url) -> osadzone <img>
        img_tokens: List[Tuple[str, str]] = []

        def _replace_img(m: re.Match) -> str:
            alt = m.group(1) or "Zdjęcie"
            src = m.group(2).strip()
            data_uri = _image_url_to_embedded_data_uri(src)
            if not data_uri:
                return f"[Zdjęcie: {alt}]"
            token = f"@@IMG_{len(img_tokens)}@@"
            img_tokens.append(
                (
                    token,
                    f'<figure class="inline-photo"><img src="{data_uri}" alt="{html.escape(alt)}" /><figcaption>{html.escape(alt)}</figcaption></figure>',
                )
            )
            return token

        replaced = re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", _replace_img, text)
        s = html.escape(replaced)
        s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
        s = re.sub(r"\*([^*]+)\*", r"<em>\1</em>", s)
        for token, figure_html in img_tokens:
            s = s.replace(token, figure_html)
        return s

    for line in lines:
        stripped = line.strip()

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


def render_protocol_pdf_bytes(gd: Dict[str, Any], date_prefix: str) -> bytes:
    """
    Renderuje wygenerowany protokół (treść Markdown + okładka + rzut 2D/wizualizacja
    + załączniki zdjęciowe z podpisami) do pełnego pliku PDF przez WeasyPrint.
    """
    from weasyprint import HTML

    title = (gd.get("title") or gd.get("document_type_label") or "Protokół").strip()
    protocol_no = (gd.get("protocol_number") or "").strip()
    subtitle_parts = [f"KeepGoals · {date_prefix}"]
    if protocol_no:
        subtitle_parts.insert(0, f"Nr protokołu: {protocol_no}")
    subtitle = " · ".join(subtitle_parts)

    # 1. Zdjęcie okładkowe
    cover_html = ""
    cover_url = (gd.get("cover_photo_url") or "").strip()
    if cover_url:
        cover_uri = _image_url_to_embedded_data_uri(cover_url, max_dim=1400)
        if cover_uri:
            cover_html = f'<div class="cover-wrap"><img src="{cover_uri}" alt="Zdjęcie obiektu" /></div>'

    # 2. Główna treść protokołu (Markdown + ewentualne zdjęcia inline)
    md_body = gd.get("markdown") or gd.get("content") or ""
    body_html = _markdown_to_pdf_html(md_body)

    # 3. Rzut 2D / wizualizacja (jeśli zapisane w floor_plan)
    floor_plan_html = ""
    fp = gd.get("floor_plan")
    if isinstance(fp, dict):
        fp_urls: List[Tuple[str, str]] = []
        for key, label in [
            ("png_url", "Rzut techniczny 2D"),
            ("rendered_image_url", "Wizualizacja rzutu"),
            ("visual_url", "Wizualizacja rzutu"),
            ("image_url", "Rzut pomieszczeń"),
        ]:
            u = (fp.get(key) or "").strip()
            if u and not any(existing_u == u for _, existing_u in fp_urls):
                fp_urls.append((label, u))
        if fp_urls:
            blocks = []
            for label, u in fp_urls:
                uri = _image_url_to_embedded_data_uri(u, max_dim=1400)
                if uri:
                    blocks.append(
                        f'<figure class="fp-figure"><img src="{uri}" alt="{html.escape(label)}" /><figcaption>{html.escape(label)}</figcaption></figure>'
                    )
            if blocks:
                floor_plan_html = (
                    '<section class="appendix"><h2>Rzut i wizualizacja</h2>'
                    + "".join(blocks)
                    + "</section>"
                )

    # 4. Załączniki zdjęciowe protokołu (attachments)
    attachments_html = ""
    attachments = gd.get("attachments") or []
    if isinstance(attachments, list) and attachments:
        cards = []
        for idx, att in enumerate(attachments, start=1):
            if not isinstance(att, dict):
                continue
            u = (att.get("url") or att.get("image_url") or "").strip()
            if not u:
                continue
            uri = _image_url_to_embedded_data_uri(u, max_dim=1100)
            if not uri:
                continue
            caption = (
                att.get("caption")
                or att.get("title")
                or att.get("section")
                or f"Załącznik fotograficzny nr {idx}"
            )
            section_tag = (att.get("section") or "").strip()
            cap_text = (
                f"<strong>Fot. {idx}.</strong> {html.escape(str(caption))}"
                + (
                    f' <span class="sec-tag">({html.escape(section_tag)})</span>'
                    if section_tag and section_tag.lower() not in str(caption).lower()
                    else ""
                )
            )
            cards.append(
                f'<figure class="photo-card"><img src="{uri}" alt="Fot. {idx}" /><figcaption>{cap_text}</figcaption></figure>'
            )
        if cards:
            attachments_html = (
                '<section class="appendix page-break"><h2>Dokumentacja fotograficzna</h2>'
                '<div class="photo-grid">' + "".join(cards) + "</div></section>"
            )

    full_html = f"""<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8" />
  <title>{html.escape(title)}</title>
  <style>
    @page {{
      size: A4;
      margin: 18mm 16mm 18mm 16mm;
      @bottom-right {{
        content: "Strona " counter(page) " z " counter(pages);
        font-family: "DejaVu Sans", Arial, sans-serif;
        font-size: 8.5pt;
        color: #6B7280;
      }}
      @bottom-left {{
        content: "KeepGoals · przemokoduje.com";
        font-family: "DejaVu Sans", Arial, sans-serif;
        font-size: 8.5pt;
        color: #6B7280;
      }}
    }}
    body {{
      font-family: "DejaVu Sans", Arial, sans-serif;
      color: #191C23;
      font-size: 9.5pt;
      line-height: 1.48;
      margin: 0;
    }}
    .doc-header {{
      border-bottom: 2px solid #005BBF;
      padding-bottom: 8px;
      margin-bottom: 14px;
    }}
    .doc-header h1 {{
      font-size: 16pt;
      margin: 0 0 4px 0;
      color: #0B0D11;
      border: none;
      padding: 0;
    }}
    .doc-meta {{
      font-size: 8.5pt;
      color: #5F6368;
    }}
    .cover-wrap {{
      margin: 0 0 16px 0;
      text-align: center;
    }}
    .cover-wrap img {{
      max-width: 100%;
      max-height: 220px;
      object-fit: cover;
      border-radius: 8px;
      border: 1px solid #DADCE0;
    }}
    h1 {{ font-size: 14pt; margin: 16px 0 6px 0; color: #0B0D11; }}
    h2 {{ font-size: 11.5pt; margin: 14px 0 6px 0; color: #003A75; page-break-after: avoid; }}
    h3 {{ font-size: 10pt; margin: 10px 0 4px 0; color: #191C23; page-break-after: avoid; }}
    p {{ margin: 0 0 7px 0; }}
    ul {{ margin: 0 0 8px 0; padding-left: 18px; }}
    li {{ margin-bottom: 3px; }}
    table {{
      width: 100%;
      border-collapse: collapse;
      margin: 10px 0 14px 0;
      font-size: 8.5pt;
    }}
    th, td {{
      border: 1px solid #CFD6E0;
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
      word-wrap: break-word;
    }}
    th {{
      background: #EDF2FA;
      font-weight: 700;
      color: #0F172A;
    }}
    tr {{ break-inside: avoid; }}
    .page-break {{ page-break-before: always; }}
    .inline-photo, .fp-figure {{
      margin: 10px 0 14px 0;
      text-align: center;
      break-inside: avoid;
    }}
    .inline-photo img, .fp-figure img {{
      max-width: 100%;
      max-height: 320px;
      border-radius: 6px;
      border: 1px solid #DADCE0;
    }}
    figcaption {{
      font-size: 8pt;
      color: #4B5563;
      margin-top: 4px;
    }}
    .photo-grid {{
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }}
    .photo-card {{
      width: 47%;
      margin: 0 0 10px 0;
      padding: 6px;
      border: 1px solid #E2E8F0;
      border-radius: 6px;
      background: #F8FAFC;
      break-inside: avoid;
      box-sizing: border-box;
    }}
    .photo-card img {{
      width: 100%;
      height: 170px;
      object-fit: cover;
      border-radius: 4px;
      display: block;
    }}
    .sec-tag {{ color: #005BBF; }}
  </style>
</head>
<body>
  <div class="doc-header">
    <h1>{html.escape(title)}</h1>
    <div class="doc-meta">{html.escape(subtitle)}</div>
  </div>
  {cover_html}
  {body_html}
  {floor_plan_html}
  {attachments_html}
</body>
</html>"""

    return HTML(string=full_html).write_pdf()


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

    for sub in note.get("subnotes") or []:
        if isinstance(sub, dict):
            for field in ("audio_url", "sketch_url"):
                u = (sub.get(field) or "").strip()
                if u:
                    allowed.add(u)

    if db:
        try:
            note_ref = db.collection("users").document(uid).collection("notes").document(note_id)
            for snap in note_ref.collection("sources").stream():
                s = snap.to_dict() or {}
                if s.get("url"):
                    allowed.add(str(s["url"]).strip())
            for snap in note_ref.collection("generated_documents").stream():
                gd = snap.to_dict() or {}
                if gd.get("cover_photo_url"):
                    allowed.add(str(gd["cover_photo_url"]).strip())
                for att in gd.get("attachments") or []:
                    if isinstance(att, dict) and (att.get("url") or att.get("image_url")):
                        allowed.add(str(att.get("url") or att.get("image_url")).strip())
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
    Buduje zwięzłe, uporządkowane archiwum .ZIP (bez zbędnych duplikatów notatki):
      01_Protokoly/  -> wyłącznie gotowe protokoły PDF (z osadzonymi zdjęciami) + Transkrypcja.txt
      02_Zdjecia/    -> oryginalne zdjęcia wsadowe (ZIP_STORED)
      03_Nagrania/   -> surowe wideo / audio (gdy include_media=True, ZIP_STORED)
      04_Zalaczniki/ -> pliki źródłowe PDF/dokumenty (ZIP_STORED)
    """
    created_raw = note.get("created_at")
    if isinstance(created_raw, datetime):
        date_prefix = created_raw.strftime("%Y-%m-%d")
    else:
        date_prefix = datetime.utcnow().strftime("%Y-%m-%d")

    raw_title = (note.get("title") or "KeepGoals").strip()
    safe_title = sanitize_filename(raw_title, max_len=50, fallback="KeepGoals")
    root_folder = f"{date_prefix}_{safe_title}"
    zip_filename = f"{root_folder}.zip"

    tmp = tempfile.NamedTemporaryFile(prefix="keepgoals_export_", suffix=".zip", delete=False)
    tmp_path = tmp.name
    tmp.close()

    with zipfile.ZipFile(tmp_path, mode="w", allowZip64=True) as zf:
        # 1. Transkrypcja (zostawiamy, bez zbędnych plików notatki)
        raw_transcript = (note.get("raw_transcript") or "").strip()
        if raw_transcript:
            zf.writestr(
                f"{root_folder}/01_Protokoly/Transkrypcja.txt",
                raw_transcript.encode("utf-8"),
                compress_type=zipfile.ZIP_DEFLATED,
            )

        # 2. Wygenerowane protokoły jako prawdziwe PDF-y (z osadzonymi zdjęciami!)
        extra_image_urls: List[Tuple[str, str]] = []
        if db:
            try:
                note_ref = db.collection("users").document(uid).collection("notes").document(note_id)
                for idx, snap in enumerate(note_ref.collection("generated_documents").stream(), start=1):
                    gd = snap.to_dict() or {}
                    gd_title = gd.get("title") or gd.get("document_type_label") or f"Protokol_{idx}"
                    gd_md = gd.get("markdown") or gd.get("content") or ""
                    if not gd_md.strip():
                        continue
                    safe_gd = sanitize_filename(gd_title, max_len=45, fallback=f"Protokol_{idx}")
                    try:
                        pdf_bytes = render_protocol_pdf_bytes(gd, date_prefix)
                        zf.writestr(
                            f"{root_folder}/01_Protokoly/{idx:02d}_{safe_gd}.pdf",
                            pdf_bytes,
                            compress_type=zipfile.ZIP_STORED,
                        )
                    except Exception as pdf_err:
                        print(f"[Export ZIP] Błąd renderowania PDF dla {gd_title}: {pdf_err}")

                    # Zbierz też oryginalne zdjęcia protokołu do folderu 02_Zdjecia
                    if gd.get("cover_photo_url"):
                        extra_image_urls.append(("okladka", str(gd["cover_photo_url"]).strip()))
                    for att in gd.get("attachments") or []:
                        if isinstance(att, dict) and (att.get("url") or att.get("image_url")):
                            extra_image_urls.append(
                                (
                                    str(att.get("caption") or att.get("section") or "zalacznik"),
                                    str(att.get("url") or att.get("image_url")).strip(),
                                )
                            )
                    for m in re.finditer(r"!\[([^\]]*)\]\(([^)]+)\)", gd_md):
                        extra_image_urls.append((m.group(1) or f"protokol_foto_{idx}", m.group(2).strip()))
            except Exception as e:
                print(f"[Export ZIP] Błąd odczytu generated_documents: {e}")

        # 3. Oryginalne zdjęcia wsadowe (captured_photos + inline z notatki + zdjęcia z protokołów)
        content_md = note.get("content") or ""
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

        # 4. Surowe nagranie wideo / audio (opcjonalne, domyślnie włączone)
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

        # 5. Załączniki źródłowe (sources)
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
