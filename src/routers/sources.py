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
from src.services.inspection_protocols import INSPECTION_PROTOCOLS, build_protocol_prompt
from src.services.protocol_renderer import (
    build_blueprint_fill_json_prompt,
    build_deterministic_building_json_prompt,
    build_template_blueprint_compiler_prompt,
    extract_blueprint_fields,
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


def extract_text_from_source(file_bytes: bytes, filename: str, mime_type: str) -> str:
    lower_name = (filename or "").lower()
    lower_mime = (mime_type or "").lower()

    if lower_name.endswith(".docx") or "wordprocessingml" in lower_mime:
        return _extract_docx_text(file_bytes)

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
    attachments: Optional[List[ProtocolPhotoAttachment]] = None
    google_doc_id: Optional[str] = None
    google_doc_url: Optional[str] = None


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
        req.filename.lower().endswith((".docx", ".txt", ".md", ".csv"))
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

    now = datetime.now(timezone.utc)
    doc_record = {
        "document_type": req.document_type,
        "document_type_label": doc_type_label,
        "protocol_number": proto_num or None,
        "cover_photo_url": cover_url or None,
        "attachments": [],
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

    updates: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc)}
    if req.title is not None and req.title.strip():
        updates["title"] = req.title.strip()
    if req.content is not None:
        updates["content"] = req.content
    if req.attachments is not None:
        updates["attachments"] = [a.model_dump() for a in req.attachments]
    if req.google_doc_id is not None:
        updates["google_doc_id"] = req.google_doc_id.strip() or None
    if req.google_doc_url is not None:
        updates["google_doc_url"] = req.google_doc_url.strip() or None

    doc_ref.update(updates)
    merged = {**(snap.to_dict() or {}), **updates}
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

    prompt = f"""Jesteś doświadczonym inspektorem budowlanym przygotowującym dokumentację fotograficzną (załączniki zdjęciowe) do protokołu przeglądu budowlanego.

Na podstawie poniższego protokołu oraz notatki i transkrypcji z oględzin wytypuj od 4 do {req.max_topics} NAJWAŻNIEJSZYCH tematów / elementów budynku / usterek, które MUSZĄ lub POWINNY zostać przedstawione w formie zdjęcia w protokole.

ZASADY:
1. Skup się wyłącznie na konkretnych elementach i usterkach wspomnianych w protokole lub podczas oględzin (np. kominy, obróbki blacharskie, pokrycie dachowe, rynny, pęknięcia elewacji, balkony, instalacje, cokoły, widoki ogólne).
2. Dla każdego tematu przygotuj profesjonalny, gotowy podpis zdjęcia do protokołu (`auto_caption`), napisany rzeczowym językiem inżynierskim po polsku (1 krótkie zdanie).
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
