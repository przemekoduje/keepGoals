from __future__ import annotations

import base64
import io
import json
import mimetypes
import re
import time
import urllib.error
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, Field

from src.auth import verify_token
from src.crud import get_note, get_notes_ref
from src.database import get_db
from src.services.ai_service import get_candidate_gemini_keys
from src.services.ai_guard import enforce_ai_quota, record_gemini_usage
from src.services.floor_plan_service import (
    generate_floor_plan_from_note,
    generate_furnished_floor_plan_image,
    normalize_floor_plan,
)
from src.services.inspection_protocols import INSPECTION_PROTOCOLS, build_protocol_prompt
from src.services.protocol_renderer import (
    build_blueprint_fill_json_prompt,
    build_deterministic_apartment_json_prompt,
    build_deterministic_building_json_prompt,
    build_template_blueprint_compiler_prompt,
    extract_blueprint_fields,
    render_apartment_handover_protocol,
    render_blueprint_markdown,
    render_standard_building_protocol,
)
from src.services.storage_service import (
    delete_blob_if_exists,
    download_source_bytes,
    generate_signed_source_upload_url,
    make_blob_public_only,
    normalize_image_for_web,
    save_media_file_local,
    upload_source_file_sync,
)

router = APIRouter(prefix="/api/v1/notes", tags=["sources"])

VALID_CATEGORIES = {
    "previous_protocol",
    "template",
    "project_pdf",
    "photo",
    "other",
}

CATEGORY_LABELS_PL = {
    "previous_protocol": "Poprzedni protokół",
    "template": "Wzór dokumentu",
    "project_pdf": "Projekt / Dokumentacja PDF",
    "photo": "Dodatkowe zdjęcie",
    "other": "Inny załącznik",
}

DOCUMENT_TYPES = INSPECTION_PROTOCOLS

MAX_INLINE_FILE_BYTES = 14 * 1024 * 1024
MAX_TOTAL_INLINE_BYTES = 18 * 1024 * 1024
MAX_EXTRACTED_TEXT_CHARS = 45000


def _get_note_sources_ref(db, uid: str, note_id: str):
    return get_notes_ref(db, uid).document(note_id).collection("sources")


def _get_global_templates_ref(db, uid: str):
    return db.collection("users").document(uid).collection("source_templates")


def _get_generated_docs_ref(db, uid: str, note_id: str):
    return get_notes_ref(db, uid).document(note_id).collection("generated_documents")


def _serialize_dt(val: Any) -> str:
    if isinstance(val, datetime):
        return val.isoformat()
    if hasattr(val, "isoformat"):
        return val.isoformat()
    return str(val or datetime.now(timezone.utc).isoformat())


def _infer_category(filename: str, mime_type: str) -> str:
    lower_name = (filename or "").lower()
    lower_mime = (mime_type or "").lower()
    if lower_mime.startswith("image/") or any(
        lower_name.endswith(ext) for ext in (".jpg", ".jpeg", ".png", ".webp", ".heic", ".gif")
    ):
        return "photo"
    if any(k in lower_name for k in ("wzor", "wzór", "szablon", "template", "formularz", "druk")):
        return "template"
    if any(k in lower_name for k in ("protok", "przegl", "kontrol", "inspekc")):
        return "previous_protocol"
    if lower_mime == "application/pdf" or lower_name.endswith(".pdf"):
        return "project_pdf"
    return "other"


def _extract_docx_text(file_bytes: bytes) -> str:
    """
    Wydobywa tekst (akapity i tabele) z pliku .docx przy użyciu wyłącznie biblioteki standardowej Pythona.
    """
    parts: List[str] = []
    w_ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"

    def extract_xml_body(xml_bytes: bytes) -> str:
        root = ET.fromstring(xml_bytes)
        lines: List[str] = []
        body = root.find(f".//{w_ns}body")
        target = body if body is not None else root

        for child in list(target):
            tag = child.tag
            if tag == f"{w_ns}p":
                texts = [t.text for t in child.iter(f"{w_ns}t") if t.text]
                line = "".join(texts).strip()
                if line:
                    lines.append(line)
            elif tag == f"{w_ns}tbl":
                rows_md: List[str] = []
                for tr in child.findall(f".//{w_ns}tr"):
                    cells: List[str] = []
                    for tc in tr.findall(f".//{w_ns}tc"):
                        cell_texts = [
                            "".join(t.text for t in p.iter(f"{w_ns}t") if t.text).strip()
                            for p in tc.findall(f".//{w_ns}p")
                        ]
                        cell_str = " ".join(c for c in cell_texts if c).replace("|", "/")
                        cells.append(cell_str)
                    if any(cells):
                        rows_md.append("| " + " | ".join(cells) + " |")
                if rows_md:
                    lines.append("\n".join(rows_md))
        return "\n".join(lines)

    try:
        with zipfile.ZipFile(io.BytesIO(file_bytes)) as zf:
            xml_names = sorted(
                n
                for n in zf.namelist()
                if n == "word/document.xml"
                or n.startswith("word/header")
                or n.startswith("word/footer")
            )
            # Put headers first, then main document, then footers
            ordered = (
                [n for n in xml_names if n.startswith("word/header")]
                + [n for n in xml_names if n == "word/document.xml"]
                + [n for n in xml_names if n.startswith("word/footer")]
            )
            for name in ordered:
                try:
                    extracted = extract_xml_body(zf.read(name))
                    if extracted.strip():
                        parts.append(extracted.strip())
                except Exception:
                    continue
    except Exception as e:
        print(f"[Sources] Błąd ekstrakcji DOCX: {e}")
        return ""

    return "\n\n".join(parts)[:MAX_EXTRACTED_TEXT_CHARS]


def _xlsx_col_to_index(col_letters: str) -> int:
    idx = 0
    for ch in col_letters.upper():
        if "A" <= ch <= "Z":
            idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def _extract_xlsx_text(file_bytes: bytes) -> str:
    """
    Wydobywa wszystkie arkusze i tabele z pliku Excel (.xlsx) wyłącznie biblioteką standardową Pythona
    (zipfile + ElementTree), bez dodatkowych zależności. Formatuje każdy arkusz jako czytelny Markdown.
    """
    ns_main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    ns_rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    ns_pkg_rel = "http://schemas.openxmlformats.org/package/2006/relationships"

    sections: List[str] = []
    try:
        with zipfile.ZipFile(io.BytesIO(file_bytes)) as zf:
            names_set = set(zf.namelist())

            # 1) Tabela sharedStrings
            shared_strings: List[str] = []
            if "xl/sharedStrings.xml" in names_set:
                try:
                    ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
                    for si in ss_root.findall(f"{{{ns_main}}}si"):
                        txt = "".join(t.text or "" for t in si.iter(f"{{{ns_main}}}t"))
                        shared_strings.append(txt.strip())
                except Exception:
                    pass

            # 2) Mapa relacji workbook -> ścieżki arkuszy
            rid_to_target: Dict[str, str] = {}
            if "xl/_rels/workbook.xml.rels" in names_set:
                try:
                    rels_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
                    for rel in rels_root.findall(f"{{{ns_pkg_rel}}}Relationship"):
                        rid = rel.attrib.get("Id")
                        target = rel.attrib.get("Target") or ""
                        if rid and target:
                            norm = target.lstrip("/")
                            if not norm.startswith("xl/"):
                                norm = f"xl/{norm}"
                            rid_to_target[rid] = norm
                except Exception:
                    pass

            # 3) Lista arkuszy w kolejności z workbook.xml
            ordered_sheets: List[tuple[str, str]] = []
            if "xl/workbook.xml" in names_set:
                try:
                    wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
                    for sheet in wb_root.findall(f".//{{{ns_main}}}sheet"):
                        s_name = sheet.attrib.get("name") or "Arkusz"
                        rid = sheet.attrib.get(f"{{{ns_rel}}}id") or ""
                        target = rid_to_target.get(rid)
                        if target and target in names_set:
                            ordered_sheets.append((s_name, target))
                except Exception:
                    pass

            # Fallback jeśli workbook.xml nie rozwiązał relacji
            if not ordered_sheets:
                for n in sorted(names_set):
                    if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"):
                        ordered_sheets.append((n.rsplit("/", 1)[-1].replace(".xml", ""), n))

            # 4) Parsowanie każdego arkusza do tabeli Markdown
            for sheet_title, sheet_path in ordered_sheets:
                try:
                    s_root = ET.fromstring(zf.read(sheet_path))
                except Exception:
                    continue

                raw_rows: List[Dict[int, str]] = []
                max_col = 0
                for row in s_root.findall(f".//{{{ns_main}}}sheetData/{{{ns_main}}}row"):
                    row_map: Dict[int, str] = {}
                    fallback_col = 0
                    for c in row.findall(f"{{{ns_main}}}c"):
                        ref = c.attrib.get("r") or ""
                        m_col = re.match(r"^([A-Za-z]+)", ref)
                        col_idx = _xlsx_col_to_index(m_col.group(1)) if m_col else fallback_col
                        fallback_col = col_idx + 1

                        c_type = c.attrib.get("t") or ""
                        val = ""
                        if c_type == "s":
                            v_el = c.find(f"{{{ns_main}}}v")
                            if v_el is not None and v_el.text is not None:
                                try:
                                    idx = int(v_el.text.strip())
                                    if 0 <= idx < len(shared_strings):
                                        val = shared_strings[idx]
                                except ValueError:
                                    val = v_el.text.strip()
                        elif c_type == "inlineStr":
                            is_el = c.find(f"{{{ns_main}}}is")
                            if is_el is not None:
                                val = "".join(t.text or "" for t in is_el.iter(f"{{{ns_main}}}t")).strip()
                        else:
                            v_el = c.find(f"{{{ns_main}}}v")
                            if v_el is not None and v_el.text is not None:
                                val = v_el.text.strip()
                                if c_type == "b":
                                    val = "TAK" if val == "1" else "NIE"

                        val = val.replace("\r\n", " ").replace("\n", " ").replace("|", "/").strip()
                        if val:
                            row_map[col_idx] = val
                            if col_idx + 1 > max_col:
                                max_col = col_idx + 1

                    if row_map:
                        raw_rows.append(row_map)

                if not raw_rows or max_col == 0:
                    continue

                capped_cols = min(max_col, 24)
                md_lines = [f"### Arkusz: {sheet_title}"]
                for r_idx, row_map in enumerate(raw_rows[:400]):
                    cells = [row_map.get(c_idx, "") for c_idx in range(capped_cols)]
                    md_lines.append("| " + " | ".join(cells) + " |")
                    if r_idx == 0:
                        md_lines.append("| " + " | ".join("---" for _ in range(capped_cols)) + " |")
                sections.append("\n".join(md_lines))
    except Exception as e:
        print(f"[Sources] Błąd ekstrakcji XLSX: {e}")
        return ""

    return "\n\n".join(sections)[:MAX_EXTRACTED_TEXT_CHARS]


def extract_text_from_source(file_bytes: bytes, filename: str, mime_type: str) -> str:
    lower_name = (filename or "").lower()
    lower_mime = (mime_type or "").lower()

    if lower_name.endswith(".docx") or "wordprocessingml" in lower_mime:
        return _extract_docx_text(file_bytes)

    if lower_name.endswith(".xlsx") or "spreadsheetml" in lower_mime:
        return _extract_xlsx_text(file_bytes)

    if (
        lower_mime.startswith("text/")
        or lower_mime in ("application/json", "application/xml")
        or any(
            lower_name.endswith(ext)
            for ext in (".txt", ".md", ".markdown", ".csv", ".json", ".xml", ".html", ".htm")
        )
    ):
        for enc in ("utf-8", "cp1250", "latin-1"):
            try:
                return file_bytes.decode(enc)[:MAX_EXTRACTED_TEXT_CHARS]
            except Exception:
                continue

    return ""


def _upload_to_gemini_files_api(api_key: str, file_bytes: bytes, mime_type: str, display_name: str) -> Optional[str]:
    """
    Wgrywa duży plik (np. PDF > 14 MB) do Gemini Files API (resumable upload) i zwraca file_uri.
    """
    try:
        init_url = f"https://generativelanguage.googleapis.com/upload/v1beta/files?key={api_key}"
        init_body = json.dumps({"file": {"display_name": display_name[:120]}}).encode("utf-8")
        init_req = urllib.request.Request(
            init_url,
            data=init_body,
            headers={
                "X-Goog-Upload-Protocol": "resumable",
                "X-Goog-Upload-Command": "start",
                "X-Goog-Upload-Header-Content-Length": str(len(file_bytes)),
                "X-Goog-Upload-Header-Content-Type": mime_type,
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(init_req, timeout=30) as resp:
            upload_url = resp.headers.get("X-Goog-Upload-URL") or resp.headers.get("x-goog-upload-url")
        if not upload_url:
            return None

        upload_req = urllib.request.Request(
            upload_url,
            data=file_bytes,
            headers={
                "Content-Length": str(len(file_bytes)),
                "X-Goog-Upload-Offset": "0",
                "X-Goog-Upload-Command": "upload, finalize",
            },
            method="POST",
        )
        with urllib.request.urlopen(upload_req, timeout=120) as resp:
            info = json.loads(resp.read().decode("utf-8"))

        file_obj = info.get("file") or info
        file_name = file_obj.get("name")
        file_uri = file_obj.get("uri")
        state = file_obj.get("state")

        if file_name and state == "PROCESSING":
            for _ in range(15):
                time.sleep(1.5)
                poll_url = f"https://generativelanguage.googleapis.com/v1beta/{file_name}?key={api_key}"
                with urllib.request.urlopen(poll_url, timeout=15) as p_resp:
                    p_info = json.loads(p_resp.read().decode("utf-8"))
                if p_info.get("state") == "ACTIVE":
                    return p_info.get("uri") or file_uri
                if p_info.get("state") == "FAILED":
                    return None
        return file_uri
    except Exception as e:
        print(f"[Sources Gemini Files] Błąd uploadu pliku {display_name}: {e}")
        return None


def _serialize_source(doc_id: str, data: Dict[str, Any], scope: str) -> Dict[str, Any]:
    return {
        "id": doc_id,
        "scope": scope,
        "name": data.get("name") or "Plik",
        "category": data.get("category") or "other",
        "mime_type": data.get("mime_type") or "application/octet-stream",
        "size_bytes": int(data.get("size_bytes") or 0),
        "url": data.get("url") or "",
        "blob_path": data.get("blob_path") or "",
        "include_in_ai": bool(data.get("include_in_ai", True)),
        "template_for_type": data.get("template_for_type") or None,
        "has_extracted_text": bool(data.get("extracted_text")),
        "has_blueprint": bool(data.get("blueprint_markdown")),
        "blueprint_fields_count": len(data.get("blueprint_fields") or []),
        "blueprint_markdown": data.get("blueprint_markdown") or None,
        "created_at": _serialize_dt(data.get("created_at")),
    }


def _serialize_generated_doc(doc_id: str, data: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": doc_id,
        "document_type": data.get("document_type") or "annual_building_inspection",
        "document_type_label": data.get("document_type_label")
        or DOCUMENT_TYPES.get(data.get("document_type", ""), {}).get(
            "label", "Dokument końcowy"
        ),
        "title": data.get("title") or "Dokument końcowy",
        "content": data.get("content") or "",
        "used_sources": data.get("used_sources") or [],
        "used_template_name": data.get("used_template_name"),
        "protocol_number": data.get("protocol_number"),
        "cover_photo_url": data.get("cover_photo_url"),
        "attachments": data.get("attachments") or [],
        "google_doc_id": data.get("google_doc_id"),
        "google_doc_url": data.get("google_doc_url"),
        "floor_plan": data.get("floor_plan"),
        "custom_instructions": data.get("custom_instructions") or "",
        "model_used": data.get("model_used") or "",
        "created_at": _serialize_dt(data.get("created_at")),
        "updated_at": _serialize_dt(data.get("updated_at") or data.get("created_at")),
    }


def get_sources_for_note(db, uid: str, note_id: str) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    note_sources: List[Dict[str, Any]] = []
    for doc in _get_note_sources_ref(db, uid, note_id).stream():
        d = doc.to_dict() or {}
        d["_id"] = doc.id
        d["_scope"] = "note"
        note_sources.append(d)

    global_templates: List[Dict[str, Any]] = []
    for doc in _get_global_templates_ref(db, uid).stream():
        d = doc.to_dict() or {}
        d["_id"] = doc.id
        d["_scope"] = "global_template"
        global_templates.append(d)

    def sort_key(item: Dict[str, Any]) -> str:
        return _serialize_dt(item.get("created_at"))

    note_sources.sort(key=sort_key, reverse=True)
    global_templates.sort(key=sort_key, reverse=True)
    return note_sources, global_templates


def build_sources_text_context(db, uid: str, note_id: str) -> str:
    """
    Buduje zwięzły kontekst tekstowy z wybranych plików w lewym panelu notatki
    na potrzeby czatu AI (NoteAIChatModal).
    """
    try:
        note_sources, global_templates = get_sources_for_note(db, uid, note_id)
    except Exception:
        return ""

    selected = [s for s in note_sources if s.get("include_in_ai", True)] + [
        t for t in global_templates if t.get("include_in_ai", True)
    ]
    if not selected:
        return ""

    blocks: List[str] = [
        "[ZAŁĄCZONE PLIKI ŹRÓDŁOWE Z LEWEGO PANELU (DOSTĘPNE DLA AI)]:"
    ]
    total_chars = 0
    for src in selected:
        cat_label = CATEGORY_LABELS_PL.get(src.get("category", "other"), "Załącznik")
        name = src.get("name", "Plik")
        url = src.get("url", "")
        mime = src.get("mime_type", "")
        text = (src.get("extracted_text") or "").strip()

        header = f"- {name} (Kategoria: {cat_label}, Typ: {mime}, URL: {url})"
        if text and total_chars < 28000:
            snippet = text[:8000]
            total_chars += len(snippet)
            blocks.append(f"{header}\n  Treść pliku:\n{snippet}")
        else:
            blocks.append(header)

    return "\n\n".join(blocks)


# ─── Pydantic Models ──────────────────────────────────────────────────────────

class SignedSourceUploadRequest(BaseModel):
    filename: str
    content_type: str = "application/pdf"
    category: Optional[str] = None
    scope: str = "note"  # note | global_template
    template_for_type: Optional[str] = None


class SourceFromUrlRequest(BaseModel):
    blob_path: str
    filename: str
    content_type: str = "application/pdf"
    size_bytes: int = 0
    category: Optional[str] = None
    scope: str = "note"
    template_for_type: Optional[str] = None


class SourceUpdateRequest(BaseModel):
    include_in_ai: Optional[bool] = None
    category: Optional[str] = None
    name: Optional[str] = None
    scope: Optional[str] = None  # note | global_template
    template_for_type: Optional[str] = None  # "" clears to all types
    blueprint_markdown: Optional[str] = None


class GenerateDocumentRequest(BaseModel):
    document_type: str = Field(default="annual_building_inspection")
    source_ids: Optional[List[str]] = None
    global_template_ids: Optional[List[str]] = None
    inspector_name: Optional[str] = ""
    license_number: Optional[str] = ""
    inspection_date: Optional[str] = ""
    property_address: Optional[str] = ""
    protocol_number: Optional[str] = ""
    cover_photo_url: Optional[str] = ""
    device_info: Optional[str] = ""
    extra_param: Optional[str] = ""
    custom_instructions: Optional[str] = ""


class ProtocolPhotoAttachment(BaseModel):
    id: str
    url: str
    caption: str
    section: Optional[str] = ""
    topic_id: Optional[str] = None


class GeneratedDocumentUpdateRequest(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    cover_photo_url: Optional[str] = None
    attachments: Optional[List[ProtocolPhotoAttachment]] = None
    google_doc_id: Optional[str] = None
    google_doc_url: Optional[str] = None
    floor_plan: Optional[Dict[str, Any]] = None


class GenerateFloorPlanRequest(BaseModel):
    refinement_instruction: Optional[str] = ""
    current_floor_plan: Optional[Dict[str, Any]] = None


class RenderFloorPlanVisualRequest(BaseModel):
    floor_plan: Dict[str, Any]
    sketch_data_url: Optional[str] = None
    style: str = "2d_furnished"  # "2d_furnished" | "3d_isometric"
    extra_notes: Optional[str] = ""
    add_to_gallery: bool = True


class SaveFloorPlanPngRequest(BaseModel):
    image_data_url: str
    caption: Optional[str] = "Rzut poglądowy mieszkania 2D"


# ─── Source File Endpoints ────────────────────────────────────────────────────

@router.get("/{note_id}/sources")
def list_note_sources(
    note_id: str,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie została znaleziona.")

    note_sources, global_templates = get_sources_for_note(db, uid, note_id)
    return {
        "note_sources": [_serialize_source(s["_id"], s, "note") for s in note_sources],
        "global_templates": [
            _serialize_source(t["_id"], t, "global_template") for t in global_templates
        ],
    }


@router.post("/{note_id}/sources/upload", status_code=status.HTTP_201_CREATED)
async def upload_note_source(
    note_id: str,
    file: UploadFile = File(...),
    category: Optional[str] = Form(None),
    scope: str = Form("note"),
    template_for_type: Optional[str] = Form(None),
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie została znaleziona.")

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Przesłany plik jest pusty.")

    original_name = (file.filename or "plik").strip()
    ext = original_name.rsplit(".", 1)[-1].lower() if "." in original_name else "bin"
    ext = re.sub(r"[^a-z0-9]", "", ext)[:10] or "bin"
    stored_filename = f"{uuid.uuid4()}.{ext}"

    guessed_mime, _ = mimetypes.guess_type(original_name)
    raw_mime = file.content_type or guessed_mime or "application/octet-stream"
    if raw_mime == "application/octet-stream" and guessed_mime:
        raw_mime = guessed_mime

    resolved_category = (
        category if category in VALID_CATEGORIES else _infer_category(original_name, raw_mime)
    )
    resolved_scope = "global_template" if scope == "global_template" else "note"

    # Automatyczna konwersja zdjęć HEIC/HEIF (np. z iPhone'a) do standardowego JPEG
    if resolved_category == "photo" or raw_mime.lower().startswith("image/") or ext in ("heic", "heif"):
        file_bytes, raw_mime, norm_ext = normalize_image_for_web(
            file_bytes, filename=original_name, content_type=raw_mime
        )
        stored_filename = f"{uuid.uuid4()}.{norm_ext}"

    cloud_url, clean_mime, blob_path = upload_source_file_sync(
        file_bytes, stored_filename, raw_mime
    )
    if not cloud_url:
        _, local_url = save_media_file_local(file_bytes, stored_filename)
        cloud_url = local_url

    extracted_text = extract_text_from_source(file_bytes, original_name, clean_mime)

    resolved_template_for = (
        template_for_type if template_for_type in INSPECTION_PROTOCOLS else None
    )

    record = {
        "name": original_name,
        "category": resolved_category,
        "mime_type": clean_mime,
        "size_bytes": len(file_bytes),
        "url": cloud_url,
        "blob_path": blob_path,
        "extracted_text": extracted_text,
        "include_in_ai": True,
        "template_for_type": resolved_template_for,
        "created_at": datetime.now(timezone.utc),
    }

    col_ref = (
        _get_global_templates_ref(db, uid)
        if resolved_scope == "global_template"
        else _get_note_sources_ref(db, uid, note_id)
    )
    doc_ref = col_ref.document()
    doc_ref.set(record)

    return _serialize_source(doc_ref.id, record, resolved_scope)


@router.post("/{note_id}/sources/upload-url")
def request_source_upload_url(
    note_id: str,
    req: SignedSourceUploadRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie została znaleziona.")

    ext = req.filename.rsplit(".", 1)[-1].lower() if "." in req.filename else "pdf"
    ext = re.sub(r"[^a-z0-9]", "", ext)[:10] or "pdf"
    stored_filename = f"{uuid.uuid4()}.{ext}"
    clean_mime = (req.content_type or "application/pdf").split(";")[0].strip() or "application/pdf"

    try:
        signed_url, public_url, blob_path = generate_signed_source_upload_url(
            stored_filename, clean_mime
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Błąd generowania adresu uploadu: {e}")

    return {
        "signed_url": signed_url,
        "public_url": public_url,
        "blob_path": blob_path,
        "content_type": clean_mime,
    }


@router.post("/{note_id}/sources/from-url", status_code=status.HTTP_201_CREATED)
def finalize_source_from_url(
    note_id: str,
    req: SourceFromUrlRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie została znaleziona.")

    try:
        public_url = make_blob_public_only(req.blob_path)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Nie udało się sfinalizować pliku: {e}")

    clean_mime = (req.content_type or "application/pdf").split(";")[0].strip()
    resolved_category = (
        req.category
        if req.category in VALID_CATEGORIES
        else _infer_category(req.filename, clean_mime)
    )
    resolved_scope = "global_template" if req.scope == "global_template" else "note"

    extracted_text = ""
    if (
        req.filename.lower().endswith((".docx", ".xlsx", ".txt", ".md", ".csv"))
        and req.size_bytes <= 15 * 1024 * 1024
    ):
        raw = download_source_bytes(req.blob_path, public_url)
        if raw:
            extracted_text = extract_text_from_source(raw, req.filename, clean_mime)

    resolved_template_for = (
        req.template_for_type if req.template_for_type in INSPECTION_PROTOCOLS else None
    )

    record = {
        "name": req.filename.strip() or "Plik",
        "category": resolved_category,
        "mime_type": clean_mime,
        "size_bytes": req.size_bytes,
        "url": public_url,
        "blob_path": req.blob_path,
        "extracted_text": extracted_text,
        "include_in_ai": True,
        "template_for_type": resolved_template_for,
        "created_at": datetime.now(timezone.utc),
    }

    col_ref = (
        _get_global_templates_ref(db, uid)
        if resolved_scope == "global_template"
        else _get_note_sources_ref(db, uid, note_id)
    )
    doc_ref = col_ref.document()
    doc_ref.set(record)
    return _serialize_source(doc_ref.id, record, resolved_scope)


@router.patch("/{note_id}/sources/{source_id}")
def update_note_source(
    note_id: str,
    source_id: str,
    req: SourceUpdateRequest,
    current_scope: str = Query(default="note"),
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    uid = user["uid"]
    src_col = (
        _get_global_templates_ref(db, uid)
        if current_scope == "global_template"
        else _get_note_sources_ref(db, uid, note_id)
    )
    doc_ref = src_col.document(source_id)
    snap = doc_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Plik źródłowy nie został znaleziony.")

    data = snap.to_dict() or {}
    updates: Dict[str, Any] = {}
    if req.include_in_ai is not None:
        updates["include_in_ai"] = req.include_in_ai
    if req.category is not None and req.category in VALID_CATEGORIES:
        updates["category"] = req.category
    if req.name is not None and req.name.strip():
        updates["name"] = req.name.strip()
    if req.template_for_type is not None:
        updates["template_for_type"] = (
            req.template_for_type if req.template_for_type in INSPECTION_PROTOCOLS else None
        )
    if req.blueprint_markdown is not None:
        bp_text = req.blueprint_markdown.strip()
        if bp_text:
            updates["blueprint_markdown"] = bp_text
            updates["blueprint_fields"] = extract_blueprint_fields(bp_text)
            updates["blueprint_compiled_at"] = datetime.now(timezone.utc)
        else:
            updates["blueprint_markdown"] = None
            updates["blueprint_fields"] = []

    target_scope = req.scope if req.scope in ("note", "global_template") else current_scope
    merged = {**data, **updates}

    if target_scope != current_scope:
        dest_col = (
            _get_global_templates_ref(db, uid)
            if target_scope == "global_template"
            else _get_note_sources_ref(db, uid, note_id)
        )
        new_ref = dest_col.document(source_id)
        new_ref.set(merged)
        doc_ref.delete()
        return _serialize_source(source_id, merged, target_scope)

    if updates:
        doc_ref.update(updates)
    return _serialize_source(source_id, merged, current_scope)


def _compile_and_save_source_blueprint(
    db,
    uid: str,
    note_id: str,
    source_id: str,
    source_data: Dict[str, Any],
    scope: str,
) -> Dict[str, Any]:
    """
    Jednorazowo kompiluje plik wzoru użytkownika (PDF / DOCX / TXT / obraz)
    do zamrożonego szablonu Markdown ze znacznikami `{klucz}` i zapisuje go w Firestore.
    """
    name = source_data.get("name") or "Wzór"
    mime = (source_data.get("mime_type") or "application/octet-stream").split(";")[0].strip().lower()
    extracted_text = (source_data.get("extracted_text") or "").strip()

    parts: List[Dict[str, Any]] = [
        {"text": build_template_blueprint_compiler_prompt(name)}
    ]

    if extracted_text:
        parts.append(
            {
                "text": f"\n--- TREŚĆ WZORU ({name}) ---\n{extracted_text[:45000]}\n"
            }
        )
    else:
        raw_bytes = download_source_bytes(source_data.get("blob_path"), source_data.get("url"))
        if not raw_bytes:
            raise RuntimeError(f"Nie udało się pobrać pliku wzoru '{name}' z magazynu.")
        is_pdf = mime == "application/pdf" or name.lower().endswith(".pdf")
        effective_mime = "application/pdf" if is_pdf else (mime if mime.startswith("image/") else "image/jpeg")
        if len(raw_bytes) <= MAX_INLINE_FILE_BYTES:
            parts.append(
                {
                    "inline_data": {
                        "mime_type": effective_mime,
                        "data": base64.b64encode(raw_bytes).decode("utf-8"),
                    }
                }
            )
        else:
            candidate_keys = get_candidate_gemini_keys()
            file_uri = None
            for k in candidate_keys:
                file_uri = _upload_to_gemini_files_api(k, raw_bytes, effective_mime, name)
                if file_uri:
                    break
            if not file_uri:
                raise RuntimeError(f"Nie udało się wgrać dużego pliku wzoru '{name}' do Gemini Files API.")
            parts.append(
                {
                    "file_data": {
                        "mime_type": effective_mime,
                        "file_uri": file_uri,
                    }
                }
            )

    blueprint_md, model_used = _call_gemini_multimodal_generate(parts, temperature=0.0)
    fields = extract_blueprint_fields(blueprint_md)

    now = datetime.now(timezone.utc)
    updates = {
        "blueprint_markdown": blueprint_md,
        "blueprint_fields": fields,
        "blueprint_compiled_at": now,
        "blueprint_model": model_used,
    }
    col_ref = (
        _get_global_templates_ref(db, uid)
        if scope == "global_template"
        else _get_note_sources_ref(db, uid, note_id)
    )
    col_ref.document(source_id).update(updates)
    return {**source_data, **updates}


@router.post("/{note_id}/sources/{source_id}/compile-blueprint")
def compile_source_blueprint_endpoint(
    note_id: str,
    source_id: str,
    scope: str = Query(default="note"),
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Ręcznie kompiluje (lub przekompilowuje) wybrany plik wzoru użytkownika
    do zamrożonego szablonu Markdown ze znacznikami `{klucz}`.
    """
    enforce_ai_quota(db, user, category="llm", feature="compile_blueprint")
    uid = user["uid"]
    col_ref = (
        _get_global_templates_ref(db, uid)
        if scope == "global_template"
        else _get_note_sources_ref(db, uid, note_id)
    )
    snap = col_ref.document(source_id).get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Plik źródłowy nie został znaleziony.")

    try:
        updated = _compile_and_save_source_blueprint(
            db, uid, note_id, source_id, snap.to_dict() or {}, scope
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Błąd kompilacji wzoru: {e}")

    return _serialize_source(source_id, updated, scope)


@router.delete("/{note_id}/sources/{source_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_note_source(
    note_id: str,
    source_id: str,
    scope: str = Query(default="note"),
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    uid = user["uid"]
    col_ref = (
        _get_global_templates_ref(db, uid)
        if scope == "global_template"
        else _get_note_sources_ref(db, uid, note_id)
    )
    doc_ref = col_ref.document(source_id)
    snap = doc_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Plik źródłowy nie został znaleziony.")
    data = snap.to_dict() or {}
    delete_blob_if_exists(data.get("blob_path"))
    doc_ref.delete()
    return None


# ─── Final AI Document Generator Endpoints ────────────────────────────────────


def _call_gemini_multimodal_generate(
    parts: List[Dict[str, Any]],
    uploaded_file_names_by_key: Optional[Dict[str, List[str]]] = None,
    temperature: float = 0.25,
) -> tuple[str, str]:
    """
    Wywołuje natywne Gemini REST generateContent (wspiera natywnie PDF, obrazy i długi output).
    Zwraca (wygenerowany_tekst, użyty_model).
    """
    candidates = get_candidate_gemini_keys()
    if not candidates:
        raise RuntimeError("Brak skonfigurowanego klucza GEMINI_API_KEY.")

    models = [
        "gemini-3.5-flash-lite",
        "gemini-2.5-flash",
        "gemini-flash-latest",
        "gemini-flash-lite-latest",
        "gemini-2.5-pro",
    ]
    last_err: Optional[Exception] = None
    saw_high_demand = False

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
                            "temperature": temperature,
                            "maxOutputTokens": 16384,
                        },
                    }
                    req = urllib.request.Request(
                        url,
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=180) as resp:
                        result = json.loads(resp.read().decode("utf-8"))

                    cand_list = result.get("candidates") or []
                    if cand_list:
                        out_parts = cand_list[0].get("content", {}).get("parts", [])
                        text = "".join(p.get("text", "") for p in out_parts).strip()
                        if text:
                            # Remove accidental markdown fence wrapper if model returned one
                            if text.startswith("```markdown"):
                                text = re.sub(r"^```markdown\s*", "", text)
                                text = re.sub(r"\s*```$", "", text)
                            elif text.startswith("```"):
                                text = re.sub(r"^```\s*", "", text)
                                text = re.sub(r"\s*```$", "", text)
                            um = result.get("usageMetadata") or {}
                            record_gemini_usage(
                                model,
                                int(um.get("promptTokenCount", 0) or 0),
                                int(um.get("candidatesTokenCount", 0) or 0),
                            )
                            return text.strip(), model
                    break
                except urllib.error.HTTPError as e:
                    err_body = ""
                    try:
                        err_body = e.read().decode("utf-8", errors="ignore")[:300]
                    except Exception:
                        pass
                    last_err = RuntimeError(f"Gemini HTTP {e.code} ({model}): {err_body}")
                    print(f"[Sources Generate] {last_err}")
                    if e.code in (401, 403) or (
                        e.code == 400
                        and any(tok in err_body for tok in ("API key not valid", "API_KEY_INVALID", "ACCESS_TOKEN_TYPE_UNSUPPORTED"))
                    ):
                        key_invalid = True
                        break  # Try next API key
                    if e.code in (429, 503):
                        saw_high_demand = True
                        if attempt == 0:
                            time.sleep(2.5)
                            continue
                    break
                except Exception as e:
                    last_err = e
                    print(f"[Sources Generate] Błąd ({model}): {e}")
                    break

    if saw_high_demand:
        raise RuntimeError(
            "Serwery Google Gemini są chwilowo przeciążone (HTTP 503 / 429). "
            "Odczekaj 10–15 sekund i kliknij „Generuj” ponownie."
        )
    raise RuntimeError(f"Nie udało się wygenerować dokumentu w Gemini: {last_err}")


def _collect_apartment_photos(
    note: Dict[str, Any],
    selected_sources: List[Dict[str, Any]],
) -> List[Dict[str, str]]:
    """
    Zbiera bez duplikatów wszystkie zdjęcia / zrzuty mieszkania z:
      1) captured_photos (zdjęcia zrobione w trakcie nagrania wideo),
      2) zdjęć Markdown w treści notatki (`![opis](url)`),
      3) wybranych załączników źródłowych będących obrazami (category=='photo' lub mime image/*).
    """
    collected: List[Dict[str, str]] = []
    seen_urls: set[str] = set()

    def _add(url: str, caption: str, section: str) -> None:
        clean_url = (url or "").strip()
        if not clean_url or clean_url in seen_urls:
            return
        # Pomiń linki wideo (tylko obrazy)
        low_url = clean_url.lower().split("?")[0]
        if any(low_url.endswith(ext) for ext in (".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4a", ".mp3", ".wav")):
            return
        if not (clean_url.startswith("http://") or clean_url.startswith("https://") or clean_url.startswith("/uploads/")):
            return
        seen_urls.add(clean_url)
        clean_cap = re.sub(r"\.[a-zA-Z0-9]{2,5}$", "", (caption or "").strip()).replace("_", " ").strip()
        collected.append(
            {
                "url": clean_url,
                "caption": clean_cap or f"Zdjęcie mieszkania {len(collected) + 1}",
                "section": section,
            }
        )

    # 1) Zdjęcia z captured_photos (wideo na telefonie / klatki z inspekcji)
    for idx, ph in enumerate(note.get("captured_photos") or [], start=1):
        if isinstance(ph, dict):
            _add(
                ph.get("url") or "",
                ph.get("caption") or ph.get("room") or f"Zdjęcie z oględzin {idx}",
                ph.get("room") or "Zdjęcia z oględzin",
            )

    # 2) Zdjęcia osadzone w treści notatki Markdown
    note_content = note.get("content") or ""
    for m in re.finditer(r"!\[([^\]]*)\]\(([^)]+)\)", note_content):
        alt_txt = (m.group(1) or "").strip()
        img_url = (m.group(2) or "").strip()
        _add(img_url, alt_txt or "Zdjęcie mieszkania", "Zdjęcia z notatki")

    # 3) Załączniki źródłowe (obrazy z lewego panelu)
    for s in selected_sources or []:
        mime = (s.get("mime_type") or "").lower()
        name = (s.get("name") or "").strip()
        is_img = (
            s.get("category") == "photo"
            or mime.startswith("image/")
            or any(name.lower().endswith(ext) for ext in (".jpg", ".jpeg", ".png", ".webp"))
        )
        if is_img and s.get("url"):
            _add(s.get("url") or "", name or "Zdjęcie lokalu", "Dodatkowe zdjęcia")

    return collected


def _resolve_address_hint(property_address: str, note: Dict[str, Any]) -> str:
    """
    Wyznacza najbardziej precyzyjny adres/lokalizację nieruchomości do automatycznej
    analizy walorów położenia (priorytet: pole z formularza -> adres z notatki -> tytuł notatki).
    """
    addr = (property_address or "").strip()
    if len(addr) >= 4:
        return addr

    content = note.get("content") or ""
    # Szukaj jawnej linii typu "Adres: ..." lub "Lokalizacja: ..."
    m = re.search(
        r"(?:Adres|Lokalizacja)\s*[:\-]\s*\*{0,2}\s*([^\n\*]{5,140})",
        content,
        flags=re.IGNORECASE,
    )
    if m:
        candidate = m.group(1).strip(" .;,")
        if len(candidate) >= 4 and "[do uzupełnienia]" not in candidate.lower():
            return candidate

    title = (note.get("title") or "").strip()
    if len(title) >= 4:
        return title
    return ""


def _enrich_location_highlights_with_gemini(address_hint: str, note_excerpt: str = "") -> str:
    """
    Automatycznie zbiera konkretne, rzetelne walory położenia nieruchomości na podstawie
    adresu (ulica, dzielnica, miasto) korzystając z Gemini + Google Search grounding
    (z bezpiecznym fallbackiem do wiedzy geograficznej modelu).
    """
    clean_hint = (address_hint or "").strip()
    if len(clean_hint) < 4:
        return ""

    candidates = get_candidate_gemini_keys()
    if not candidates:
        return ""

    prompt = f"""Jesteś lokalnym ekspertem rynku nieruchomości w Polsce.
Na podstawie podanej lokalizacji nieruchomości przygotuj KRÓTKIE, KONKRETNE i PRAWDZIWE zestawienie walorów położenia tej nieruchomości (po polsku, maks. 12-15 zwięzłych punktów podzielonych na kategorie):

Lokalizacja / adres: {clean_hint}
Dodatkowy kontekst z notatki (jeśli zawiera wskazówki o dzielnicy/osiedlu):
{note_excerpt[:1000]}

Uwzględnij wyłącznie prawdziwe, charakterystyczne cechy tej ulicy / dzielnicy / osiedla / miasta:
1. Komunikacja i dojazd (przystanki, główne ulice, trasy wylotowe np. DTŚ/A1/A4/S-ki, dojazd do centrum, dworzec).
2. Sklepy, usługi i gastronomia w pobliżu.
3. Edukacja i rodzina (przedszkola, szkoły, uczelnie, place zabaw).
4. Zieleń, parki, sport i rekreacja.
5. Charakter osiedla/dzielnicy oraz atrakcyjność mieszkaniowa / inwestycyjna.

Jeśli adres jest ogólny (np. samo miasto lub ulica bez numeru), opisz rzetelnie atuty tej ulicy/dzielnicy/miasta bez zmyślania nieistniejących odległości co do metra."""

    models_to_try = ["gemini-2.5-flash", "gemini-flash-latest"]

    for key in candidates:
        key_invalid = False
        for model in models_to_try:
            if key_invalid:
                break
            # Najpierw spróbuj z Google Search grounding, w razie błędu tools zrób fallback bez tools
            for use_search in (True, False):
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
                    payload: Dict[str, Any] = {
                        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                        "generationConfig": {
                            "temperature": 0.25,
                            "maxOutputTokens": 1200,
                        },
                    }
                    if use_search:
                        payload["tools"] = [{"google_search": {}}]

                    req_obj = urllib.request.Request(
                        url,
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req_obj, timeout=28) as resp:
                        result = json.loads(resp.read().decode("utf-8"))

                    cand_list = result.get("candidates") or []
                    if cand_list:
                        out_parts = cand_list[0].get("content", {}).get("parts", [])
                        text = "".join(p.get("text", "") for p in out_parts).strip()
                        if len(text) >= 60:
                            print(
                                f"[Location Enrich] Pobrano walory położenia dla '{clean_hint}' "
                                f"({model}, google_search={use_search}, len={len(text)})"
                            )
                            return text
                except urllib.error.HTTPError as e:
                    err_body = ""
                    try:
                        err_body = e.read().decode("utf-8", errors="ignore")[:250]
                    except Exception:
                        pass
                    print(f"[Location Enrich] HTTP {e.code} ({model}, search={use_search}): {err_body}")
                    if e.code in (401, 403) or (
                        e.code == 400
                        and any(tok in err_body for tok in ("API key not valid", "API_KEY_INVALID"))
                    ):
                        key_invalid = True
                        break
                    continue
                except Exception as e:
                    print(f"[Location Enrich] Błąd ({model}, search={use_search}): {e}")
                    continue

    return ""


@router.get("/{note_id}/documents")
def list_generated_documents(
    note_id: str,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie została znaleziona.")

    docs: List[Dict[str, Any]] = []
    for snap in _get_generated_docs_ref(db, uid, note_id).stream():
        docs.append(_serialize_generated_doc(snap.id, snap.to_dict() or {}))
    docs.sort(key=lambda d: d["created_at"], reverse=True)
    return docs


@router.post("/{note_id}/documents/generate", status_code=status.HTTP_201_CREATED)
def generate_final_document(
    note_id: str,
    req: GenerateDocumentRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    enforce_ai_quota(db, user, category="llm", feature="generate_document")
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie została znaleziona.")

    if req.document_type not in DOCUMENT_TYPES:
        raise HTTPException(status_code=400, detail=f"Nieznany typ dokumentu: {req.document_type}")

    note_sources, global_templates = get_sources_for_note(db, uid, note_id)

    # Filter sources according to explicit IDs or include_in_ai flag
    if req.source_ids is not None:
        id_set = set(req.source_ids)
        selected_note_sources = [s for s in note_sources if s["_id"] in id_set]
    else:
        selected_note_sources = [s for s in note_sources if s.get("include_in_ai", True)]

    if req.global_template_ids is not None:
        tid_set = set(req.global_template_ids)
        selected_global = [t for t in global_templates if t["_id"] in tid_set]
    else:
        selected_global = [t for t in global_templates if t.get("include_in_ai", True)]

    # Skip templates explicitly tagged for a different protocol type
    all_selected = [
        s
        for s in (selected_note_sources + selected_global)
        if not (
            s.get("category") == "template"
            and s.get("template_for_type")
            and s.get("template_for_type") != req.document_type
        )
    ]

    template_sources = [
        s for s in all_selected
        if s.get("category") == "template"
    ]
    template_names = [s.get("name", "Wzór") for s in template_sources]
    has_template = len(template_sources) > 0
    primary_template = template_sources[0] if template_sources else None

    # Jeśli użytkownik załączył własny wzór, automatycznie zamroź go (jednorazowo) jako Blueprint
    active_blueprint_md = ""
    active_blueprint_fields: List[str] = []
    if primary_template is not None:
        bp_md = (primary_template.get("blueprint_markdown") or "").strip()
        if not bp_md:
            try:
                compiled = _compile_and_save_source_blueprint(
                    db,
                    uid,
                    note_id,
                    primary_template["_id"],
                    primary_template,
                    primary_template.get("_scope") or "note",
                )
                bp_md = (compiled.get("blueprint_markdown") or "").strip()
            except Exception as bp_err:
                print(f"[Sources Blueprint] Ostrzeżenie kompilacji wzoru ({primary_template.get('name')}): {bp_err}")
                bp_md = ""
        if bp_md:
            bp_fields = extract_blueprint_fields(bp_md)
            if bp_fields:
                active_blueprint_md = bp_md
                active_blueprint_fields = bp_fields

    use_user_blueprint = bool(active_blueprint_md and active_blueprint_fields)

    source_manifest_lines = []
    used_sources_meta = []
    for s in all_selected:
        cat = s.get("category") or "other"
        cat_label = CATEGORY_LABELS_PL.get(cat, "Załącznik")
        name = s.get("name") or "Plik"
        url = s.get("url") or ""
        source_manifest_lines.append(f"- [{cat_label}] {name} (URL: {url})")
        used_sources_meta.append(
            {
                "id": s["_id"],
                "name": name,
                "category": cat,
                "url": url,
            }
        )

    use_deterministic_standard = (
        req.document_type in ("annual_building_inspection", "five_year_building_inspection")
        and not has_template
    )
    use_deterministic_apartment = (
        req.document_type == "apartment_handover_inspection"
        and not has_template
    )

    apartment_photos: List[Dict[str, str]] = []
    if use_deterministic_apartment:
        apartment_photos = _collect_apartment_photos(note, all_selected)
        if not (req.cover_photo_url or "").strip() and apartment_photos:
            req.cover_photo_url = apartment_photos[0]["url"]

    location_context = ""
    if use_deterministic_apartment:
        addr_hint = _resolve_address_hint(req.property_address or "", note)
        if addr_hint:
            location_context = _enrich_location_highlights_with_gemini(
                addr_hint,
                (note.get("content") or "")[:1500],
            )

    if use_user_blueprint and primary_template is not None:
        base_prompt = build_blueprint_fill_json_prompt(
            template_name=primary_template.get("name") or "Wzór użytkownika",
            blueprint_markdown=active_blueprint_md,
            blueprint_fields=active_blueprint_fields,
            note=note,
            protocol_type_label=DOCUMENT_TYPES[req.document_type]["label"],
            inspector_name=req.inspector_name or "",
            license_number=req.license_number or "",
            inspection_date=req.inspection_date or "",
            property_address=req.property_address or "",
            protocol_number=(req.protocol_number or "").strip(),
            device_info=req.device_info or "",
            extra_param=req.extra_param or "",
            custom_instructions=req.custom_instructions or "",
            source_manifest_lines=source_manifest_lines,
            created_at_str=_serialize_dt(note.get("created_at")),
        )
    elif use_deterministic_apartment:
        base_prompt = build_deterministic_apartment_json_prompt(
            note=note,
            inspector_name=req.inspector_name or "",
            license_number=req.license_number or "",
            inspection_date=req.inspection_date or "",
            property_address=req.property_address or "",
            protocol_number=(req.protocol_number or "").strip(),
            cover_photo_url=(req.cover_photo_url or "").strip(),
            custom_instructions=req.custom_instructions or "",
            source_manifest_lines=source_manifest_lines,
            created_at_str=_serialize_dt(note.get("created_at")),
            location_context=location_context,
            photo_captions=[p.get("caption") or "" for p in apartment_photos if p.get("caption")],
        )
    elif use_deterministic_standard:
        base_prompt = build_deterministic_building_json_prompt(
            protocol_type=req.document_type,
            note=note,
            inspector_name=req.inspector_name or "",
            license_number=req.license_number or "",
            inspection_date=req.inspection_date or "",
            property_address=req.property_address or "",
            protocol_number=(req.protocol_number or "").strip(),
            cover_photo_url=(req.cover_photo_url or "").strip(),
            custom_instructions=req.custom_instructions or "",
            source_manifest_lines=source_manifest_lines,
            created_at_str=_serialize_dt(note.get("created_at")),
        )
    else:
        base_prompt = build_protocol_prompt(
            protocol_type=req.document_type,
            note=note,
            inspector_name=req.inspector_name or "",
            license_number=req.license_number or "",
            inspection_date=req.inspection_date or "",
            property_address=req.property_address or "",
            protocol_number=(req.protocol_number or "").strip(),
            cover_photo_url=(req.cover_photo_url or "").strip(),
            device_info=req.device_info or "",
            extra_param=req.extra_param or "",
            custom_instructions=req.custom_instructions or "",
            has_template=has_template,
            template_names=template_names,
            source_manifest_lines=source_manifest_lines,
            created_at_str=_serialize_dt(note.get("created_at")),
        )

    # Build multimodal Gemini parts
    parts: List[Dict[str, Any]] = [{"text": base_prompt}]
    inline_bytes_used = 0
    candidate_keys = get_candidate_gemini_keys()
    # Pick working key for Files API fallback if large PDFs appear
    files_api_key = candidate_keys[-1] if candidate_keys else ""

    for s in all_selected:
        # Gdy korzystamy z zamrożonego Blueprintu użytkownika, nie wysyłamy już ciężkiego PDF-a samego wzoru
        if use_user_blueprint and primary_template is not None and s["_id"] == primary_template["_id"]:
            continue
        cat = s.get("category") or "other"
        cat_label = CATEGORY_LABELS_PL.get(cat, "Załącznik")
        name = s.get("name") or "Plik"
        mime = (s.get("mime_type") or "application/octet-stream").split(";")[0].strip().lower()
        extracted_text = (s.get("extracted_text") or "").strip()

        if extracted_text:
            parts.append(
                {
                    "text": (
                        f"\n--- TREŚĆ ZAŁĄCZNIKA [{cat_label}] NAZWA: {name} ---\n"
                        f"{extracted_text[:30000]}\n"
                    )
                }
            )
            continue

        # Multimodal native support for PDFs and images
        is_pdf = mime == "application/pdf" or name.lower().endswith(".pdf")
        is_image = mime.startswith("image/") or any(
            name.lower().endswith(ext) for ext in (".jpg", ".jpeg", ".png", ".webp")
        )
        if not (is_pdf or is_image):
            continue

        raw_bytes = download_source_bytes(s.get("blob_path"), s.get("url"))
        if not raw_bytes:
            parts.append(
                {
                    "text": f"\n[UWAGA: Nie udało się pobrać pliku {name} ({cat_label}) z magazynu.]\n"
                }
            )
            continue

        effective_mime = "application/pdf" if is_pdf else (mime if mime.startswith("image/") else "image/jpeg")
        parts.append(
            {
                "text": (
                    f"\n--- ZAŁĄCZNIK MULTIMODALNY [{cat_label}] NAZWA: {name} "
                    f"(URL: {s.get('url') or ''}) ---"
                )
            }
        )

        if (
            len(raw_bytes) <= MAX_INLINE_FILE_BYTES
            and (inline_bytes_used + len(raw_bytes)) <= MAX_TOTAL_INLINE_BYTES
        ):
            inline_bytes_used += len(raw_bytes)
            parts.append(
                {
                    "inline_data": {
                        "mime_type": effective_mime,
                        "data": base64.b64encode(raw_bytes).decode("utf-8"),
                    }
                }
            )
        elif files_api_key:
            file_uri = None
            for k in candidate_keys:
                file_uri = _upload_to_gemini_files_api(k, raw_bytes, effective_mime, name)
                if file_uri:
                    break
            if file_uri:
                parts.append(
                    {
                        "file_data": {
                            "mime_type": effective_mime,
                            "file_uri": file_uri,
                        }
                    }
                )

    cover_url = (req.cover_photo_url or "").strip()
    proto_num = (req.protocol_number or "").strip()

    try:
        if use_user_blueprint:
            parsed_json, model_used = _call_gemini_json(
                parts, max_output_tokens=16384, temperature=0.0
            )
            generated_md = render_blueprint_markdown(
                active_blueprint_md,
                parsed_json if isinstance(parsed_json, dict) else {},
                protocol_number=proto_num,
                property_address=req.property_address or "",
                cover_photo_url=cover_url,
                inspector_name=req.inspector_name or "",
                license_number=req.license_number or "",
                inspection_date=req.inspection_date or "",
                used_sources_meta=used_sources_meta,
            )
        elif use_deterministic_apartment:
            parsed_json, model_used = _call_gemini_json(
                parts, max_output_tokens=16384, temperature=0.2
            )
            generated_md = render_apartment_handover_protocol(
                data=parsed_json if isinstance(parsed_json, dict) else {},
                protocol_number=proto_num,
                property_address=req.property_address or "",
                cover_photo_url=cover_url,
                inspector_name=req.inspector_name or "",
                license_number=req.license_number or "",
                inspection_date=req.inspection_date or "",
                apartment_photos=apartment_photos,
                used_sources_meta=used_sources_meta,
            )
        elif use_deterministic_standard:
            parsed_json, model_used = _call_gemini_json(
                parts, max_output_tokens=16384, temperature=0.0
            )
            generated_md = render_standard_building_protocol(
                protocol_type=req.document_type,
                data=parsed_json if isinstance(parsed_json, dict) else {},
                protocol_number=proto_num,
                property_address=req.property_address or "",
                cover_photo_url=cover_url,
                inspector_name=req.inspector_name or "",
                license_number=req.license_number or "",
                inspection_date=req.inspection_date or "",
                used_sources_meta=used_sources_meta,
            )
        else:
            generated_md, model_used = _call_gemini_multimodal_generate(parts)
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Błąd generowania dokumentu przez AI: {e}",
        )

    if cover_url and cover_url not in generated_md:
        alt_text = (req.property_address or "").strip() or "Zdjęcie obiektu"
        img_md = f"\n![{alt_text}]({cover_url})\n"
        # Wstaw zdjęcie tytułowe tuż przed pierwszą sekcją ## lub po pierwszym nagłówku #
        m_sec = re.search(r"\n##\s+", generated_md)
        if m_sec:
            idx = m_sec.start()
            generated_md = generated_md[:idx].rstrip() + "\n" + img_md + "\n" + generated_md[idx:].lstrip("\n")
        else:
            lines_md = generated_md.splitlines()
            if lines_md and lines_md[0].startswith("#"):
                generated_md = lines_md[0] + "\n" + img_md + "\n" + "\n".join(lines_md[1:])
            else:
                generated_md = img_md + "\n" + generated_md

    doc_type_label = DOCUMENT_TYPES[req.document_type]["label"]
    subject_label = (
        req.property_address.strip()
        if req.property_address and req.property_address.strip()
        else (note.get("title") or "Obiekt budowlany")
    )
    year_str = datetime.now(timezone.utc).strftime("%Y")
    doc_title = (
        f"Nr {proto_num} — {doc_type_label} — {subject_label}"
        if proto_num
        else f"{doc_type_label} — {subject_label} ({year_str})"
    )

    initial_attachments: List[Dict[str, Any]] = []
    if use_deterministic_apartment and apartment_photos:
        for idx, ph in enumerate(apartment_photos[:20], start=1):
            initial_attachments.append(
                {
                    "id": str(uuid.uuid4()),
                    "url": ph["url"],
                    "caption": ph.get("caption") or f"Zdjęcie mieszkania {idx}",
                    "section": ph.get("section") or "Dokumentacja mieszkania",
                    "topic_id": None,
                }
            )

    initial_floor_plan: Optional[Dict[str, Any]] = None
    if req.document_type == "apartment_handover_inspection":
        try:
            fp_data, fp_model = generate_floor_plan_from_note(
                note=note,
                protocol_content=generated_md,
                fallback_title=f"Rzut poglądowy — {subject_label}",
            )
            initial_floor_plan = fp_data
            print(f"[FloorPlan] Automatycznie wygenerowano rzut 2D ({len(fp_data.get('rooms') or [])} pom., model={fp_model})")
        except Exception as fp_err:
            print(f"[FloorPlan] Ostrzeżenie — nie udało się automatycznie wygenerować rzutu: {fp_err}")

    now = datetime.now(timezone.utc)
    doc_record = {
        "document_type": req.document_type,
        "document_type_label": doc_type_label,
        "protocol_number": proto_num or None,
        "cover_photo_url": cover_url or None,
        "attachments": initial_attachments,
        "floor_plan": initial_floor_plan,
        "title": doc_title,
        "content": generated_md,
        "used_sources": used_sources_meta,
        "used_template_name": template_names[0] if template_names else None,
        "custom_instructions": req.custom_instructions or "",
        "model_used": model_used,
        "created_at": now,
        "updated_at": now,
    }

    doc_ref = _get_generated_docs_ref(db, uid, note_id).document()
    doc_ref.set(doc_record)

    return _serialize_generated_doc(doc_ref.id, doc_record)


def _apply_cover_photo_to_markdown(
    content: str,
    old_cover_url: Optional[str],
    new_cover_url: Optional[str],
    alt_text: str = "Zdjęcie obiektu",
) -> str:
    """
    Aktualizuje, wstawia lub usuwa zdjęcie na stronie tytułowej w treści Markdown protokołu.
    Obsługuje:
      1) standardową tabelę tytułową (`| **Zdjęcie tytułowe obiektu** | ... |`),
      2) istniejące zdjęcie o poprzednim URL (`old_cover_url`),
      3) placeholder `[brak zdjęcia tytułowego]` z własnego wzoru (blueprint),
      4) dowolne istniejące zdjęcie w sekcji tytułowej (przed pierwszą sekcją `## `),
      5) wstawienie nowego zdjęcia tuż przed pierwszą sekcją `## ` lub pod nagłówkiem `# `.
    """
    text = content or ""
    old_url = (old_cover_url or "").strip()
    new_url = (new_cover_url or "").strip()
    clean_alt = (
        (alt_text or "Zdjęcie obiektu")
        .replace("[", "(")
        .replace("]", ")")
        .replace("|", "/")
        .strip()
        or "Zdjęcie obiektu"
    )
    new_img_md = f"![{clean_alt}]({new_url})" if new_url else ""

    def _remove_match_cleanly(src: str, start: int, end: int) -> str:
        line_start = src.rfind("\n", 0, start) + 1
        line_end = src.find("\n", end)
        if line_end == -1:
            line_end = len(src)
        line = src[line_start:line_end]
        if line.lstrip().startswith("|"):
            return src[:start] + "[brak zdjęcia tytułowego]" + src[end:]
        remaining_line = (src[line_start:start] + src[end:line_end]).strip()
        if not remaining_line:
            cut_end = line_end + 1 if line_end < len(src) else line_end
            updated = src[:line_start] + src[cut_end:]
            return re.sub(r"\n{3,}", "\n\n", updated).strip() + ("\n" if src.endswith("\n") else "")
        return src[:start] + src[end:]

    # 1) Tabela tytułowa w standardowym protokole
    table_row_re = re.compile(
        r"^(\|\s*\*\*Zdjęcie\s+tytułowe[^|]*\*\*\s*\|\s*)(.*?)(\s*\|)\s*$",
        re.IGNORECASE | re.MULTILINE,
    )
    m_table = table_row_re.search(text)
    if m_table:
        replacement_cell = new_img_md if new_url else "[do uzupełnienia]"
        return (
            text[: m_table.start()]
            + f"{m_table.group(1)}{replacement_cell}{m_table.group(3)}"
            + text[m_table.end() :]
        )

    # 2) Dokładne dopasowanie poprzedniego URL zdjęcia tytułowego
    if old_url:
        old_img_re = re.compile(r"!\[([^\]]*)\]\(" + re.escape(old_url) + r"\)")
        m_old = old_img_re.search(text)
        if m_old:
            if new_url:
                existing_alt = (m_old.group(1) or "").strip() or clean_alt
                return text[: m_old.start()] + f"![{existing_alt}]({new_url})" + text[m_old.end() :]
            return _remove_match_cleanly(text, m_old.start(), m_old.end())

    # 3) Placeholder z blueprintu / wzoru
    placeholder = "[brak zdjęcia tytułowego]"
    if new_url and placeholder in text:
        return text.replace(placeholder, new_img_md, 1)

    # 4) Istniejące zdjęcie w części tytułowej (przed pierwszą sekcją ## )
    m_first_sec = re.search(r"\n##\s+", text)
    title_limit = m_first_sec.start() if m_first_sec else min(len(text), 1800)
    title_head = text[:title_limit]
    m_any_img = re.search(r"!\[([^\]]*)\]\(([^)\s]+)\)", title_head)
    if m_any_img:
        if new_url:
            existing_alt = (m_any_img.group(1) or "").strip() or clean_alt
            return (
                text[: m_any_img.start()]
                + f"![{existing_alt}]({new_url})"
                + text[m_any_img.end() :]
            )
        return _remove_match_cleanly(text, m_any_img.start(), m_any_img.end())

    # 5) Brak zdjęcia i brak placeholdera — wstaw nowe na stronę tytułową
    if new_url:
        img_block = f"\n{new_img_md}\n"
        if m_first_sec:
            idx = m_first_sec.start()
            return text[:idx].rstrip() + "\n" + img_block + "\n" + text[idx:].lstrip("\n")
        lines_md = text.splitlines()
        if lines_md and lines_md[0].startswith("#"):
            return lines_md[0] + "\n" + img_block + "\n" + "\n".join(lines_md[1:])
        return f"{new_img_md}\n\n{text}".strip()

    return text


@router.patch("/{note_id}/documents/{doc_id}")
def update_generated_document(
    note_id: str,
    doc_id: str,
    req: GeneratedDocumentUpdateRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    uid = user["uid"]
    doc_ref = _get_generated_docs_ref(db, uid, note_id).document(doc_id)
    snap = doc_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Wygenerowany dokument nie został znaleziony.")

    existing_data = snap.to_dict() or {}
    updates: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
    if req.title is not None and req.title.strip():
        updates["title"] = req.title.strip()
    if req.content is not None:
        updates["content"] = req.content
    if req.cover_photo_url is not None:
        new_cover = req.cover_photo_url.strip()
        updates["cover_photo_url"] = new_cover or None
        if req.content is None:
            alt_label = (updates.get("title") or existing_data.get("title") or "Zdjęcie obiektu").strip()
            updates["content"] = _apply_cover_photo_to_markdown(
                existing_data.get("content") or "",
                existing_data.get("cover_photo_url"),
                new_cover,
                alt_text=alt_label,
            )
    if req.attachments is not None:
        updates["attachments"] = [a.model_dump() for a in req.attachments]
    if req.google_doc_id is not None:
        updates["google_doc_id"] = req.google_doc_id.strip() or None
    if req.google_doc_url is not None:
        updates["google_doc_url"] = req.google_doc_url.strip() or None
    if req.floor_plan is not None:
        updates["floor_plan"] = normalize_floor_plan(
            req.floor_plan,
            fallback_title=f"Rzut poglądowy — {existing_data.get('title') or 'Mieszkanie'}",
        )

    doc_ref.update(updates)
    merged = {**existing_data, **updates}
    return _serialize_generated_doc(doc_id, merged)


def _decode_data_url_bytes(data_url: str) -> bytes:
    clean = (data_url or "").strip()
    if "," in clean:
        clean = clean.split(",", 1)[1]
    return base64.b64decode(clean)


@router.post("/{note_id}/documents/{doc_id}/floor-plan/generate")
def generate_protocol_floor_plan(
    note_id: str,
    doc_id: str,
    req: GenerateFloorPlanRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Generuje lub modyfikuje (wg instrukcji użytkownika) edytowalny rzut 2D mieszkania (JSON)
    na podstawie notatki, transkrypcji i wygenerowanego protokołu.
    """
    enforce_ai_quota(db, user, category="llm", feature="floor_plan_json")
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie została znaleziona.")

    doc_ref = _get_generated_docs_ref(db, uid, note_id).document(doc_id)
    snap = doc_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Wygenerowany dokument nie został znaleziony.")

    existing_data = snap.to_dict() or {}
    current_fp = req.current_floor_plan or existing_data.get("floor_plan")
    fallback_title = f"Rzut poglądowy — {existing_data.get('title') or note.get('title') or 'Mieszkanie'}"

    try:
        fp_data, _ = generate_floor_plan_from_note(
            note=note,
            protocol_content=existing_data.get("content") or "",
            current_floor_plan=current_fp,
            refinement_instruction=req.refinement_instruction or "",
            fallback_title=fallback_title,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Nie udało się wygenerować rzutu 2D: {e}")

    now = datetime.now(timezone.utc)
    updates = {"floor_plan": fp_data, "updated_at": now}
    doc_ref.update(updates)
    merged = {**existing_data, **updates}
    return _serialize_generated_doc(doc_id, merged)


@router.post("/{note_id}/documents/{doc_id}/floor-plan/render-visual")
def render_protocol_floor_plan_visual(
    note_id: str,
    doc_id: str,
    req: RenderFloorPlanVisualRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Wariant B: Renderuje marketingową wizualizację rzutu mieszkania z meblami (2D z góry lub 3D izometryczny)
    na podstawie zatwierdzonego/poprawionego rzutu 2D (Gemini Image / Nano Banana).
    Zapisuje obraz w Cloud Storage, aktualizuje floor_plan.rendered_image_url oraz (opcjonalnie)
    dodaje gotową grafikę do galerii A4 (i eksportu AgentOS).
    """
    enforce_ai_quota(db, user, category="image", feature="floor_plan_render_visual")
    uid = user["uid"]
    doc_ref = _get_generated_docs_ref(db, uid, note_id).document(doc_id)
    snap = doc_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Wygenerowany dokument nie został znaleziony.")

    existing_data = snap.to_dict() or {}
    norm_fp = normalize_floor_plan(
        req.floor_plan,
        fallback_title=f"Rzut poglądowy — {existing_data.get('title') or 'Mieszkanie'}",
    )

    sketch_bytes: Optional[bytes] = None
    if req.sketch_data_url:
        try:
            sketch_bytes = _decode_data_url_bytes(req.sketch_data_url)
        except Exception as dec_err:
            print(f"[FloorPlan Visual] Ostrzeżenie dekodowania szkicu PNG: {dec_err}")

    style = "3d_isometric" if req.style == "3d_isometric" else "2d_furnished"

    try:
        img_bytes, img_mime, _ = generate_furnished_floor_plan_image(
            floor_plan=norm_fp,
            sketch_png_bytes=sketch_bytes,
            style=style,
            extra_notes=req.extra_notes or "",
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    ext = "png" if "png" in img_mime.lower() else ("webp" if "webp" in img_mime.lower() else "jpg")
    stored_filename = f"floorplan_visual_{uuid.uuid4()}.{ext}"
    cloud_url, _, _ = upload_source_file_sync(img_bytes, stored_filename, img_mime)
    if not cloud_url:
        _, local_url = save_media_file_local(img_bytes, stored_filename)
        cloud_url = local_url

    norm_fp["rendered_image_url"] = cloud_url
    norm_fp["rendered_image_style"] = style
    norm_fp["updated_at"] = datetime.now(timezone.utc).isoformat()

    attachments: List[Dict[str, Any]] = list(existing_data.get("attachments") or [])
    if req.add_to_gallery:
        caption = (
            "Wizualizacja rzutu mieszkania 3D z meblami (AI)"
            if style == "3d_isometric"
            else "Rzut mieszkania 2D z umeblowaniem (AI)"
        )
        new_att = {
            "id": str(uuid.uuid4()),
            "url": cloud_url,
            "caption": caption,
            "section": "Rzut mieszkania",
            "topic_id": "floor_plan_visual",
        }
        replaced = False
        for i, item in enumerate(attachments):
            if item.get("topic_id") == "floor_plan_visual":
                attachments[i] = new_att
                replaced = True
                break
        if not replaced:
            attachments.insert(0, new_att)

    now = datetime.now(timezone.utc)
    updates = {
        "floor_plan": norm_fp,
        "attachments": attachments,
        "updated_at": now,
    }
    doc_ref.update(updates)
    merged = {**existing_data, **updates}
    return _serialize_generated_doc(doc_id, merged)


@router.post("/{note_id}/documents/{doc_id}/floor-plan/save-png")
def save_protocol_floor_plan_png(
    note_id: str,
    doc_id: str,
    req: SaveFloorPlanPngRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Zapisuje wyeksportowany czysty rzut techniczny 2D (PNG) jako załącznik fotograficzny
    w galerii A4 protokołu (gotowy do druku i wysłania do AgentOS).
    """
    uid = user["uid"]
    doc_ref = _get_generated_docs_ref(db, uid, note_id).document(doc_id)
    snap = doc_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Wygenerowany dokument nie został znaleziony.")

    try:
        png_bytes = _decode_data_url_bytes(req.image_data_url)
    except Exception:
        raise HTTPException(status_code=400, detail="Nieprawidłowy format obrazu PNG.")

    if not png_bytes:
        raise HTTPException(status_code=400, detail="Pusty plik obrazu rzutu.")

    stored_filename = f"floorplan_2d_{uuid.uuid4()}.png"
    cloud_url, _, _ = upload_source_file_sync(png_bytes, stored_filename, "image/png")
    if not cloud_url:
        _, local_url = save_media_file_local(png_bytes, stored_filename)
        cloud_url = local_url

    existing_data = snap.to_dict() or {}
    attachments: List[Dict[str, Any]] = list(existing_data.get("attachments") or [])
    new_att = {
        "id": str(uuid.uuid4()),
        "url": cloud_url,
        "caption": (req.caption or "").strip() or "Rzut poglądowy mieszkania 2D",
        "section": "Rzut mieszkania",
        "topic_id": "floor_plan_2d",
    }
    replaced = False
    for i, item in enumerate(attachments):
        if item.get("topic_id") == "floor_plan_2d":
            attachments[i] = new_att
            replaced = True
            break
    if not replaced:
        attachments.insert(0, new_att)

    now = datetime.now(timezone.utc)
    updates = {"attachments": attachments, "updated_at": now}
    doc_ref.update(updates)
    merged = {**existing_data, **updates}
    return _serialize_generated_doc(doc_id, merged)


@router.post("/{note_id}/documents/{doc_id}/cover-photo")
async def upload_protocol_cover_photo(
    note_id: str,
    doc_id: str,
    file: UploadFile = File(...),
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Wgrywa nowe zdjęcie (również HEIC/HEIF z iPhone'a) i ustawia je jako zdjęcie na stronie
    tytułowej wygenerowanego protokołu, automatycznie podmieniając je w treści Markdown.
    """
    uid = user["uid"]
    doc_ref = _get_generated_docs_ref(db, uid, note_id).document(doc_id)
    snap = doc_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Wygenerowany dokument nie został znaleziony.")

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Przesłany plik zdjęcia jest pusty.")

    original_name = (file.filename or "okladka.jpg").strip()
    guessed_mime, _ = mimetypes.guess_type(original_name)
    raw_mime = file.content_type or guessed_mime or "image/jpeg"

    ext = original_name.rsplit(".", 1)[-1].lower() if "." in original_name else "jpg"
    try:
        from src.services.storage_service import normalize_image_for_web

        file_bytes, raw_mime, norm_ext = normalize_image_for_web(
            file_bytes, original_name, raw_mime
        )
        if norm_ext:
            ext = norm_ext.lstrip(".")
    except Exception:
        pass

    ext = re.sub(r"[^a-z0-9]", "", ext)[:10] or "jpg"
    stored_filename = f"cover_{uuid.uuid4()}.{ext}"

    cloud_url, _, _ = upload_source_file_sync(file_bytes, stored_filename, raw_mime)
    if not cloud_url:
        _, local_url = save_media_file_local(file_bytes, stored_filename)
        cloud_url = local_url

    existing_data = snap.to_dict() or {}
    alt_label = (existing_data.get("title") or "Zdjęcie tytułowe obiektu").strip()
    updated_content = _apply_cover_photo_to_markdown(
        existing_data.get("content") or "",
        existing_data.get("cover_photo_url"),
        cloud_url,
        alt_text=alt_label,
    )

    now = datetime.now(timezone.utc)
    updates = {
        "cover_photo_url": cloud_url,
        "content": updated_content,
        "updated_at": now,
    }
    doc_ref.update(updates)
    merged = {**existing_data, **updates}
    return _serialize_generated_doc(doc_id, merged)


@router.post("/{note_id}/documents/{doc_id}/attachments", status_code=status.HTTP_201_CREATED)
async def upload_protocol_attachment(
    note_id: str,
    doc_id: str,
    file: UploadFile = File(...),
    caption: str = Form("Zdjęcie z przeglądu"),
    section: str = Form("Dokumentacja fotograficzna"),
    topic_id: Optional[str] = Form(None),
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Wgrywa zatwierdzone zdjęcie / klatkę bezpośrednio jako załącznik fotograficzny
    do wygenerowanego protokołu (bez wrzucania go do plików źródłowych w lewym panelu).
    """
    uid = user["uid"]
    doc_ref = _get_generated_docs_ref(db, uid, note_id).document(doc_id)
    snap = doc_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Wygenerowany dokument nie został znaleziony.")

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Przesłany plik zdjęcia jest pusty.")

    original_name = (file.filename or "zalacznik.jpg").strip()
    guessed_mime, _ = mimetypes.guess_type(original_name)
    raw_mime = file.content_type or guessed_mime or "image/jpeg"

    # Konwersja HEIC/HEIF z iPhone'a na JPEG + korekcja orientacji EXIF
    ext = original_name.rsplit(".", 1)[-1].lower() if "." in original_name else "jpg"
    try:
        from src.services.storage_service import normalize_image_for_web
        file_bytes, raw_mime, norm_ext = normalize_image_for_web(
            file_bytes, original_name, raw_mime
        )
        if norm_ext:
            ext = norm_ext.lstrip(".")
    except Exception:
        pass

    ext = re.sub(r"[^a-z0-9]", "", ext)[:10] or "jpg"
    stored_filename = f"proto_{uuid.uuid4()}.{ext}"

    cloud_url, _, _ = upload_source_file_sync(file_bytes, stored_filename, raw_mime)
    if not cloud_url:
        _, local_url = save_media_file_local(file_bytes, stored_filename)
        cloud_url = local_url

    data = snap.to_dict() or {}
    existing: List[Dict[str, Any]] = list(data.get("attachments") or [])

    new_item: Dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "url": cloud_url,
        "caption": (caption or "").strip() or "Zdjęcie z przeglądu",
        "section": (section or "").strip() or "Dokumentacja fotograficzna",
        "topic_id": (topic_id or "").strip() or None,
    }

    # Jeśli użytkownik podmienia klatkę dla tego samego tematu (topic_id), zaktualizuj w miejscu
    replaced = False
    if new_item["topic_id"]:
        for idx, item in enumerate(existing):
            if item.get("topic_id") == new_item["topic_id"]:
                existing[idx] = new_item
                replaced = True
                break
    if not replaced:
        existing.append(new_item)

    now = datetime.now(timezone.utc)
    updates = {"attachments": existing, "updated_at": now}
    doc_ref.update(updates)
    merged = {**data, **updates}
    return _serialize_generated_doc(doc_id, merged)


@router.delete("/{note_id}/documents/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_generated_document(
    note_id: str,
    doc_id: str,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    uid = user["uid"]
    doc_ref = _get_generated_docs_ref(db, uid, note_id).document(doc_id)
    snap = doc_ref.get()
    if not snap.exists:
        raise HTTPException(status_code=404, detail="Wygenerowany dokument nie został znaleziony.")
    doc_ref.delete()
    return None


# ─── AI Photo Topic Suggestion & Frame Matching (Video/Photo Attachments) ────


class SuggestPhotoTopicsRequest(BaseModel):
    protocol_content: Optional[str] = ""
    document_type: Optional[str] = "annual_building_inspection"
    max_topics: int = Field(default=10, ge=3, le=18)


class PhotoTopicItem(BaseModel):
    id: str
    title: str
    section: str = ""
    auto_caption: str = ""
    reason: str = ""
    priority: str = "medium"


class FrameCandidateInput(BaseModel):
    id: str
    source_type: str = "video"  # "video" | "photo"
    label: str = ""
    time_sec: Optional[float] = None
    data_url: Optional[str] = None
    image_url: Optional[str] = None


class MatchPhotoTopicsRequest(BaseModel):
    topics: List[PhotoTopicItem]
    candidates: List[FrameCandidateInput]


def _call_gemini_json(
    parts: List[Dict[str, Any]],
    max_output_tokens: int = 4096,
    temperature: float = 0.0,
) -> tuple[Any, str]:
    """
    Wywołuje natywne Gemini REST generateContent w trybie JSON (domyślnie temperature=0.0)
    z retry dla 429/503 i fallbackiem modeli.
    """
    candidates = get_candidate_gemini_keys()
    if not candidates:
        raise RuntimeError("Brak skonfigurowanego klucza GEMINI_API_KEY.")

    models = [
        "gemini-2.5-flash",
        "gemini-flash-latest",
        "gemini-flash-lite-latest",
        "gemini-3.5-flash-lite",
    ]
    last_err: Optional[Exception] = None
    saw_high_demand = False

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
                            "temperature": temperature,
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
                    with urllib.request.urlopen(req, timeout=120) as resp:
                        result = json.loads(resp.read().decode("utf-8"))

                    cand_list = result.get("candidates") or []
                    if cand_list:
                        out_parts = cand_list[0].get("content", {}).get("parts", [])
                        raw_text = "".join(p.get("text", "") for p in out_parts).strip()
                        if raw_text:
                            raw_text = re.sub(r"^```json\s*", "", raw_text)
                            raw_text = re.sub(r"^```\s*", "", raw_text)
                            raw_text = re.sub(r"\s*```$", "", raw_text).strip()
                            parsed = json.loads(raw_text)
                            um = result.get("usageMetadata") or {}
                            record_gemini_usage(
                                model,
                                int(um.get("promptTokenCount", 0) or 0),
                                int(um.get("candidatesTokenCount", 0) or 0),
                            )
                            return parsed, model
                    break
                except urllib.error.HTTPError as e:
                    err_body = ""
                    try:
                        err_body = e.read().decode("utf-8", errors="ignore")[:300]
                    except Exception:
                        pass
                    last_err = RuntimeError(f"Gemini HTTP {e.code} ({model}): {err_body}")
                    print(f"[Photo Topics AI] {last_err}")
                    if e.code in (401, 403) or (
                        e.code == 400
                        and any(tok in err_body for tok in ("API key not valid", "API_KEY_INVALID", "ACCESS_TOKEN_TYPE_UNSUPPORTED"))
                    ):
                        key_invalid = True
                        break
                    if e.code in (429, 503):
                        saw_high_demand = True
                        if attempt == 0:
                            time.sleep(2.0)
                            continue
                    break
                except Exception as e:
                    last_err = e
                    print(f"[Photo Topics AI] Błąd ({model}): {e}")
                    break

    if saw_high_demand:
        raise RuntimeError(
            "Serwery Google Gemini są chwilowo przeciążone (HTTP 503 / 429). Spróbuj ponownie za chwilę."
        )
    raise RuntimeError(f"Błąd analizy AI: {last_err}")


@router.post("/{note_id}/documents/suggest-photo-topics")
def suggest_protocol_photo_topics(
    note_id: str,
    req: SuggestPhotoTopicsRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Krok 1 selekcji załączników fotograficznych:
    Na podstawie wygenerowanego protokołu (lub notatki i transkrypcji) proponuje listę
    konkretnych tematów / usterek / elementów budynku, które warto udokumentować zdjęciem.
    """
    enforce_ai_quota(db, user, category="llm", feature="suggest_photo_topics")
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie została znaleziona.")

    protocol_text = (req.protocol_content or "").strip()
    if not protocol_text:
        # Pobierz najnowszy wygenerowany protokół dla tej notatki, jeśli istnieje
        docs: List[Dict[str, Any]] = []
        for snap in _get_generated_docs_ref(db, uid, note_id).stream():
            d = snap.to_dict() or {}
            docs.append(d)
        docs.sort(key=lambda x: _serialize_dt(x.get("created_at")), reverse=True)
        if docs:
            protocol_text = (docs[0].get("content") or "").strip()

    note_content = (note.get("content") or "").strip()
    raw_transcript = (note.get("raw_transcript") or "").strip()

    is_apartment_doc = (req.document_type or "") == "apartment_handover_inspection"
    if is_apartment_doc:
        role_hint = "doświadczonym inspektorem odbiorów mieszkań i doradcą ds. nieruchomości przygotowującym galerię zdjęć do protokołu odbioru i oferty sprzedaży mieszkania"
        focus_hint = "konkretnych pomieszczeniach, atutach wnętrza oraz ewentualnych usterkach wspomnianych w protokole lub podczas oględzin (np. salon, kuchnia, łazienka, sypialnie, balkon/widok z okna, stolarka okienna, podłogi, ewentualne usterki, budynek z zewnątrz)"
        caption_style = "atrakcyjnym, konkretnym językiem mieszkaniowo-technicznym po polsku (1 krótkie zdanie)"
    else:
        role_hint = "doświadczonym inspektorem budowlanym przygotowującym dokumentację fotograficzną (załączniki zdjęciowe) do protokołu przeglądu budowlanego"
        focus_hint = "konkretnych elementach i usterkach wspomnianych w protokole lub podczas oględzin (np. kominy, obróbki blacharskie, pokrycie dachowe, rynny, pęknięcia elewacji, balkony, instalacje, cokoły, widoki ogólne)"
        caption_style = "rzeczowym językiem inżynierskim po polsku (1 krótkie zdanie)"

    prompt = f"""Jesteś {role_hint}.

Na podstawie poniższego protokołu oraz notatki i transkrypcji z oględzin wytypuj od 4 do {req.max_topics} NAJWAŻNIEJSZYCH tematów / elementów / ujęć, które MUSZĄ lub POWINNY zostać przedstawione w formie zdjęcia w protokole.

ZASADY:
1. Skup się wyłącznie na {focus_hint}.
2. Dla każdego tematu przygotuj profesjonalny, gotowy podpis zdjęcia do protokołu (`auto_caption`), napisany {caption_style}.
3. Nadaj priorytet: `"high"` (usterka / zalecenie pilne / kluczowy element), `"medium"` (ważny element oceny stanu), `"low"` (zdjęcie poglądowe).
4. Zwróć WYŁĄCZNIE poprawny JSON w formacie:
{{
  "topics": [
    {{
      "id": "topic_1",
      "title": "Krótki tytuł tematu (3-7 słów)",
      "section": "Sekcja protokołu (np. Dach i kominy, Elewacja, Instalacje)",
      "auto_caption": "Gotowy formalny podpis zdjęcia do protokołu",
      "reason": "Krótkie uzasadnienie (1 zdanie), dlaczego warto pokazać to na zdjęciu",
      "priority": "high"
    }}
  ]
}}

--- PROTOKÓŁ KOŃCOWY ---
{protocol_text[:20000] if protocol_text else "(brak jeszcze wygenerowanego protokołu — oprzyj się na notatce i transkrypcji)"}

--- NOTATKA Z PRZEGLĄDU ---
Tytuł: {note.get("title") or ""}
{note_content[:12000]}

--- TRANSKRYPCJA Z OGLĘDZIN ---
{raw_transcript[:15000]}
"""
    try:
        parsed, model_used = _call_gemini_json([{"text": prompt}], max_output_tokens=4096)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    raw_topics = parsed.get("topics") if isinstance(parsed, dict) else (parsed if isinstance(parsed, list) else [])
    cleaned = []
    for idx, item in enumerate(raw_topics or [], start=1):
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        if not title:
            continue
        cleaned.append(
            {
                "id": str(item.get("id") or f"topic_{idx}"),
                "title": title,
                "section": str(item.get("section") or "Dokumentacja fotograficzna").strip(),
                "auto_caption": str(item.get("auto_caption") or title).strip(),
                "reason": str(item.get("reason") or "").strip(),
                "priority": str(item.get("priority") or "medium").lower()
                if str(item.get("priority") or "").lower() in ("high", "medium", "low")
                else "medium",
            }
        )

    return {"topics": cleaned, "model_used": model_used}


@router.post("/{note_id}/documents/match-photo-topics")
def match_protocol_photo_topics(
    note_id: str,
    req: MatchPhotoTopicsRequest,
    user: dict = Depends(verify_token),
    db=Depends(get_db),
):
    """
    Krok 2 selekcji załączników fotograficznych:
    Dopasowuje zatwierdzoną przez użytkownika listę tematów zdjęć do kandydackich klatek
    wyciętych ze WSZYSTKICH dostępnych materiałów wideo i zdjęć w notatce.
    """
    enforce_ai_quota(db, user, category="llm", feature="match_photo_topics")
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie została znaleziona.")

    if not req.topics:
        return {"matches": {}, "model_used": "none"}
    if not req.candidates:
        return {"matches": {t.id: [] for t in req.topics}, "model_used": "none"}

    topics_desc = "\n".join(
        f'- id="{t.id}" | Temat: {t.title} | Sekcja: {t.section} | Opis: {t.auto_caption}'
        for t in req.topics
    )

    parts: List[Dict[str, Any]] = [
        {
            "text": f"""Jesteś inspektorem budowlanym dopasowującym klatki z filmów i zdjęcia z oględzin do zatwierdzonej listy tematów zdjęć do protokołu.

ZATWIERDZONE TEMATY ZDJĘĆ DO ZNALEZIENIA:
{topics_desc}

Poniżej otrzymasz zestaw ponumerowanych kandydatów (klatek z różnych filmów oraz istniejących zdjęć), każdy oznaczony dokładnym `candidate_id`.
Dla KAŻDEGO tematu (`topic_id`) wskaż od 1 do 3 NAJLEPIEJ pasujących kandydatów wizualnie (albo pustą listę `[]`, jeśli żaden kadr nie przedstawia danego elementu).

Zwróć WYŁĄCZNIE poprawny JSON w formacie:
{{
  "matches": {{
    "topic_1": [
      {{
        "candidate_id": "cand_...",
        "confidence": "high",
        "reason": "Krótkie (max 10 słów) wyjaśnienie co widać na tym kadrze"
      }}
    ]
  }}
}}
"""
        }
    ]

    # Limit do 28 lekkich miniatur, żeby odpowiedź była szybka (<10s) i mieściła się w limicie inline
    valid_candidate_ids = set()
    for cand in req.candidates[:28]:
        mime = "image/jpeg"
        b64_data = ""
        if cand.data_url and cand.data_url.startswith("data:"):
            try:
                header, b64_part = cand.data_url.split(",", 1)
                if ";" in header and ":" in header:
                    mime = header.split(":", 1)[1].split(";", 1)[0].strip() or "image/jpeg"
                b64_data = b64_part.strip()
            except Exception:
                continue
        elif cand.image_url:
            raw_bytes = download_source_bytes(None, cand.image_url)
            if raw_bytes:
                raw_bytes, mime, _ = normalize_image_for_web(raw_bytes, filename=cand.label, content_type="image/jpeg")
                b64_data = base64.b64encode(raw_bytes).decode("utf-8")

        if not b64_data:
            continue

        valid_candidate_ids.add(cand.id)
        time_info = f" (czas: {cand.time_sec:.1f}s)" if cand.time_sec is not None else ""
        parts.append(
            {
                "text": f"\n[KANDYDAT candidate_id=\"{cand.id}\" | źródło: {cand.source_type} | {cand.label}{time_info}]"
            }
        )
        parts.append(
            {
                "inline_data": {
                    "mime_type": mime,
                    "data": b64_data,
                }
            }
        )

    if not valid_candidate_ids:
        return {"matches": {t.id: [] for t in req.topics}, "model_used": "none"}

    try:
        parsed, model_used = _call_gemini_json(parts, max_output_tokens=4096)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    raw_matches = parsed.get("matches") if isinstance(parsed, dict) else {}
    cleaned_matches: Dict[str, List[Dict[str, str]]] = {}
    for t in req.topics:
        items = raw_matches.get(t.id) if isinstance(raw_matches, dict) else []
        valid_list = []
        seen_c = set()
        for m in items or []:
            if not isinstance(m, dict):
                continue
            cid = str(m.get("candidate_id") or "").strip()
            if cid in valid_candidate_ids and cid not in seen_c:
                seen_c.add(cid)
                conf = str(m.get("confidence") or "medium").lower()
                if conf not in ("high", "medium", "low"):
                    conf = "medium"
                valid_list.append(
                    {
                        "candidate_id": cid,
                        "confidence": conf,
                        "reason": str(m.get("reason") or "").strip(),
                    }
                )
        cleaned_matches[t.id] = valid_list

    return {"matches": cleaned_matches, "model_used": model_used}
