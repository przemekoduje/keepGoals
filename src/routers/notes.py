import os
import re
import json
import uuid
import base64
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status, UploadFile, File, Form, BackgroundTasks
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask
from src.services.export_service import (
    build_note_zip_tempfile,
    collect_note_allowed_urls,
    fetch_media_bytes,
    sanitize_filename,
)
from src.auth import verify_token
from src.config import settings
from src.database import get_db
from src.schemas import NoteCreate, NoteUpdate, NoteResponse, NoteReorderRequest, AIChatRequest, SendEmailRequest, LiveInspectRequest, LiveInspectResponse
from src.crud import create_note, get_notes, get_note, update_note, delete_note, reorder_notes, get_trash_notes, restore_note, hard_delete_note, get_user_settings, get_notes_ref
from src.services.ai_service import (
    analyze_audio_note,
    analyze_video_note,
    chat_with_ai_about_note,
    generate_handoff_summary,
    analyze_live_inspection,
    analyze_voice_supplement,
    compute_content_hash,
    verify_original_preserved,
    strip_decorative_emojis,
    refine_sketch_to_editable_scene,
)
from src.services.ai_guard import (
    enforce_ai_quota,
    enforce_media_limits,
    enforce_upload_allowed,
    enforce_export_rate_limit,
)
from src.services.storage_service import (
    save_media_file_local,
    upload_media_to_cloud_sync,
    upload_photo_to_cloud_sync,
    format_captured_photos_markdown,
    generate_signed_upload_url,
    create_resumable_upload_session_url,
    finalize_cloud_upload,
    sync_media_to_cloud_bg,
    process_media_and_cloud_sync_bg,
)
from src.services.email_service import send_transcription_email
from pydantic import BaseModel, Field
from typing import Optional

router = APIRouter(prefix="/api/v1/notes", tags=["notes"])

@router.post("", response_model=NoteResponse, status_code=status.HTTP_201_CREATED)
def create_new_note(
    note_in: NoteCreate,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    return create_note(db, uid, note_in)

@router.post("/audio", response_model=NoteResponse, status_code=status.HTTP_201_CREATED)
async def upload_audio_note(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    is_real_estate: bool = Form(False),
    quick_voice: bool = Form(False),
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    file_bytes = await file.read()
    enforce_media_limits(db, user, file_bytes, "audio")
    
    file_id = str(uuid.uuid4())
    ext = file.filename.split('.')[-1] if file.filename and '.' in file.filename else 'webm'
    filename = f"{file_id}.{ext}"
    media_type = file.content_type or "audio/webm"
    
    filepath, local_media_url = save_media_file_local(file_bytes, filename)
    try:
        enforce_media_limits(db, user, file_bytes, "audio", filepath=filepath)
    except HTTPException:
        try:
            os.unlink(filepath)
        except Exception:
            pass
        raise
    enforce_ai_quota(db, user, category="llm", feature="audio_note")
    cloud_url, clean_mime = upload_media_to_cloud_sync(filepath, filename, media_type)
    clean_mime = clean_mime or "audio/webm"
    initial_media_url = (
        cloud_url
        or (
            f"data:{clean_mime};base64,{base64.b64encode(file_bytes).decode('utf-8')}"
            if len(file_bytes) <= 720 * 1024
            else local_media_url
        )
    )
    
    note_in = NoteCreate(
        title="Notatka głosowa" if quick_voice else "Nagranie Głosowe",
        content="Przetwarzanie nagrania przez AI..." if quick_voice else "Przetwarzanie transkrypcji AI w tle...",
        note_type="quick_voice" if quick_voice else "daily_morning",
        media_url=initial_media_url,
        media_type=clean_mime,
        processing_status="pending",
        is_real_estate=is_real_estate,
    )
    created_note = create_note(db, uid, note_in)
    
    user_settings = get_user_settings(db, uid)
    user_tz = user_settings.get("timezone", "Europe/Warsaw")
    
    background_tasks.add_task(
        process_media_and_cloud_sync_bg,
        created_note["id"],
        uid,
        filepath,
        filename,
        file_bytes,
        media_type,
        False,
        db,
        user_tz,
        cloud_url,
        quick_voice,
    )
    return created_note

class SignedVideoUploadRequest(BaseModel):
    filename: str = "video.mp4"
    content_type: str = "video/mp4"

class VideoFromUrlRequest(BaseModel):
    blob_path: str
    filename: str = "video.mp4"
    content_type: str = "video/mp4"
    is_real_estate: bool = False

@router.post("/video/upload-url")
async def request_video_upload_url(
    req: SignedVideoUploadRequest,
    request: Request,
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    _, limits = enforce_upload_allowed(db, user)
    ext = req.filename.rsplit(".", 1)[-1].lower() if "." in req.filename else "mp4"
    if ext not in ("mp4", "mov", "webm", "m4v", "avi", "mkv"):
        ext = "mp4"
    filename = f"{uuid.uuid4()}.{ext}"
    clean_mime = (req.content_type or "video/mp4").split(";")[0].strip() or "video/mp4"
    origin = request.headers.get("origin")
    resumable_url = None
    try:
        signed_url, public_url, blob_path = generate_signed_upload_url(filename, clean_mime)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": f"Nie udało się wygenerować adresu uploadu wideo: {str(e)}"},
        )
    try:
        resumable_url, _, _ = create_resumable_upload_session_url(filename, clean_mime, origin=origin)
    except Exception as e:
        print(f"[Video Upload URL] Ostrzeżenie: nie udało się utworzyć sesji resumable (fallback na signed PUT): {e}")
    return {
        "upload_url": signed_url,
        "resumable_upload_url": resumable_url,
        "public_url": public_url,
        "blob_path": blob_path,
        "filename": filename,
        "content_type": clean_mime,
        "max_video_mb": limits["max_video_mb"],
        "max_video_sec": limits["max_video_sec"],
    }

@router.post("/video/from-url", response_model=NoteResponse, status_code=status.HTTP_201_CREATED)
async def create_video_note_from_cloud(
    req: VideoFromUrlRequest,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    uid = user["uid"]
    if not req.blob_path.startswith("uploads/"):
        raise HTTPException(status_code=400, detail={"message": "Nieprawidłowa ścieżka pliku w chmurze."})

    safe_name = os.path.basename(req.blob_path)
    clean_mime = (req.content_type or "video/mp4").split(";")[0].strip() or "video/mp4"
    try:
        public_url, filepath, file_bytes = finalize_cloud_upload(req.blob_path, safe_name)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": f"Nie udało się sfinalizować zapisu wideo w chmurze: {str(e)}"},
        )

    try:
        enforce_media_limits(db, user, file_bytes, "video", filepath=filepath)
    except HTTPException:
        try:
            if filepath and os.path.exists(filepath):
                os.unlink(filepath)
        except Exception:
            pass
        try:
            from src.services.storage_service import _get_bucket
            bucket = _get_bucket()
            if bucket:
                bucket.blob(req.blob_path).delete()
        except Exception:
            pass
        raise

    enforce_ai_quota(db, user, category="llm", feature="video_note_url")

    note_in = NoteCreate(
        title="Nagranie Wideo",
        content="Przetwarzanie transkrypcji AI w tle...",
        note_type="daily_morning",
        media_url=public_url,
        media_type=clean_mime,
        processing_status="pending",
        is_real_estate=req.is_real_estate,
    )
    created_note = create_note(db, uid, note_in)

    user_settings = get_user_settings(db, uid)
    user_tz = user_settings.get("timezone", "Europe/Warsaw")

    background_tasks.add_task(
        process_media_and_cloud_sync_bg,
        created_note["id"],
        uid,
        filepath,
        safe_name,
        file_bytes,
        clean_mime,
        True,
        db,
        user_tz,
        public_url,
    )
    return created_note

@router.post("/video", response_model=NoteResponse, status_code=status.HTTP_201_CREATED)
async def upload_video_note(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    is_real_estate: bool = Form(False),
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    file_bytes = await file.read()
    enforce_media_limits(db, user, file_bytes, "video")
    
    file_id = str(uuid.uuid4())
    ext = file.filename.split('.')[-1] if file.filename and '.' in file.filename else 'webm'
    filename = f"{file_id}.{ext}"
    media_type = file.content_type or "video/webm"
    
    filepath, local_media_url = save_media_file_local(file_bytes, filename)
    try:
        enforce_media_limits(db, user, file_bytes, "video", filepath=filepath)
    except HTTPException:
        try:
            os.unlink(filepath)
        except Exception:
            pass
        raise
    enforce_ai_quota(db, user, category="llm", feature="video_note")
    cloud_url, clean_mime = upload_media_to_cloud_sync(filepath, filename, media_type)
    clean_mime = clean_mime or "video/webm"
    initial_media_url = (
        cloud_url
        or (
            f"data:{clean_mime};base64,{base64.b64encode(file_bytes).decode('utf-8')}"
            if len(file_bytes) <= 720 * 1024
            else local_media_url
        )
    )
    
    note_in = NoteCreate(
        title="Nagranie Wideo",
        content="Przetwarzanie transkrypcji AI w tle...",
        note_type="daily_morning",
        media_url=initial_media_url,
        media_type=clean_mime,
        processing_status="pending",
        is_real_estate=is_real_estate,
    )
    created_note = create_note(db, uid, note_in)
    
    user_settings = get_user_settings(db, uid)
    user_tz = user_settings.get("timezone", "Europe/Warsaw")
    
    background_tasks.add_task(
        process_media_and_cloud_sync_bg,
        created_note["id"],
        uid,
        filepath,
        filename,
        file_bytes,
        media_type,
        True,
        db,
        user_tz,
        cloud_url,
    )
    return created_note

@router.post("/{note_id}/photos", response_model=NoteResponse)
async def upload_note_photos(
    note_id: str,
    files: List[UploadFile] = File(...),
    timestamps: Optional[str] = Form(None),
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Zapisuje zdjęcia wykonane podczas nagrywania wideo w Firebase Storage
    i dopina je zarówno do pola `captured_photos`, jak i treści Markdown notatki.
    """
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."},
        )

    parsed_timestamps: list = []
    if timestamps:
        try:
            raw_ts = json.loads(timestamps)
            if isinstance(raw_ts, list):
                parsed_timestamps = raw_ts
        except Exception:
            parsed_timestamps = []

    existing_photos = list(note.get("captured_photos") or [])
    if len(files) > 20:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": "Możesz przesłać maksymalnie 20 zdjęć w jednym żądaniu."},
        )
    new_entries = []

    for idx, upload in enumerate(files):
        file_bytes = await upload.read()
        if not file_bytes:
            continue
        enforce_media_limits(db, user, file_bytes, "photo")
        mime = (upload.content_type or "image/jpeg").split(";")[0].strip() or "image/jpeg"
        ext = "png" if "png" in mime else "webp" if "webp" in mime else "jpg"
        filename = f"{note_id}_{uuid.uuid4().hex[:8]}.{ext}"
        cloud_url, clean_mime = await run_in_threadpool(upload_photo_to_cloud_sync, file_bytes, filename, mime)
        if not cloud_url:
            # Fallback Data URL tylko dla małych zdjęć
            if len(file_bytes) <= 450 * 1024:
                cloud_url = f"data:{clean_mime};base64,{base64.b64encode(file_bytes).decode('utf-8')}"
            else:
                continue

        ts_sec = parsed_timestamps[idx] if idx < len(parsed_timestamps) else None
        photo_num = len(existing_photos) + len(new_entries) + 1
        if isinstance(ts_sec, (int, float)) and ts_sec >= 0:
            mins = int(ts_sec) // 60
            secs = int(ts_sec) % 60
            caption = f"Zdjęcie {photo_num} ({mins}:{secs:02d})"
        else:
            caption = f"Zdjęcie {photo_num}"

        new_entries.append({
            "url": cloud_url,
            "caption": caption,
            "timestamp_sec": int(ts_sec) if isinstance(ts_sec, (int, float)) else None,
        })

    if not new_entries:
        return note

    all_photos = existing_photos + new_entries
    doc_ref = get_notes_ref(db, uid).document(note_id)
    fresh_snap = doc_ref.get()
    fresh_data = fresh_snap.to_dict() if getattr(fresh_snap, "exists", False) else note
    current_content = (fresh_data.get("content") or "").rstrip()

    missing_in_content = [p for p in new_entries if p["url"] not in current_content]
    if missing_in_content:
        if "### Zdjęcia z nagrania" in current_content:
            extra_lines = "\n\n".join(f"![{p['caption']}]({p['url']})" for p in missing_in_content)
            updated_content = f"{current_content}\n\n{extra_lines}"
        else:
            photos_md = format_captured_photos_markdown(missing_in_content)
            updated_content = f"{current_content}\n\n{photos_md}" if current_content else photos_md
    else:
        updated_content = current_content

    doc_ref.update({
        "captured_photos": all_photos,
        "content": updated_content,
        "updated_at": datetime.now(timezone.utc),
    })

    return get_note(db, uid, note_id)

@router.post("/{note_id}/reanalyze", response_model=NoteResponse)
async def reanalyze_note_endpoint(
    note_id: str,
    background_tasks: BackgroundTasks,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    enforce_ai_quota(db, user, category="llm", feature="reanalyze_note")
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."}
        )
    
    media_url = note.get("media_url")
    is_video = (note.get("media_type") or "").startswith("video")
    
    file_bytes = b""
    filepath = ""
    filename = ""
    content_type = note.get("media_type") or ("video/webm" if is_video else "audio/webm")

    if media_url and media_url.startswith("/uploads/"):
        rel_path = media_url.lstrip("/")
        if os.path.exists(rel_path):
            filepath = rel_path
            filename = os.path.basename(rel_path)
            with open(rel_path, "rb") as f:
                file_bytes = f.read()
    elif media_url and media_url.startswith("data:"):
        try:
            header, b64_data = media_url.split(",", 1)
            if ":" in header and ";" in header:
                content_type = header.split(":", 1)[1].split(";", 1)[0].strip()
            file_bytes = base64.b64decode(b64_data)
            ext = content_type.split("/")[-1] if "/" in content_type else ("mp4" if is_video else "webm")
            filename = f"{note_id}_reanalyze.{ext}"
            filepath, _ = save_media_file_local(file_bytes, filename)
        except Exception as e:
            print(f"[Reanalyze] Błąd dekodowania data URL: {e}")
    elif media_url and media_url.startswith("http"):
        try:
            ext = "mp4" if is_video else "webm"
            filename = f"{note_id}_reanalyze.{ext}"
            os.makedirs("uploads", exist_ok=True)
            filepath = os.path.join("uploads", filename)
            urllib.request.urlretrieve(media_url, filepath)
            with open(filepath, "rb") as f:
                file_bytes = f.read()
        except Exception as e:
            print(f"[Reanalyze] Błąd pobierania pliku HTTP: {e}")

    # Oznacz status notatki jako pending
    updated_note = update_note(db, uid, note_id, NoteUpdate(processing_status="pending"))

    user_settings = get_user_settings(db, uid)
    user_tz = user_settings.get("timezone", "Europe/Warsaw")

    is_quick_voice = note.get("note_type") == "quick_voice"

    if file_bytes and filepath:
        background_tasks.add_task(
            process_media_and_cloud_sync_bg,
            note_id,
            uid,
            filepath,
            filename,
            file_bytes,
            content_type,
            is_video,
            db,
            user_tz,
            media_url if (media_url and media_url.startswith("http")) else None,
            is_quick_voice,
        )
    else:
        # Ponowna analiza na bazie zapisanej transkrypcji / treści notatki + dołączonych załączników
        raw_transcript = note.get("raw_transcript") or note.get("content") or ""
        def reanalyze_text_bg():
            from src.services.ai_service import (
                _call_gemini_chat,
                _build_calendar_reference_context,
                _normalize_extracted_events,
                audio_system_prompt,
                QUICK_VOICE_SYSTEM_PROMPT,
                strip_decorative_emojis,
            )
            from src.routers.sources import build_sources_text_context
            from src.crud import get_user_teams
            import json
            try:
                team_members = []
                try:
                    teams = get_user_teams(db, uid)
                    members_set = set()
                    for t in teams:
                        owner = t.get("owner_id")
                        if owner: members_set.add(owner)
                        for m in t.get("member_ids", []): members_set.add(m)
                    team_members = list(members_set)
                except Exception as e:
                    print(f"[Reanalyze] Błąd pobierania członków zespołu: {e}")

                sources_ctx = ""
                try:
                    sources_ctx = build_sources_text_context(db, uid, note_id) or ""
                except Exception as e:
                    print(f"[Reanalyze] Błąd pobierania załączników: {e}")

                if not raw_transcript.strip() and not sources_ctx.strip():
                    doc_ref = db.collection("users").document(uid).collection("notes").document(note_id)
                    doc_ref.update({"processing_status": "completed"})
                    return

                context = _build_calendar_reference_context(user_tz)
                if team_members:
                    context += f"Oto lista aktualnych członków zespołu użytkownika (adresy email lub identyfikatory): {', '.join(team_members)}.\n"
                    context += "Jeśli w nagraniu padają imiona (np. Ola, Marek) współpracowników, postaraj się dopasować je do tej listy i w 'suggested_assignees' zwróć ich dokładny adres z powyższej listy zamiast samego imienia. Jeśli kogoś nie ma na liście, zwróć jego imię.\n"

                user_parts = []
                if raw_transcript.strip():
                    user_parts.append(f"[TREŚĆ / TRANSKRYPCJA NOTATKI]:\n{raw_transcript.strip()}")
                if sources_ctx.strip():
                    user_parts.append(
                        "[ZAŁĄCZONE DOKUMENTY / PLIKI ŹRÓDŁOWE — uwzględnij ich zawartość, fakty, liczby, terminy i zadania]:\n"
                        f"{sources_ctx.strip()[:18000]}"
                    )
                combined_user_text = "\n\n".join(user_parts)
                base_prompt = QUICK_VOICE_SYSTEM_PROMPT if is_quick_voice else audio_system_prompt

                res_text = _call_gemini_chat(
                    messages=[
                        {"role": "system", "content": base_prompt + context},
                        {"role": "user", "content": f"Przeanalizuj ponownie poniższą notatkę wraz z ewentualnymi załącznikami:\n\n{combined_user_text}"}
                    ],
                    temperature=0.3,
                    max_tokens=2048
                ).strip()
                start_idx = res_text.find("{")
                end_idx = res_text.rfind("}")
                if start_idx != -1 and end_idx != -1:
                    parsed = json.loads(res_text[start_idx:end_idx+1])
                else:
                    parsed = {"title": note.get("title") or "Re-analiza AI", "content": res_text}

                doc_ref = db.collection("users").document(uid).collection("notes").document(note_id)
                upd = {
                    "title": strip_decorative_emojis(str(parsed.get("title") or note.get("title") or "Notatka po re-analizie")).strip(),
                    "content": strip_decorative_emojis(str(parsed.get("content") or res_text)),
                    "processing_status": "completed"
                }
                if isinstance(parsed.get("events"), list):
                    upd["events"] = _normalize_extracted_events(
                        parsed["events"],
                        user_timezone=user_tz,
                        reference_text=combined_user_text,
                    )
                if isinstance(parsed.get("suggested_assignees"), list) and parsed["suggested_assignees"]:
                    upd["suggested_assignees"] = parsed["suggested_assignees"]
                doc_ref.update(upd)
            except Exception as ex:
                print(f"[Reanalyze Error] {ex}")
                doc_ref = db.collection("users").document(uid).collection("notes").document(note_id)
                doc_ref.update({
                    "processing_status": "error_ai",
                    "content": f"Nie udało się wykonać ponownej analizy AI: {ex}"
                })
        background_tasks.add_task(reanalyze_text_bg)

    return updated_note or note


@router.get("", response_model=List[NoteResponse])
def read_notes(
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    email = user.get("email")
    return get_notes(db, uid, email=email)

@router.get("/trash", response_model=List[NoteResponse])
def read_trash_notes(
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    return get_trash_notes(db, uid)


def _to_iso_str(val) -> str:
    if not val:
        return ""
    return val.isoformat() if hasattr(val, "isoformat") else str(val)


@router.get("/delegations/received")
def read_received_delegations(
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Zwraca delegacje (Handoff) wysłane do aktualnie zalogowanego użytkownika (dopasowanie po adresie e-mail),
    wzbogacone o metadane oryginalnej notatki (typ, media, kolor, transkrypcja, subnotatki, terminy),
    aby jej wygląd na Dashboardzie i w pełnym widoku był w 100% spójny z widokiem twórcy.
    """
    raw_email = (user.get("email") or "").strip()
    if not raw_email:
        return []
    email_lower = raw_email.lower()

    results_by_token: dict[str, dict] = {}
    owner_lookup_by_token: dict[str, tuple[str, str]] = {}

    # 1. Szybkie zapytanie po `public_delegations` (single-field index, działa zawsze bez indeksów złożonych)
    for field_name, field_val in [
        ("delegated_to_email_lower", email_lower),
        ("delegated_to_email", raw_email),
    ]:
        try:
            snaps = db.collection("public_delegations").where(field_name, "==", field_val).stream()
            for snap in snaps:
                data = snap.to_dict() or {}
                token = data.get("share_token") or snap.id
                if token in results_by_token:
                    continue
                owner_uid = data.get("uid") or ""
                note_id = data.get("note_id") or ""
                if owner_uid and note_id:
                    owner_lookup_by_token[token] = (owner_uid, note_id)
                results_by_token[token] = {
                    "id": data.get("delegation_id") or token,
                    "note_id": note_id,
                    "title": data.get("title") or "Przekazane zadanie",
                    "delegated_to_name": data.get("delegated_to_name") or "",
                    "delegated_to_email": data.get("delegated_to_email") or raw_email,
                    "delegation_status": data.get("delegation_status") or "sent",
                    "share_token": token,
                    "ai_summary_for_delegate": data.get("ai_summary_for_delegate") or "",
                    "events": data.get("events") or [],
                    "sender_name": data.get("sender_name") or "",
                    "sender_email": data.get("sender_email") or "",
                    "created_at": _to_iso_str(data.get("created_at")),
                    "completed_at": _to_iso_str(data.get("completed_at")) or None,
                    "note_type": "generic",
                }
        except Exception as err:
            print(f"[ReceivedDelegations] public_delegations query ({field_name}) failed: {err}")

    # 2. Opcjonalny fallback dla starszych delegacji (sprzed wdrożenia `public_delegations`)
    try:
        legacy_snaps = db.collection_group("delegations").where("delegated_to_email", "==", raw_email).stream()
        for snap in legacy_snaps:
            data = snap.to_dict() or {}
            token = data.get("share_token")
            if not token or token in results_by_token:
                continue
            note_ref = snap.reference.parent.parent
            owner_ref = note_ref.parent.parent if note_ref and note_ref.parent else None
            if owner_ref and note_ref:
                owner_lookup_by_token[token] = (owner_ref.id, note_ref.id)
            results_by_token[token] = {
                "id": snap.id,
                "note_id": note_ref.id if note_ref else "",
                "title": "Przekazane zadanie",
                "delegated_to_name": data.get("delegated_to_name") or "",
                "delegated_to_email": data.get("delegated_to_email") or raw_email,
                "delegation_status": data.get("delegation_status") or "sent",
                "share_token": token,
                "ai_summary_for_delegate": data.get("ai_summary_for_delegate") or "",
                "events": [],
                "sender_name": data.get("sender_name") or "",
                "sender_email": data.get("sender_email") or "",
                "created_at": _to_iso_str(data.get("created_at")),
                "completed_at": _to_iso_str(data.get("completed_at")) or None,
                "note_type": "generic",
            }
    except Exception:
        pass

    # 3. Równoległe wzbogacenie o pełne metadane oryginalnej notatki właściciela
    unique_pairs = list(set(owner_lookup_by_token.values()))
    owner_notes_cache: dict[tuple[str, str], Optional[dict]] = {}
    if unique_pairs:
        def _fetch_owner_note(pair: tuple[str, str]):
            o_uid, n_id = pair
            try:
                snap = get_notes_ref(db, o_uid).document(n_id).get()
                if snap.exists:
                    return pair, (snap.to_dict() or {})
            except Exception as e:
                print(f"[ReceivedDelegations] owner note fetch failed ({o_uid}/{n_id}): {e}")
            return pair, None

        with ThreadPoolExecutor(max_workers=min(8, len(unique_pairs))) as pool:
            for pair, nd in pool.map(_fetch_owner_note, unique_pairs):
                owner_notes_cache[pair] = nd

    items: list[dict] = []
    for token, item in results_by_token.items():
        pair = owner_lookup_by_token.get(token)
        nd = owner_notes_cache.get(pair) if pair else None
        if nd is not None:
            if nd.get("is_deleted", False):
                continue
            item["title"] = nd.get("title") or item["title"]
            item["note_type"] = nd.get("note_type") or "generic"
            item["media_url"] = nd.get("media_url")
            item["media_type"] = nd.get("media_type")
            item["raw_transcript"] = nd.get("raw_transcript")
            item["inspection_type"] = nd.get("inspection_type")
            item["is_real_estate"] = bool(nd.get("is_real_estate"))
            item["color"] = nd.get("color")
            item["subnotes"] = nd.get("subnotes") or []
            item["note_content"] = nd.get("content") or ""
            item["note_created_at"] = _to_iso_str(nd.get("created_at")) or item["created_at"]
            item["updated_at"] = _to_iso_str(nd.get("updated_at")) or item["created_at"]
            if nd.get("events") is not None:
                item["events"] = nd.get("events") or []
        items.append(item)

    # Aktywne (sent/viewed) na górze, najnowsze pierwsze
    active_items = sorted(
        [i for i in items if i.get("delegation_status") != "done"],
        key=lambda x: x.get("created_at") or "",
        reverse=True,
    )
    done_items = sorted(
        [i for i in items if i.get("delegation_status") == "done"],
        key=lambda x: x.get("created_at") or "",
        reverse=True,
    )
    return active_items + done_items

@router.get("/{note_id}", response_model=NoteResponse)
def read_single_note(
    note_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        trace_id = str(uuid.uuid4())
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error_code": "NOTE_NOT_FOUND",
                "message": f"Notatka o ID {note_id} nie została znaleziona.",
                "trace_id": trace_id
            }
        )
    return note

@router.put("/reorder", response_model=dict)
def reorder_notes_endpoint(
    reorder_request: NoteReorderRequest,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    success = reorder_notes(db, uid, reorder_request)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": "Nie udało się zaktualizować kolejności notatek."}
        )
    return {"message": "Kolejność została zaktualizowana."}

@router.put("/{note_id}", response_model=NoteResponse)
def update_single_note(
    note_id: str,
    note_in: NoteUpdate,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    updated_note = update_note(db, uid, note_id, note_in)
    if not updated_note:
        trace_id = str(uuid.uuid4())
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error_code": "NOTE_NOT_FOUND",
                "message": f"Notatka o ID {note_id} nie została znaleziona.",
                "trace_id": trace_id
            }
        )
    return updated_note

@router.delete("/{note_id}")
def delete_single_note(
    note_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    success = delete_note(db, uid, note_id)
    if not success:
        trace_id = str(uuid.uuid4())
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error_code": "NOTE_NOT_FOUND",
                "message": f"Notatka o ID {note_id} nie została znaleziona.",
                "trace_id": trace_id
            }
        )
    return {"message": "Notatka została pomyślnie usunięta."}

@router.put("/{note_id}/restore")
def restore_deleted_note(
    note_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    success = restore_note(db, uid, note_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."}
        )
    return {"message": "Notatka została przywrócona."}

@router.delete("/{note_id}/hard")
def permanently_delete_note(
    note_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    success = hard_delete_note(db, uid, note_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."}
        )
    return {"message": "Notatka została trwale usunięta."}

@router.post("/{note_id}/ai-chat")
def ai_chat_note(
    note_id: str,
    chat_request: AIChatRequest,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    if not chat_request.messages:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": "Wiadomość do asystenta AI nie może być pusta."},
        )
    last_msg = chat_request.messages[-1]
    last_text = getattr(last_msg, "content", "") or ""
    if len(last_text) > 4000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": "Wiadomość do AI jest zbyt długa (maks. 4000 znaków)."},
        )
    trimmed_history = chat_request.messages[-30:]
    enforce_ai_quota(db, user, category="llm", feature="note_ai_chat")
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."}
        )
    
    from src.routers.sources import build_sources_text_context
    sources_ctx = build_sources_text_context(db, uid, note_id)

    combined_note_content = note.get("content") or ""
    structured_subnotes = note.get("subnotes") or []
    if structured_subnotes:
        sub_parts = []
        for s in structured_subnotes:
            if not isinstance(s, dict):
                continue
            st = (s.get("title") or "Subnotatka").strip()
            sc = (s.get("content") or "").strip()
            if sc:
                sub_parts.append(f"### {st}\n{sc}")
        if sub_parts:
            combined_note_content = f"{combined_note_content.rstrip()}\n\n[SUBNOTATKI]:\n" + "\n\n".join(sub_parts)

    ai_response = chat_with_ai_about_note(
        note_content=combined_note_content,
        chat_history=trimmed_history,
        media_url=note.get("media_url"),
        media_type=note.get("media_type"),
        events=note.get("events"),
        raw_transcript=note.get("raw_transcript"),
        sources_context=sources_ctx,
    )
    return {"response": ai_response}

@router.post("/{note_id}/send-email")
def send_note_email_endpoint(
    note_id: str,
    email_req: SendEmailRequest,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."}
        )
    
    sent_via_smtp = send_transcription_email(
        recipient_email=email_req.email,
        note_title=note.get("title") or "Notatka z nagrania",
        note_content=note.get("content") or "",
        raw_transcript=note.get("raw_transcript")
    )
    
    if not sent_via_smtp:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "error_code": "NO_SMTP_CONFIG",
                "message": "Brak skonfigurowanego serwera SMTP w .env (wymagane pola SMTP_USER i SMTP_PASSWORD). Użyj przycisku 'Program pocztowy', aby wysłać wiadomość ze swojego programu pocztowego."
            }
        )

    return {
        "success": True,
        "sent_via_smtp": True,
        "message": f"Transkrypcja została pomyślnie wysłana na adres {email_req.email}!"
    }


@router.post("/{note_id}/accept_invite")
def accept_invite(
    note_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    email = user.get("email")
    
    docs_uid = list(db.collection_group("notes").where("pending_user_ids", "array_contains", uid).stream())
    docs_email = []
    if email:
        docs_email = list(db.collection_group("notes").where("pending_user_ids", "array_contains", email).stream())
        
    note_doc = None
    for doc in docs_uid + docs_email:
        if doc.id == note_id:
            note_doc = doc
            break
            
    if not note_doc:
        raise HTTPException(status_code=404, detail="Zaproszenie nie zostało znaleziona lub zostało już zaakceptowane.")
        
    data = note_doc.to_dict()
    pending = set(data.get("pending_user_ids") or [])
    assigned = set(data.get("assigned_user_ids") or [])
    
    changed = False
    if uid in pending:
        pending.remove(uid)
        changed = True
    if email and email in pending:
        pending.remove(email)
        changed = True
        
    if changed:
        assigned.add(uid)
        note_doc.reference.update({
            "pending_user_ids": list(pending),
            "assigned_user_ids": list(assigned)
        })
        
    return {"status": "success", "message": "Zaproszenie zaakceptowane"}

@router.post("/{note_id}/reject_invite")
def reject_invite(
    note_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    email = user.get("email")
    
    docs_uid = list(db.collection_group("notes").where("pending_user_ids", "array_contains", uid).stream())
    docs_email = []
    if email:
        docs_email = list(db.collection_group("notes").where("pending_user_ids", "array_contains", email).stream())
        
    note_doc = None
    for doc in docs_uid + docs_email:
        if doc.id == note_id:
            note_doc = doc
            break
            
    if not note_doc:
        raise HTTPException(status_code=404, detail="Zaproszenie nie zostało znaleziona lub zostało już odrzucone.")
        
    data = note_doc.to_dict()
    pending = set(data.get("pending_user_ids") or [])
    
    changed = False
    if uid in pending:
        pending.remove(uid)
        changed = True
    if email and email in pending:
        pending.remove(email)
        changed = True
        
    if changed:
        note_doc.reference.update({
            "pending_user_ids": list(pending)
        })
        
    return {"status": "success", "message": "Zaproszenie odrzucone"}

class NoteHandoffRequest(BaseModel):
    delegate_name: str = Field(..., description="Imię/Nazwa odbiorcy")
    delegate_email: Optional[str] = Field(default=None, description="Opcjonalny e-mail odbiorcy")
    custom_message: Optional[str] = Field(default=None, description="Opcjonalna uwaga od nadawcy dla odbiorcy")

@router.post("/{id}/handoff")
def handoff_note(
    id: str,
    handoff_in: NoteHandoffRequest,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    uid = user["uid"]
    note = get_note(db, uid, id)
    if not note:
        raise HTTPException(status_code=404, detail="Notatka nie istnieje")
        
    enforce_ai_quota(db, user, category="llm", feature="handoff_summary")
    share_token = str(uuid.uuid4())
    # Dołącz również treść subnotatek głosowych, aby AI widziało pełny kontekst delegacji
    full_content = note.get("content") or ""
    subnotes_text = "\n\n".join(
        f"### {s.get('title') or 'Ciąg dalszy'}\n{s.get('content') or ''}"
        for s in (note.get("subnotes") or [])
        if isinstance(s, dict) and (s.get("content") or "").strip()
    )
    if subnotes_text:
        full_content = f"{full_content}\n\n{subnotes_text}".strip()

    ai_summary = generate_handoff_summary(
        full_content,
        handoff_in.delegate_name,
        custom_message=handoff_in.custom_message or "",
        note_title=note.get("title") or "",
        events=note.get("events") or [],
    )
    
    note_ref = get_notes_ref(db, uid).document(id)
    delegation_ref = note_ref.collection("delegations").document()
    now_utc = datetime.now(timezone.utc)
    
    clean_email = (handoff_in.delegate_email or "").strip() or None
    sender_email = (user.get("email") or "").strip() or None
    sender_name = (user.get("name") or (sender_email.split("@")[0] if sender_email else "") or "Użytkownik KeepGoals").strip()

    delegation_data = {
        "delegated_to_name": handoff_in.delegate_name.strip(),
        "delegated_to_email": clean_email,
        "delegated_to_email_lower": clean_email.lower() if clean_email else None,
        "sender_uid": uid,
        "sender_email": sender_email,
        "sender_name": sender_name,
        "delegation_status": "sent",
        "share_token": share_token,
        "ai_summary_for_delegate": ai_summary,
        "custom_message": (handoff_in.custom_message or "").strip() or None,
        "created_at": now_utc,
    }
    delegation_ref.set(delegation_data)

    # Zapisz także bezpośredni indeks O(1) w top-level `public_delegations/{share_token}`,
    # dzięki czemu Magic Link działa natychmiast bez wymagania indeksu Firestore collection_group
    # oraz zalogowany odbiorca widzi delegację od razu na swoim koncie KeepGoals!
    try:
        db.collection("public_delegations").document(share_token).set({
            "uid": uid,
            "note_id": id,
            "delegation_id": delegation_ref.id,
            "title": note.get("title") or "Przekazane zadanie",
            "delegated_to_name": delegation_data["delegated_to_name"],
            "delegated_to_email": clean_email,
            "delegated_to_email_lower": clean_email.lower() if clean_email else None,
            "sender_email": sender_email,
            "sender_name": sender_name,
            "delegation_status": "sent",
            "share_token": share_token,
            "ai_summary_for_delegate": ai_summary,
            "events": note.get("events") or [],
            "created_at": now_utc,
        })
    except Exception as pub_err:
        print(f"[Handoff] Nie udało się zapisać public_delegations/{share_token}: {pub_err}")
    
    email_sent = False
    email_error = None
    if delegation_data["delegated_to_email"]:
        try:
            from src.services.email_service import send_delegation_email
            email_sent = bool(send_delegation_email(
                recipient_email=delegation_data["delegated_to_email"],
                delegate_name=delegation_data["delegated_to_name"],
                note_title=note.get("title", ""),
                ai_summary=ai_summary,
                share_token=share_token,
            ))
        except Exception as e:
            email_error = str(e)
            print(f"Failed to send delegation email: {e}")

    updated_note = get_note(db, uid, id) or {}
    created_delegation = {
        "id": delegation_ref.id,
        "note_id": id,
        **delegation_data,
        "created_at": now_utc.isoformat(),
    }
    # Zwróć pełną notatkę ORAZ bezpośrednie pola nowo utworzonej delegacji (kompatybilne z HandoffModal)
    return {
        **updated_note,
        "share_token": share_token,
        "ai_summary_for_delegate": ai_summary,
        "delegated_to_name": delegation_data["delegated_to_name"],
        "delegated_to_email": delegation_data["delegated_to_email"],
        "delegation_status": "sent",
        "delegation": created_delegation,
        "email_sent": email_sent,
        "email_error": email_error,
    }


@router.delete("/{id}/delegations/{delegation_id}")
def delete_note_delegation(
    id: str,
    delegation_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    uid = user["uid"]
    note_ref = get_notes_ref(db, uid).document(id)
    del_ref = note_ref.collection("delegations").document(delegation_id)
    snap = del_ref.get()
    if snap.exists:
        share_token = (snap.to_dict() or {}).get("share_token")
        del_ref.delete()
        if share_token:
            try:
                db.collection("public_delegations").document(share_token).delete()
            except Exception:
                pass
    return {"note": get_note(db, uid, id)}


public_router = APIRouter(prefix="/api/v1/public/notes", tags=["public_notes"])

@public_router.get("/{share_token}")
def get_public_note(share_token: str, db = Depends(get_db)):
    # 1. Szybki odczyt O(1) z top-level `public_delegations/{share_token}`
    pub_ref = db.collection("public_delegations").document(share_token)
    pub_snap = pub_ref.get()
    if pub_snap.exists:
        data = pub_snap.to_dict() or {}
        if data.get("delegation_status") == "sent":
            now_utc = datetime.now(timezone.utc)
            pub_ref.update({"delegation_status": "viewed"})
            data["delegation_status"] = "viewed"
            uid = data.get("uid")
            note_id = data.get("note_id")
            del_id = data.get("delegation_id")
            if uid and note_id and del_id:
                try:
                    owner_note_ref = get_notes_ref(db, uid).document(note_id)
                    owner_note_ref.collection("delegations").document(del_id).update(
                        {"delegation_status": "viewed"}
                    )
                    owner_note_ref.update({"updated_at": now_utc})
                except Exception:
                    pass
        return {
            "id": data.get("delegation_id") or share_token,
            "note_id": data.get("note_id") or "",
            "title": data.get("title") or "Przekazane zadanie",
            "delegated_to_name": data.get("delegated_to_name"),
            "delegated_to_email": data.get("delegated_to_email"),
            "delegation_status": data.get("delegation_status") or "viewed",
            "ai_summary_for_delegate": data.get("ai_summary_for_delegate"),
            "events": data.get("events") or [],
            "created_at": data.get("created_at"),
        }

    # 2. Fallback dla starszych delegacji sprzed indeksu `public_delegations`
    try:
        delegations_group = db.collection_group("delegations").where("share_token", "==", share_token).stream()
        docs = list(delegations_group)
    except Exception:
        docs = []
    if not docs:
        raise HTTPException(status_code=404, detail="Delegacja nie istnieje")
        
    doc = docs[0]
    data = doc.to_dict()
    
    if data.get("delegation_status") == "sent":
        doc.reference.update({"delegation_status": "viewed"})
        data["delegation_status"] = "viewed"
        
    note_ref = doc.reference.parent.parent
    note_title = ""
    if note_ref:
        note_doc = note_ref.get()
        if note_doc.exists:
            note_title = note_doc.to_dict().get("title") or ""
        
    return {
        "id": doc.id,
        "note_id": note_ref.id if note_ref else "",
        "title": note_title,
        "delegated_to_name": data.get("delegated_to_name"),
        "delegated_to_email": data.get("delegated_to_email"),
        "delegation_status": data.get("delegation_status"),
        "ai_summary_for_delegate": data.get("ai_summary_for_delegate"),
        "created_at": data.get("created_at")
    }

@router.post("/live-inspect", response_model=LiveInspectResponse)
def live_inspect_endpoint(
    req: LiveInspectRequest,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    enforce_ai_quota(db, user, category="llm", feature="live_inspect")
    res = analyze_live_inspection(
        frame_base64=req.frame_base64,
        user_text=req.user_text,
        history=req.history,
        inspection_type=req.inspection_type
    )
    return res

@router.post("/{note_id}/send-to-agentos", response_model=NoteResponse)
def send_note_to_agentos(
    note_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db)
):
    """
    Przekazuje zatwierdzoną notatkę z kategorii Pośrednictwo Nieruchomości
    (treść, pełna transkrypcja, wideo/audio oraz wszystkie zdjęcia) do AgentOS,
    gdzie tworzona jest nowa kartoteka nieruchomości do dalszej edycji.
    """
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."}
        )

    if not settings.INTEGRATION_API_KEY:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": "Brak INTEGRATION_API_KEY w konfiguracji serwera KeepGoals."}
        )

    raw_content = note.get("content") or ""
    images = []

    def _extract_image(match):
        alt_text = (match.group(1) or f"zdjecie_{len(images) + 1}").strip()
        src = (match.group(2) or "").strip()
        if src.startswith("data:image/"):
            images.append({"name": alt_text, "data_url": src})
            return ""
        if src.startswith("http://") or src.startswith("https://"):
            images.append({"name": alt_text, "url": src})
            return ""
        if src.startswith("/uploads/"):
            rel_path = src.lstrip("/")
            if os.path.exists(rel_path):
                with open(rel_path, "rb") as f:
                    b64 = base64.b64encode(f.read()).decode("utf-8")
                ext = rel_path.rsplit(".", 1)[-1].lower() if "." in rel_path else "jpeg"
                mime = "image/jpeg" if ext in ("jpg", "jpeg") else f"image/{ext}"
                images.append({"name": alt_text, "data_url": f"data:{mime};base64,{b64}"})
            return ""
        return match.group(0)

    clean_content = re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", _extract_image, raw_content).strip()

    # Dołącz również zdjęcia wykonane podczas nagrywania wideo (captured_photos), jeśli nie było ich jeszcze w treści
    seen_urls = {img.get("url") for img in images if img.get("url")}
    for idx, photo in enumerate(note.get("captured_photos") or [], start=1):
        p_url = (photo.get("url") or "").strip()
        if not p_url or p_url in seen_urls:
            continue
        p_name = (photo.get("caption") or f"zdjecie_wideo_{idx}").strip()
        if p_url.startswith("data:image/"):
            images.append({"name": p_name, "data_url": p_url})
        elif p_url.startswith("http://") or p_url.startswith("https://"):
            images.append({"name": p_name, "url": p_url})
        seen_urls.add(p_url)

    # Jeśli notatka ma wygenerowany protokół (szczególnie odbiór / przegląd techniczny mieszkania),
    # dołącz jego opis, walory położenia, gotowy szkic oferty oraz załączone zdjęcia do transferu AgentOS!
    try:
        gen_docs_ref = get_notes_ref(db, uid).document(note_id).collection("generated_documents")
        gen_docs = []
        for snap in gen_docs_ref.stream():
            d = snap.to_dict() or {}
            gen_docs.append(d)
        if gen_docs:
            # Preferuj najnowszy protokół odbioru mieszkania, w przeciwnym razie najnowszy dowolny protokół
            def _doc_sort_key(doc_item):
                is_apt = 1 if doc_item.get("document_type") == "apartment_handover_inspection" else 0
                dt = doc_item.get("updated_at") or doc_item.get("created_at")
                dt_str = dt.isoformat() if hasattr(dt, "isoformat") else str(dt or "")
                return (is_apt, dt_str)

            gen_docs.sort(key=_doc_sort_key, reverse=True)
            best_doc = gen_docs[0]

            # 1) Dołącz zdjęcie tytułowe, wyrenderowany rzut mieszkania i załączniki fotograficzne z protokołu (bez duplikatów)
            doc_cover = (best_doc.get("cover_photo_url") or "").strip()
            if doc_cover and doc_cover not in seen_urls and (doc_cover.startswith("http://") or doc_cover.startswith("https://")):
                images.insert(0, {"name": best_doc.get("title") or "Zdjecie_glowne_mieszkania", "url": doc_cover})
                seen_urls.add(doc_cover)

            fp_obj = best_doc.get("floor_plan")
            if isinstance(fp_obj, dict):
                fp_visual_url = (fp_obj.get("rendered_image_url") or "").strip()
                if fp_visual_url and fp_visual_url not in seen_urls and (fp_visual_url.startswith("http://") or fp_visual_url.startswith("https://")):
                    images.append({"name": "Rzut_mieszkania_AI", "url": fp_visual_url})
                    seen_urls.add(fp_visual_url)

            for idx_att, att in enumerate(best_doc.get("attachments") or [], start=1):
                if not isinstance(att, dict):
                    continue
                att_url = (att.get("url") or "").strip()
                if not att_url or att_url in seen_urls:
                    continue
                if att_url.startswith("http://") or att_url.startswith("https://"):
                    images.append({
                        "name": (att.get("caption") or f"zdjecie_protokolu_{idx_att}").strip(),
                        "url": att_url,
                    })
                    seen_urls.add(att_url)

            # 2) Dołącz oczyszczoną treść protokołu odbioru mieszkania (opis + stan techniczny + walory położenia + szkic oferty)
            if best_doc.get("document_type") == "apartment_handover_inspection":
                proto_md = (best_doc.get("content") or "").strip()
                if proto_md:
                    # Usuń znaczniki obrazków Markdown z treści (obrazy lecą osobno w payload["images"])
                    proto_clean = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", proto_md).strip()
                    if proto_clean:
                        clean_content = (
                            f"{clean_content}\n\n"
                            f"=== PROTOKÓŁ ODBIORU MIESZKANIA, WALORY POŁOŻENIA I SZKIC OFERTY ===\n"
                            f"{proto_clean[:25000]}"
                        ).strip()
    except Exception as e:
        print(f"[AgentOS Export] Ostrzeżenie przy dołączaniu danych z wygenerowanego protokołu: {e}")

    # Rozwiązanie głównego medium (wideo lub audio)
    media_url = note.get("media_url") or None
    media_type = note.get("media_type") or None
    media_data_url = None

    if media_url:
        if media_url.startswith("data:"):
            media_data_url = media_url
            media_url = None
        elif media_url.startswith("/uploads/"):
            rel_path = media_url.lstrip("/")
            if os.path.exists(rel_path):
                with open(rel_path, "rb") as f:
                    b64 = base64.b64encode(f.read()).decode("utf-8")
                clean_mime = (media_type or "video/mp4").split(";")[0].strip()
                media_data_url = f"data:{clean_mime};base64,{b64}"
                media_url = None

    payload = {
        "keepgoals_note_id": note_id,
        "title": note.get("title") or "",
        "content": clean_content,
        "raw_transcript": note.get("raw_transcript") or "",
        "media_url": media_url,
        "media_data_url": media_data_url,
        "media_type": media_type,
        "images": images,
        "user_email": user.get("email") or "",
    }

    target_url = f"{settings.AGENTOS_API_URL}/api/integrations/keepgoals/import"
    req_data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(target_url, data=req_data, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("X-Integration-Key", settings.INTEGRATION_API_KEY)

    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            resp_json = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="ignore")
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"message": f"AgentOS zwrócił błąd ({e.code}): {err_body[:300]}"}
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"message": f"Nie udało się połączyć z AgentOS ({target_url}): {str(e)}"}
        )

    property_id = resp_json.get("property_id")
    property_url = resp_json.get("property_url")
    synced_at = datetime.now(timezone.utc).isoformat()

    updated = update_note(
        db,
        uid,
        note_id,
        NoteUpdate(
            is_real_estate=True,
            agentos_property_id=property_id,
            agentos_property_url=property_url,
            agentos_synced_at=synced_at,
        )
    )
    return updated


@router.get("/{note_id}/export-zip")
def export_note_zip(
    note_id: str,
    include_media: bool = Query(default=True, description="Czy dołączyć surowe nagranie wideo/audio"),
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Generuje i strumieniuje kompletną paczkę .ZIP dla notatki/zlecenia:
    protokoły (HTML/MD), transkrypcja, wszystkie zdjęcia, opcjonalnie wideo/audio oraz załączniki.
    Całkowicie darmowe (nie obciąża limitów AI).
    """
    uid = user["uid"]
    enforce_export_rate_limit(db, user)
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."},
        )

    tmp_path, zip_filename = build_note_zip_tempfile(
        db=db,
        uid=uid,
        note_id=note_id,
        note=note,
        include_media=include_media,
    )

    def _iter_file(path: str, chunk_size: int = 1024 * 1024):
        with open(path, "rb") as f:
            while True:
                chunk = f.read(chunk_size)
                if not chunk:
                    break
                yield chunk

    def _cleanup(path: str):
        try:
            if os.path.exists(path):
                os.unlink(path)
        except Exception:
            pass

    return StreamingResponse(
        _iter_file(tmp_path),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{zip_filename}"',
            "Cache-Control": "no-store",
        },
        background=BackgroundTask(_cleanup, tmp_path),
    )


@router.get("/{note_id}/download-media")
def download_note_media(
    note_id: str,
    url: str = Query(..., description="URL pliku należącego do notatki"),
    filename: str = Query(default="", description="Opcjonalna nazwa pliku do zapisu"),
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Wymusza bezpośrednie pobranie pojedynczego pliku (wideo/audio/zdjęcie/załącznik) na dysk
    z nagłówkiem Content-Disposition: attachment (omija blokadę cross-origin w przeglądarce).
    """
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."},
        )

    clean_url = (url or "").strip()
    allowed = collect_note_allowed_urls(db, uid, note, note_id)
    if clean_url not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"message": "Ten plik nie należy do wybranej notatki."},
        )

    data, ct = fetch_media_bytes(clean_url)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": "Nie udało się odczytać pliku z magazynu."},
        )

    base_name = filename.strip() or (note.get("title") or "material")
    if "." in base_name and len(base_name.rsplit(".", 1)[-1]) <= 5:
        stem, ext = base_name.rsplit(".", 1)
        safe_name = f"{sanitize_filename(stem, max_len=60)}.{sanitize_filename(ext, max_len=6)}"
    else:
        ext_guess = ".mp4" if "video" in ct else ".m4a" if "audio" in ct else ".jpg" if "image" in ct else ".bin"
        safe_name = f"{sanitize_filename(base_name, max_len=60)}{ext_guess}"

    return Response(
        content=data,
        media_type=ct or "application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}"',
            "Cache-Control": "no-store",
        },
    )


class VoiceSupplementApplyRequest(BaseModel):
    mode: str = Field(default="append", description="'append' (100% nienaruszony oryginał + nowa sekcja) lub 'merge' (wymaga explicit_consent)")
    base_content_hash: str = Field(..., description="SHA-256 oryginalnej treści notatki z kroku analizy")
    subnote_title: Optional[str] = Field(default="Uzupełnienie głosowe")
    summary: Optional[str] = Field(default="")
    append_markdown: str = Field(default="")
    merged_markdown: Optional[str] = Field(default=None)
    raw_transcript: Optional[str] = Field(default="")
    audio_url: Optional[str] = Field(default=None, description="Opcjonalny URL zapisanego nagrania audio subnotatki")
    audio_type: Optional[str] = Field(default=None, description="Opcjonalny typ MIME nagrania audio subnotatki")
    sketch_url: Optional[str] = Field(default=None, description="Opcjonalny URL zapisanego szkicu odręcznego")
    sketch_scene: Optional[dict] = Field(default=None, description="Opcjonalna scena wektorowa szkicu do późniejszej ręcznej edycji")
    events: List[dict] = Field(default=[])
    replace_events: bool = Field(default=False, description="Jeśli True, `events` zawiera pełną zaktualizowaną listę terminów notatki (po zmianie godzin/dat lub odwołaniu)")
    suggested_assignees: List[str] = Field(default=[])
    explicit_consent: bool = Field(default=False, description="Wymagana jawna zgoda użytkownika przy trybie 'merge'")
    allow_modifications_consent: bool = Field(default=False, description="Dodatkowa zgoda, jeśli walidator wykrył modyfikację starych linii")


def _save_note_revision(note_ref, note: dict, reason: str, subnote_title: str = "") -> str:
    rev_ref = note_ref.collection("revisions").document()
    rev_ref.set({
        "content": note.get("content") or "",
        "subnotes": list(note.get("subnotes") or []),
        "captured_photos": list(note.get("captured_photos") or []),
        "raw_transcript": note.get("raw_transcript"),
        "events": list(note.get("events") or []),
        "suggested_assignees": list(note.get("suggested_assignees") or []),
        "created_at": datetime.now(timezone.utc),
        "reason": reason,
        "subnote_title": subnote_title,
    })
    return rev_ref.id


_LEGACY_SUBNOTE_HEADING_RE = re.compile(
    r"^###\s+(?:(Uzupełnienie(?:\s+głosowe)?)\s*\(([^)]+)\)(?:\s*[—–-]\s*(.+))?|(Szkic)\s*\(([^)]+)\)(?:\s*[—–-]\s*(.+))?|(.+))$",
    re.IGNORECASE,
)
_SKETCH_IMG_RE = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)\)")


def _is_legacy_subnote_block(block_text: str) -> bool:
    lines = [l for l in block_text.strip().splitlines() if l.strip()]
    if not lines:
        return False
    first = lines[0].strip()
    if not first.startswith("### "):
        return False
    heading_body = first[4:].strip()
    if re.match(r"^(?:Uzupełnienie(?:\s+głosowe)?|Szkic)\b", heading_body, re.IGNORECASE):
        return True
    # Also recognize custom-titled sketch blocks appended earlier (heading + sketch image)
    body = "\n".join(lines[1:]).strip()
    img_m = _SKETCH_IMG_RE.search(body)
    if img_m and ("sketch_" in img_m.group(2) or "szkic" in img_m.group(1).lower()):
        return True
    return False


def _extract_legacy_inline_subnotes(content: str) -> tuple[str, list[dict]]:
    """
    Wydziela wcześniejsze dopiski (subnotatki i szkice oddzielone linią `---` i nagłówkiem `### ...`)
    z `note.content` do czystej listy obiektów `subnotes`, nie ruszając głównej treści notatki.
    """
    if not content or "\n---" not in content:
        return content or "", []

    parts = re.split(r"\n[ \t]*---[ \t]*\n", content)
    if len(parts) < 2:
        return content, []

    main_parts = [parts[0]]
    extracted: list[dict] = []

    for segment in parts[1:]:
        if not _is_legacy_subnote_block(segment):
            main_parts.append(segment)
            continue

        lines = segment.strip().splitlines()
        first = lines[0].strip()
        body = "\n".join(lines[1:]).strip()

        title = first[4:].strip()
        created_at = ""
        m = re.match(r"^Uzupełnienie(?:\s+głosowe)?\s*\(([^)]+)\)(?:\s*[—–-]\s*(.+))?$", title, re.IGNORECASE)
        if m:
            created_at = m.group(1).strip()
            title = (m.group(2) or "Uzupełnienie głosowe").strip()
        else:
            m2 = re.match(r"^Szkic\s*\(([^)]+)\)(?:\s*[—–-]\s*(.+))?$", title, re.IGNORECASE)
            if m2:
                created_at = m2.group(1).strip()
                title = (m2.group(2) or "Szkic").strip()

        sketch_url = None
        img_m = _SKETCH_IMG_RE.search(body)
        if img_m:
            sketch_url = img_m.group(2).strip()
            # Remove standalone sketch image line from markdown body so it renders cleanly once
            body_without_img = _SKETCH_IMG_RE.sub("", body).strip()
        else:
            body_without_img = body

        kind = "sketch" if (sketch_url and not body_without_img) else ("voice_sketch" if sketch_url else "voice")
        extracted.append({
            "id": f"sub_{uuid.uuid4().hex[:10]}",
            "kind": kind,
            "title": strip_decorative_emojis(title) or "Subnotatka",
            "content": strip_decorative_emojis(body_without_img),
            "summary": "",
            "raw_transcript": None,
            "sketch_url": sketch_url,
            "created_at": created_at or datetime.now().strftime("%d.%m.%Y %H:%M"),
        })

    clean_main = "\n\n---\n\n".join(p.strip() for p in main_parts if p.strip()).strip()
    return clean_main, extracted


class SubnoteUpdateRequest(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None


@router.post("/{note_id}/sketch")
async def append_note_sketch(
    note_id: str,
    file: UploadFile = File(...),
    caption: str = Form(default=""),
    sketch_scene_json: str = Form(default=""),
    subnote_id: str = Form(default=""),
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Zapisuje szkic PNG w chmurze jako czystą, niezależną subnotatkę w `subnotes`
    (albo aktualizuje istniejącą subnotatkę przy ręcznej edycji, jeśli podano `subnote_id`),
    zachowując opcjonalną scenę wektorową `sketch_scene` i kopię bezpieczeństwa w `revisions`.
    """
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."},
        )

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail={"message": "Plik szkicu jest pusty."})

    enforce_media_limits(db, user, file_bytes, "photo")
    mime = (file.content_type or "image/png").split(";")[0].strip() or "image/png"
    ext = "png" if "png" in mime else "webp" if "webp" in mime else "jpg"
    filename = f"sketch_{note_id}_{uuid.uuid4().hex[:8]}.{ext}"
    cloud_url, clean_mime = await run_in_threadpool(upload_photo_to_cloud_sync, file_bytes, filename, mime)
    if not cloud_url:
        if len(file_bytes) <= 450 * 1024:
            cloud_url = f"data:{clean_mime};base64,{base64.b64encode(file_bytes).decode('utf-8')}"
        else:
            raise HTTPException(status_code=500, detail={"message": "Nie udało się zapisać szkicu w chmurze."})

    parsed_scene = None
    if (sketch_scene_json or "").strip():
        try:
            raw_scene = json.loads(sketch_scene_json)
            if isinstance(raw_scene, dict) and isinstance(raw_scene.get("elements"), list):
                parsed_scene = raw_scene
        except Exception:
            parsed_scene = None

    now_utc = datetime.now(timezone.utc)
    now_local_str = datetime.now().strftime("%d.%m.%Y %H:%M")
    clean_caption = strip_decorative_emojis(caption or "").strip() or "Szkic"
    target_subnote_id = (subnote_id or "").strip()

    note_ref = get_notes_ref(db, uid).document(note_id)
    existing_subnotes = list(note.get("subnotes") or [])
    existing_photos = list(note.get("captured_photos") or [])

    updated_subnote = None
    if target_subnote_id:
        for idx, sub in enumerate(existing_subnotes):
            if isinstance(sub, dict) and sub.get("id") == target_subnote_id:
                old_url = sub.get("sketch_url")
                rev_id = _save_note_revision(note_ref, note, "before_sketch_edit", clean_caption)
                updated_subnote = {
                    **sub,
                    "title": clean_caption,
                    "sketch_url": cloud_url,
                }
                if parsed_scene is not None:
                    updated_subnote["sketch_scene"] = parsed_scene
                existing_subnotes[idx] = updated_subnote

                replaced_photo = False
                if old_url:
                    for p_idx, photo in enumerate(existing_photos):
                        if isinstance(photo, dict) and photo.get("url") == old_url:
                            existing_photos[p_idx] = {"url": cloud_url, "caption": clean_caption}
                            replaced_photo = True
                            break
                if not replaced_photo:
                    existing_photos.append({"url": cloud_url, "caption": clean_caption})
                break

    if updated_subnote is None:
        rev_id = _save_note_revision(note_ref, note, "before_sketch_append", clean_caption)
        updated_subnote = {
            "id": f"sub_{uuid.uuid4().hex[:10]}",
            "kind": "sketch",
            "title": clean_caption,
            "content": "",
            "summary": "",
            "raw_transcript": None,
            "sketch_url": cloud_url,
            "sketch_scene": parsed_scene,
            "created_at": now_local_str,
        }
        existing_subnotes.append(updated_subnote)
        existing_photos.append({"url": cloud_url, "caption": clean_caption})

    note_ref.update({
        "subnotes": existing_subnotes,
        "captured_photos": existing_photos,
        "updated_at": now_utc,
    })
    updated_note = get_note(db, uid, note_id)
    return {"note": updated_note, "revision_id": rev_id, "sketch_url": cloud_url, "subnote": updated_subnote}


@router.post("/{note_id}/sketch/ai-refine")
async def ai_refine_note_sketch(
    note_id: str,
    file: Optional[UploadFile] = File(default=None),
    instruction: str = Form(default=""),
    existing_scene_json: str = Form(default=""),
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Analizuje odręczny szkic (lub aktualną scenę wektorową + polecenie użytkownika)
    i zwraca uporządkowaną, edytowalną na bieżąco scenę wektorową JSON (800x440).
    Nie zapisuje jeszcze nic w bazie — użytkownik edytuje propozycję AI na żywo.
    """
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."},
        )

    sketch_bytes = None
    sketch_mime = "image/png"
    if file is not None:
        sketch_bytes = await file.read()
        if sketch_bytes:
            enforce_media_limits(db, user, sketch_bytes, "photo")
            sketch_mime = (file.content_type or "image/png").split(";")[0].strip() or "image/png"

    existing_scene = None
    if (existing_scene_json or "").strip():
        try:
            parsed_scene = json.loads(existing_scene_json)
            if isinstance(parsed_scene, dict):
                existing_scene = parsed_scene
        except Exception:
            existing_scene = None

    if not sketch_bytes and not existing_scene:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": "Narysuj najpierw szkic lub przekaż istniejącą scenę do edycji przez AI."},
        )

    enforce_ai_quota(db, user, category="llm", feature="sketch_ai_refine")

    try:
        scene = await run_in_threadpool(
            refine_sketch_to_editable_scene,
            sketch_bytes=sketch_bytes,
            sketch_mime=sketch_mime,
            note_title=note.get("title") or "",
            note_content=note.get("content") or "",
            user_instruction=instruction,
            existing_scene=existing_scene,
        )
        return scene
    except ValueError as ve:
        raise HTTPException(status_code=400, detail={"message": str(ve)})
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": f"Nie udało się wygenerować edytowalnej wersji szkicu: {str(e)}"},
        )


@router.post("/{note_id}/voice-supplement/analyze")
async def analyze_note_voice_supplement(
    note_id: str,
    file: Optional[UploadFile] = File(default=None),
    sketch_file: Optional[UploadFile] = File(default=None),
    extra_text: str = Form(default=""),
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Transkrybuje i analizuje głosową subnotatkę (oraz opcjonalny szkic odręczny) w kontekście
    istniejącej notatki. NIE MODYFIKUJE notatki w bazie — zwraca wyłącznie podgląd i raport
    integralności przed świadomym zatwierdzeniem przez użytkownika.
    """
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."},
        )

    file_bytes = None
    mime_type = None
    audio_url = None
    audio_type = None
    if file is not None:
        file_bytes = await file.read()
        if file_bytes:
            enforce_media_limits(db, user, file_bytes, "audio")
            mime_type = file.content_type or "audio/webm"
            clean_audio_mime = mime_type.split(";")[0].strip() or "audio/webm"
            ext = (
                "mp4" if "mp4" in clean_audio_mime or "m4a" in clean_audio_mime
                else "mp3" if "mpeg" in clean_audio_mime or "mp3" in clean_audio_mime
                else "ogg" if "ogg" in clean_audio_mime
                else "webm"
            )
            audio_filename = f"subnote_{note_id}_{uuid.uuid4().hex[:8]}.{ext}"
            local_audio_path, local_audio_url = save_media_file_local(file_bytes, audio_filename)
            cloud_audio_url, resolved_audio_mime = await run_in_threadpool(
                upload_media_to_cloud_sync, local_audio_path, audio_filename, clean_audio_mime
            )
            audio_type = resolved_audio_mime or clean_audio_mime
            audio_url = (
                cloud_audio_url
                or (
                    f"data:{audio_type};base64,{base64.b64encode(file_bytes).decode('utf-8')}"
                    if len(file_bytes) <= 720 * 1024
                    else local_audio_url
                )
            )

    sketch_bytes = None
    sketch_mime = "image/png"
    sketch_url = None
    if sketch_file is not None:
        sketch_bytes = await sketch_file.read()
        if sketch_bytes:
            enforce_media_limits(db, user, sketch_bytes, "photo")
            sketch_mime = (sketch_file.content_type or "image/png").split(";")[0].strip() or "image/png"
            ext = "png" if "png" in sketch_mime else "webp" if "webp" in sketch_mime else "jpg"
            sketch_filename = f"sketch_{note_id}_{uuid.uuid4().hex[:8]}.{ext}"
            cloud_url, clean_mime = await run_in_threadpool(
                upload_photo_to_cloud_sync, sketch_bytes, sketch_filename, sketch_mime
            )
            if cloud_url:
                sketch_url = cloud_url
            elif len(sketch_bytes) <= 450 * 1024:
                sketch_url = f"data:{clean_mime};base64,{base64.b64encode(sketch_bytes).decode('utf-8')}"

    if not file_bytes and not sketch_bytes and not (extra_text or "").strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"message": "Nagraj głosówkę, naszkicuj coś na płótnie lub wpisz treść subnotatki."},
        )

    enforce_ai_quota(db, user, category="llm", feature="voice_supplement")

    user_settings = get_user_settings(db, uid)
    user_tz = user_settings.get("timezone", "Europe/Warsaw")

    team_members = []
    try:
        from src.crud import get_user_teams
        members_set = set()
        for t in get_user_teams(db, uid):
            if t.get("owner_id"):
                members_set.add(t["owner_id"])
            for m in t.get("member_ids", []):
                members_set.add(m)
        team_members = list(members_set)
    except Exception:
        team_members = []

    try:
        result = await run_in_threadpool(
            analyze_voice_supplement,
            existing_title=note.get("title") or "",
            existing_content=note.get("content") or "",
            file_bytes=file_bytes,
            mime_type=mime_type,
            extra_text=extra_text,
            sketch_bytes=sketch_bytes,
            sketch_mime=sketch_mime,
            user_timezone=user_tz,
            team_members=team_members,
            existing_events=note.get("events") or [],
        )
        result["sketch_url"] = sketch_url
        result["audio_url"] = audio_url
        result["audio_type"] = audio_type
        return result
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail={"message": str(ve)})
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"message": f"Nie udało się przeanalizować subnotatki: {str(e)}"},
        )


@router.post("/{note_id}/voice-supplement/apply")
def apply_note_voice_supplement(
    note_id: str,
    req: VoiceSupplementApplyRequest,
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Zapisuje zatwierdzoną subnotatkę z pełną ochroną oryginalnej treści:
    - sprawdza SHA-256 oryginału (ochrona przed nadpisaniem równoległych zmian),
    - zapisuje pełny snapshot poprzedniej wersji w subkolekcji `revisions`,
    - w trybie 'append' matematycznie gwarantuje 100% nienaruszalności istniejącej treści,
    - w trybie 'merge' wymaga explicit_consent i przechodzi serwerową walidację integralności.
    """
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": f"Notatka o ID {note_id} nie została znaleziona."},
        )

    original_content = note.get("content") or ""
    current_hash = compute_content_hash(original_content)
    if req.base_content_hash != current_hash:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error_code": "NOTE_CHANGED_CONCURRENTLY",
                "message": "Notatka została zmieniona w międzyczasie (np. w innym oknie). Odśwież i zatwierdź ponownie, aby nie utracić zmian.",
            },
        )

    mode = (req.mode or "append").strip().lower()
    if mode not in ("append", "merge"):
        raise HTTPException(status_code=400, detail={"message": "Nieprawidłowy tryb zapisu subnotatki."})

    now_utc = datetime.now(timezone.utc)
    now_local_str = datetime.now().strftime("%d.%m.%Y %H:%M")
    clean_sketch_url = (req.sketch_url or "").strip() or None
    clean_audio_url = (req.audio_url or "").strip() or None
    clean_audio_type = (req.audio_type or "").strip() or None
    clean_title = strip_decorative_emojis(req.subnote_title or "").strip() or "Uzupełnienie głosowe"
    sketch_alt = clean_title or f"Szkic ({now_local_str})"
    existing_subnotes = list(note.get("subnotes") or [])

    if mode == "append":
        clean_append = strip_decorative_emojis(req.append_markdown or "").strip()
        if not clean_append and not clean_sketch_url:
            raise HTTPException(status_code=400, detail={"message": "Treść uzupełnienia nie może być pusta."})
        # Główna treść `original_content` pozostaje w 100% nietknięta — subnotatka trafia do czystej listy `subnotes`!
        final_content = original_content
        existing_subnotes.append({
            "id": f"sub_{uuid.uuid4().hex[:10]}",
            "kind": "voice_sketch" if clean_sketch_url else "voice",
            "title": clean_title,
            "content": clean_append,
            "summary": strip_decorative_emojis(req.summary or "").strip(),
            "raw_transcript": (req.raw_transcript or "").strip() or None,
            "audio_url": clean_audio_url,
            "audio_type": clean_audio_type,
            "sketch_url": clean_sketch_url,
            "sketch_scene": req.sketch_scene if isinstance(req.sketch_scene, dict) else None,
            "created_at": now_local_str,
        })
    else:
        if not req.explicit_consent:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "error_code": "CONSENT_REQUIRED",
                    "message": "Tryb scalania wymaga jawnego potwierdzenia zgody po sprawdzeniu podglądu.",
                },
            )
        proposed_merged = strip_decorative_emojis(req.merged_markdown or "").strip()
        if not proposed_merged:
            raise HTTPException(status_code=400, detail={"message": "Brak treści scalonej do zapisania."})

        integrity = verify_original_preserved(original_content, proposed_merged)
        if not integrity["all_original_lines_preserved"] and not req.allow_modifications_consent:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={
                    "error_code": "ORIGINAL_CONTENT_MODIFIED",
                    "message": "Walidator integralności wykrył zmianę lub usunięcie części istniejącej notatki. Użyj bezpiecznego trybu 'Dopisz pod spodem' lub jawnie zaakceptuj modyfikacje.",
                    "integrity": integrity,
                },
            )
        final_content = proposed_merged
        if clean_sketch_url or clean_audio_url:
            existing_subnotes.append({
                "id": f"sub_{uuid.uuid4().hex[:10]}",
                "kind": "voice_sketch" if (clean_sketch_url and clean_audio_url) else ("voice" if clean_audio_url else "sketch"),
                "title": clean_title,
                "content": "",
                "summary": strip_decorative_emojis(req.summary or "").strip(),
                "raw_transcript": (req.raw_transcript or "").strip() or None,
                "audio_url": clean_audio_url,
                "audio_type": clean_audio_type,
                "sketch_url": clean_sketch_url,
                "sketch_scene": req.sketch_scene if isinstance(req.sketch_scene, dict) else None,
                "created_at": now_local_str,
            })

    # 1. Zapisz pełną kopię bezpieczeństwa (snapshot) sprzed uzupełnienia w subkolekcji `revisions`
    note_ref = get_notes_ref(db, uid).document(note_id)
    rev_id = _save_note_revision(note_ref, note, f"before_voice_supplement_{mode}", clean_title)

    # 2. Doklej nową transkrypcję (nigdy nie kasując starej)
    existing_transcript = (note.get("raw_transcript") or "").strip()
    new_transcript = (req.raw_transcript or "").strip()
    if new_transcript:
        transcript_block = f"[Uzupełnienie głosowe • {now_local_str}]\n{new_transcript}"
        merged_transcript = (
            f"{existing_transcript}\n\n---\n\n{transcript_block}"
            if existing_transcript
            else transcript_block
        )
    else:
        merged_transcript = existing_transcript or None

    # 3. Zaktualizuj listę wydarzeń (pełna aktualizacja gdy subnotatka zmieniła/odwołała terminy, albo dopisanie nowych)
    if req.replace_events:
        existing_events = [
            ev for ev in (req.events or [])
            if isinstance(ev, dict) and ev.get("title") and ev.get("date_start")
        ]
    else:
        existing_events = list(note.get("events") or [])
        existing_event_keys = {(e.get("title"), e.get("date_start")) for e in existing_events if isinstance(e, dict)}
        for ev in req.events or []:
            if isinstance(ev, dict) and ev.get("title") and ev.get("date_start"):
                key = (ev.get("title"), ev.get("date_start"))
                if key not in existing_event_keys:
                    existing_events.append(ev)
                    existing_event_keys.add(key)

    existing_assignees = list(note.get("suggested_assignees") or [])
    for person in req.suggested_assignees or []:
        if isinstance(person, str) and person.strip() and person.strip() not in existing_assignees:
            existing_assignees.append(person.strip())

    # 4. Zapisz zaktualizowaną notatkę (+ dopisz szkic do captured_photos jeśli istnieje)
    update_payload = {
        "content": final_content,
        "subnotes": existing_subnotes,
        "updated_at": now_utc,
        "events": existing_events,
        "suggested_assignees": existing_assignees,
    }
    if merged_transcript is not None:
        update_payload["raw_transcript"] = merged_transcript
    if clean_sketch_url:
        existing_photos = list(note.get("captured_photos") or [])
        if not any(isinstance(p, dict) and p.get("url") == clean_sketch_url for p in existing_photos):
            existing_photos.append({"url": clean_sketch_url, "caption": f"Szkic: {sketch_alt}"})
        update_payload["captured_photos"] = existing_photos

    note_ref.update(update_payload)
    updated_note = get_note(db, uid, note_id)
    return {
        "note": updated_note,
        "revision_id": rev_id,
        "mode": mode,
    }


@router.patch("/{note_id}/subnotes/{subnote_id}", response_model=NoteResponse)
def update_note_subnote(
    note_id: str,
    subnote_id: str,
    req: SubnoteUpdateRequest,
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """Aktualizuje treść (np. odhaczanie checkboxów) lub tytuł pojedynczej subnotatki."""
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail={"message": "Notatka nie została znaleziona."})

    subnotes = list(note.get("subnotes") or [])
    found = False
    for s in subnotes:
        if isinstance(s, dict) and s.get("id") == subnote_id:
            if req.title is not None:
                s["title"] = strip_decorative_emojis(req.title).strip() or s.get("title", "Subnotatka")
            if req.content is not None:
                s["content"] = strip_decorative_emojis(req.content)
            found = True
            break

    if not found:
        raise HTTPException(status_code=404, detail={"message": "Subnotatka nie została znaleziona."})

    note_ref = get_notes_ref(db, uid).document(note_id)
    note_ref.update({
        "subnotes": subnotes,
        "updated_at": datetime.now(timezone.utc),
    })
    return get_note(db, uid, note_id)


@router.delete("/{note_id}/subnotes/{subnote_id}")
def delete_note_subnote(
    note_id: str,
    subnote_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Usuwa pojedynczą subnotatkę lub szkic z listy `subnotes` (bez naruszania głównej treści notatki),
    zapisując wcześniej kopię bezpieczeństwa w `revisions` (możliwość cofnięcia 1 kliknięciem).
    """
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail={"message": "Notatka nie została znaleziona."})

    subnotes = list(note.get("subnotes") or [])
    target = next((s for s in subnotes if isinstance(s, dict) and s.get("id") == subnote_id), None)
    if not target:
        # Idempotent delete: jeśli subnotatka została już usunięta, zwróć aktualny stan notatki
        # zamiast 404, aby frontend natychmiast zsynchronizował UI i usunął „ducha”.
        return {"note": note, "revision_id": None}

    note_ref = get_notes_ref(db, uid).document(note_id)
    rev_id = _save_note_revision(note_ref, note, "before_subnote_delete", target.get("title") or "Subnotatka")

    remaining = [s for s in subnotes if not (isinstance(s, dict) and s.get("id") == subnote_id)]
    update_payload = {
        "subnotes": remaining,
        "updated_at": datetime.now(timezone.utc),
    }

    removed_url = target.get("sketch_url")
    if removed_url:
        still_used = any(isinstance(s, dict) and s.get("sketch_url") == removed_url for s in remaining)
        if not still_used and removed_url not in (note.get("content") or ""):
            existing_photos = list(note.get("captured_photos") or [])
            update_payload["captured_photos"] = [
                p for p in existing_photos if not (isinstance(p, dict) and p.get("url") == removed_url)
            ]

    note_ref.update(update_payload)
    updated_note = get_note(db, uid, note_id)
    return {"note": updated_note, "revision_id": rev_id}


@router.post("/{note_id}/subnotes/organize-legacy")
def organize_legacy_inline_subnotes(
    note_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """
    Porządkuje wcześniejsze dopiski (subnotatki i szkice wklejone bezpośrednio do `note.content`),
    przenosząc je do czystej, zarządzalnej listy `subnotes` z możliwością usuwania każdego elementu osobno.
    """
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail={"message": "Notatka nie została znaleziona."})

    original_content = note.get("content") or ""
    clean_main, extracted = _extract_legacy_inline_subnotes(original_content)
    if not extracted:
        return {"note": note, "revision_id": None, "migrated_count": 0}

    note_ref = get_notes_ref(db, uid).document(note_id)
    rev_id = _save_note_revision(note_ref, note, "before_organize_legacy_subnotes", "Porządkowanie subnotatek")

    existing_subnotes = list(note.get("subnotes") or [])
    merged_subnotes = extracted + existing_subnotes

    note_ref.update({
        "content": clean_main,
        "subnotes": merged_subnotes,
        "updated_at": datetime.now(timezone.utc),
    })
    updated_note = get_note(db, uid, note_id)
    return {"note": updated_note, "revision_id": rev_id, "migrated_count": len(extracted)}


@router.post("/{note_id}/revisions/{revision_id}/restore", response_model=NoteResponse)
def restore_note_revision(
    note_id: str,
    revision_id: str,
    user: dict = Depends(verify_token),
    db = Depends(get_db),
):
    """Przywraca dokładną kopię bezpieczeństwa notatki (treść + subnotatki + zdjęcia)."""
    uid = user["uid"]
    note = get_note(db, uid, note_id)
    if not note:
        raise HTTPException(status_code=404, detail={"message": "Notatka nie została znaleziona."})

    note_ref = get_notes_ref(db, uid).document(note_id)
    rev_doc = note_ref.collection("revisions").document(revision_id).get()
    if not rev_doc.exists:
        raise HTTPException(status_code=404, detail={"message": "Kopia bezpieczeństwa nie istnieje."})

    rev_data = rev_doc.to_dict() or {}
    now_utc = datetime.now(timezone.utc)

    # Zapisz stan bieżący jako rewizję przed cofnięciem (żeby nawet cofnięcie było bezpieczne)
    _save_note_revision(note_ref, note, "before_revision_restore")

    restore_payload = {
        "content": rev_data.get("content", ""),
        "raw_transcript": rev_data.get("raw_transcript"),
        "events": rev_data.get("events") or [],
        "suggested_assignees": rev_data.get("suggested_assignees") or [],
        "updated_at": now_utc,
    }
    if "subnotes" in rev_data:
        restore_payload["subnotes"] = rev_data.get("subnotes") or []
    if "captured_photos" in rev_data:
        restore_payload["captured_photos"] = rev_data.get("captured_photos") or []

    note_ref.update(restore_payload)
    return get_note(db, uid, note_id)


def _auto_check_delegate_tasks(markdown_text: str, delegate_name: str) -> tuple[str, int]:
    """
    Automatycznie odhacza (`- [ ]` -> `- [x]`) punkty checklisty w notatce twórcy,
    które wprost dotyczą osoby o podanym imieniu/nazwie (z obsługą polskiej odmiany,
    np. Marek -> Marek/Marka/Markowi, Ania -> Ania/Ani/Anię) i dopisuje wyraźną
    adnotację `*(wykonane przez: {delegate_name})*`.
    Zwraca (nowa_treść, liczba_zaktualizowanych_zadań).
    """
    if not markdown_text or not delegate_name:
        return markdown_text, 0
    clean_name = delegate_name.strip()
    tokens = [t.strip() for t in re.split(r"[\s@._-]+", clean_name) if len(t.strip()) >= 3]
    if not tokens:
        return markdown_text, 0

    patterns = []
    for tok in tokens[:2]:
        low = tok.lower()
        # Polski rdzeń dla imion (np. Marek -> mark/marek, Ania -> ani, Tomek -> tomk/tomek)
        stems = {re.escape(low)}
        if len(low) >= 4 and low.endswith("ek"):
            stems.add(re.escape(low[:-2] + "k"))
        if len(low) >= 4 and low[-1] in "aeioyąę":
            stems.add(re.escape(low[:-1]))
        patterns.append(r"(?<!\w)(?:" + "|".join(sorted(stems, key=len, reverse=True)) + r")\w*")

    name_re = re.compile("|".join(patterns), re.IGNORECASE)
    task_re = re.compile(r"^(\s*[-*]\s+)\[([ xX])\](\s+.+)$")
    already_attributed_re = re.compile(r"\*?[\(\[]\s*wykonan[eo]\s+przez\s*:", re.IGNORECASE)

    changed = 0
    out_lines = []
    for line in markdown_text.splitlines():
        m = task_re.match(line)
        if m and name_re.search(m.group(3)):
            was_checked = m.group(2).lower() == "x"
            body = m.group(3).rstrip()
            has_attr = bool(already_attributed_re.search(body))
            if not was_checked or not has_attr:
                stamped_body = body if has_attr else f"{body} *(wykonane przez: {clean_name})*"
                out_lines.append(f"{m.group(1)}[x]{stamped_body}")
                changed += 1
            else:
                out_lines.append(line)
        else:
            out_lines.append(line)
    return "\n".join(out_lines), changed


def _check_all_markdown_boxes(markdown_text: str) -> str:
    if not markdown_text:
        return markdown_text
    return re.sub(r"^(\s*[-*]\s+)\[ \](\s+)", r"\1[x]\2", markdown_text, flags=re.MULTILINE)


class PublicDelegationSummaryPatch(BaseModel):
    ai_summary_for_delegate: str = Field(..., description="Zaktualizowana lista zadań delegacji z odhaczonymi pozycjami")


def _sync_owner_note_completed_tasks(owner_note_ref, delegate_name: str, now_utc: datetime) -> int:
    try:
        snap = owner_note_ref.get()
        if not snap.exists:
            return 0
        note_data = snap.to_dict() or {}
        note_update = {"updated_at": now_utc}
        total_checked = 0

        orig_content = note_data.get("content") or ""
        new_content, checked_main = _auto_check_delegate_tasks(orig_content, delegate_name)
        if checked_main > 0:
            note_update["content"] = new_content
            total_checked += checked_main

        subnotes = note_data.get("subnotes") or []
        if subnotes:
            subnotes_changed = False
            new_subnotes = []
            for sub in subnotes:
                if isinstance(sub, dict) and sub.get("content"):
                    new_sc, c_sub = _auto_check_delegate_tasks(sub["content"], delegate_name)
                    if c_sub > 0:
                        sub = {**sub, "content": new_sc}
                        subnotes_changed = True
                        total_checked += c_sub
                new_subnotes.append(sub)
            if subnotes_changed:
                note_update["subnotes"] = new_subnotes

        owner_note_ref.update(note_update)
        return total_checked
    except Exception as sync_err:
        print(f"[Handoff Complete Sync] Błąd korelacji notatki twórcy: {sync_err}")
        return 0


@public_router.patch("/{share_token}/summary")
def update_public_delegation_summary(
    share_token: str,
    payload: PublicDelegationSummaryPatch,
    db = Depends(get_db),
):
    """Synchronizuje postęp odhaczania pojedynczych punktów checklisty odbiorcy z powrotem do twórcy notatki."""
    now_utc = datetime.now(timezone.utc)
    clean_summary = strip_decorative_emojis(payload.ai_summary_for_delegate or "")

    unchecked_count = len(re.findall(r"^\s*[-*]\s+\[ \]\s+", clean_summary, flags=re.MULTILINE))
    checked_count = len(re.findall(r"^\s*[-*]\s+\[[xX]\]\s+", clean_summary, flags=re.MULTILINE))
    all_checked = checked_count > 0 and unchecked_count == 0

    pub_ref = db.collection("public_delegations").document(share_token)
    pub_snap = pub_ref.get()
    if pub_snap.exists:
        data = pub_snap.to_dict() or {}
        if all_checked:
            next_status = "done"
        elif unchecked_count > 0 and data.get("delegation_status") == "done":
            next_status = "viewed"
        else:
            next_status = "viewed" if data.get("delegation_status") == "sent" else (data.get("delegation_status") or "viewed")

        pub_update: dict = {
            "ai_summary_for_delegate": clean_summary,
            "delegation_status": next_status,
        }
        completed_iso = None
        if next_status == "done":
            pub_update["completed_at"] = now_utc
            completed_iso = now_utc.isoformat()
        elif data.get("delegation_status") == "done":
            pub_update["completed_at"] = None

        pub_ref.update(pub_update)
        uid = data.get("uid")
        note_id = data.get("note_id")
        del_id = data.get("delegation_id")
        if uid and note_id and del_id:
            try:
                owner_note_ref = get_notes_ref(db, uid).document(note_id)
                owner_note_ref.collection("delegations").document(del_id).update(pub_update)
                if next_status == "done":
                    _sync_owner_note_completed_tasks(
                        owner_note_ref, data.get("delegated_to_name") or "", now_utc
                    )
                else:
                    owner_note_ref.update({"updated_at": now_utc})
            except Exception as err:
                print(f"[Handoff Summary Sync] Błąd aktualizacji notatki właściciela: {err}")
        return {
            "status": "success",
            "delegation_status": next_status,
            "completed_at": completed_iso,
        }

    raise HTTPException(status_code=404, detail="Delegacja nie istnieje")


@public_router.post("/{share_token}/complete")
def complete_public_note(share_token: str, db = Depends(get_db)):
    now_utc = datetime.now(timezone.utc)

    # 1. Szybka ścieżka O(1) przez `public_delegations/{share_token}`
    pub_ref = db.collection("public_delegations").document(share_token)
    pub_snap = pub_ref.get()
    if pub_snap.exists:
        data = pub_snap.to_dict() or {}
        checked_summary = _check_all_markdown_boxes(data.get("ai_summary_for_delegate") or "")
        pub_ref.update({
            "delegation_status": "done",
            "completed_at": now_utc,
            "ai_summary_for_delegate": checked_summary,
        })
        uid = data.get("uid")
        note_id = data.get("note_id")
        del_id = data.get("delegation_id")
        checked_tasks = 0
        if uid and note_id and del_id:
            try:
                owner_note_ref = get_notes_ref(db, uid).document(note_id)
                owner_note_ref.collection("delegations").document(del_id).update({
                    "delegation_status": "done",
                    "completed_at": now_utc,
                    "ai_summary_for_delegate": checked_summary,
                })
                checked_tasks = _sync_owner_note_completed_tasks(
                    owner_note_ref, data.get("delegated_to_name") or "", now_utc
                )
            except Exception as err:
                print(f"[Handoff Complete] Błąd aktualizacji delegacji u właściciela: {err}")
        return {
            "status": "success",
            "message": "Zadanie oznaczone jako zrealizowane",
            "completed_at": now_utc.isoformat(),
            "owner_tasks_checked": checked_tasks,
        }

    # 2. Fallback dla starszych delegacji
    try:
        delegations_group = db.collection_group("delegations").where("share_token", "==", share_token).stream()
        docs = list(delegations_group)
    except Exception:
        docs = []
    if not docs:
        raise HTTPException(status_code=404, detail="Delegacja nie istnieje")
        
    doc = docs[0]
    data = doc.to_dict() or {}
    checked_summary = _check_all_markdown_boxes(data.get("ai_summary_for_delegate") or "")
    doc.reference.update({
        "delegation_status": "done",
        "completed_at": now_utc,
        "ai_summary_for_delegate": checked_summary,
    })
    owner_note_ref = doc.reference.parent.parent
    checked_tasks = (
        _sync_owner_note_completed_tasks(owner_note_ref, data.get("delegated_to_name") or "", now_utc)
        if owner_note_ref
        else 0
    )
    return {
        "status": "success",
        "message": "Zadanie oznaczone jako zrealizowane",
        "completed_at": now_utc.isoformat(),
        "owner_tasks_checked": checked_tasks,
    }
