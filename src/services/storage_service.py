from __future__ import annotations

import os
import base64
import subprocess
from datetime import timedelta
import firebase_admin
from firebase_admin import storage
from src.config import settings

DEFAULT_STORAGE_BUCKET = "ai-buddy-app-471817.firebasestorage.app"


def _get_bucket():
    bucket_name = settings.FIREBASE_STORAGE_BUCKET or DEFAULT_STORAGE_BUCKET
    if not bucket_name or not firebase_admin._apps:
        return None
    return storage.bucket(bucket_name)


def save_media_file_local(file_bytes: bytes, filename: str) -> tuple[str, str]:
    """
    Szybki zapis pliku lokalnie w folderze /uploads na potrzeby natychmiastowego podglądu i analizy AI.
    Zwraca krotkę (filepath, relative_url).
    """
    os.makedirs("uploads", exist_ok=True)
    filepath = os.path.join("uploads", filename)
    with open(filepath, "wb") as f:
        f.write(file_bytes)
    return filepath, f"/uploads/{filename}"


def normalize_image_for_web(
    file_bytes: bytes,
    filename: str = "",
    content_type: str = "image/jpeg",
) -> tuple[bytes, str, str]:
    """
    Konwertuje zdjęcia HEIC/HEIF (np. z iPhone'a) oraz nietypowe formaty na standardowy
    JPEG (image/jpeg) z zachowaniem poprawnej orientacji EXIF, aby przeglądarki
    (Chrome/Edge/Firefox) oraz PDF zawsze poprawnie wyświetlały miniaturę.
    Zwraca (bytes, content_type, extension).
    """
    clean_mime = (content_type or "").split(";")[0].strip().lower()
    lower_name = (filename or "").lower()
    header = file_bytes[:32] if file_bytes else b""

    is_heic = (
        "heic" in clean_mime
        or "heif" in clean_mime
        or lower_name.endswith((".heic", ".heif"))
        or (len(header) >= 12 and header[4:8] == b"ftyp" and any(
            brand in header[8:24] for brand in (b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1")
        ))
    )

    if is_heic:
        try:
            import io
            from PIL import Image, ImageOps
            import pillow_heif

            pillow_heif.register_heif_opener()
            with Image.open(io.BytesIO(file_bytes)) as img:
                img = ImageOps.exif_transpose(img)
                if img.mode not in ("RGB", "L"):
                    img = img.convert("RGB")
                elif img.mode == "L":
                    img = img.convert("RGB")
                out = io.BytesIO()
                img.save(out, format="JPEG", quality=88, optimize=True)
                converted = out.getvalue()
                print(f"[Storage] Skonwertowano HEIC -> JPEG ({len(file_bytes)} B -> {len(converted)} B)")
                return converted, "image/jpeg", "jpg"
        except Exception as e:
            print(f"[Storage] Ostrzeżenie: nie udało się skonwertować HEIC -> JPEG: {e}")

    # Rozpoznaj poprawny MIME po sygnaturze bajtów, jeśli przeglądarka wysłała application/octet-stream
    if header.startswith(b"\xff\xd8\xff"):
        return file_bytes, "image/jpeg", "jpg"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return file_bytes, "image/png", "png"
    if len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return file_bytes, "image/webp", "webp"

    if "png" in clean_mime or lower_name.endswith(".png"):
        return file_bytes, "image/png", "png"
    if "webp" in clean_mime or lower_name.endswith(".webp"):
        return file_bytes, "image/webp", "webp"
    return file_bytes, "image/jpeg", "jpg"


def upload_photo_to_cloud_sync(file_bytes: bytes, filename: str, content_type: str = "image/jpeg") -> tuple[str | None, str]:
    """
    Synchroniczny zapis zdjęcia wykonanego podczas nagrywania wideo do Firebase Storage.
    Zwraca (public_url, clean_mime).
    """
    clean_mime = (content_type or "image/jpeg").split(";")[0].strip() or "image/jpeg"
    try:
        bucket = _get_bucket()
        if not bucket:
            print("[Storage Sync] Brak zainicjalizowanego bucketu Firebase Storage dla zdjęcia.")
            return None, clean_mime

        blob_path = f"uploads/photos/{filename}"
        blob = bucket.blob(blob_path)
        blob.upload_from_string(file_bytes, content_type=clean_mime)
        blob.make_public()
        cloud_url = blob.public_url
        print(f"[Storage Sync] Zapisano zdjęcie z nagrania w Firebase Storage: {cloud_url}")
        return cloud_url, clean_mime
    except Exception as e:
        print(f"[Storage Sync] Błąd uploadu zdjęcia do Firebase Storage ({e}).")
        return None, clean_mime


def format_captured_photos_markdown(captured_photos: list) -> str:
    """Buduje sekcję Markdown ze zdjęciami wykonanymi podczas nagrywania wideo."""
    if not captured_photos:
        return ""
    lines = ["### Zdjęcia z nagrania"]
    for idx, item in enumerate(captured_photos, start=1):
        url = (item.get("url") or "").strip()
        if not url:
            continue
        caption = (item.get("caption") or f"Zdjęcie {idx}").strip()
        lines.append(f"![{caption}]({url})")
    return "\n\n".join(lines) if len(lines) > 1 else ""


def upload_media_to_cloud_sync(filepath: str, filename: str, content_type: str) -> tuple[str | None, str]:
    """
    Synchroniczny zapis pliku (wideo/audio) do Firebase Storage PRZED zwróceniem odpowiedzi HTTP 201.
    Eliminuje utratę nagrań wideo na Cloud Run (gdzie dysk kontenera jest ulotny, a zadania w tle mogą zostać zamrożone).
    """
    clean_mime = (content_type or "video/mp4").split(";")[0].strip()
    if not os.path.exists(filepath):
        return None, clean_mime

    try:
        bucket = _get_bucket()
        if not bucket:
            print("[Storage Sync] Brak zainicjalizowanego bucketu Firebase Storage.")
            return None, clean_mime

        blob_path = f"uploads/{filename}"
        blob = bucket.blob(blob_path)
        blob.upload_from_filename(filepath, content_type=clean_mime)
        blob.make_public()
        cloud_url = blob.public_url
        print(f"[Storage Sync] Synchronicznie zapisano {filename} w Firebase Storage: {cloud_url}")
        return cloud_url, clean_mime
    except Exception as e:
        print(f"[Storage Sync] Błąd synchronicznego uploadu do Firebase Storage ({e}).")
        return None, clean_mime


def generate_signed_upload_url(filename: str, content_type: str) -> tuple[str, str, str]:
    """
    Generuje podpisany adres PUT (v4) do bezpośredniego uploadu dużych plików wideo (>20 MB)
    z przeglądarki prosto do Firebase Storage (omija limit 32 MiB Cloud Run HTTP/1.1).
    Zwraca (signed_put_url, public_url, blob_path).
    """
    bucket = _get_bucket()
    if not bucket:
        raise RuntimeError("Firebase Storage bucket nie jest skonfigurowany.")

    clean_mime = (content_type or "video/mp4").split(";")[0].strip()
    blob_path = f"uploads/{filename}"
    blob = bucket.blob(blob_path)
    signed_url = blob.generate_signed_url(
        version="v4",
        expiration=timedelta(minutes=20),
        method="PUT",
        content_type=clean_mime,
    )
    public_url = f"https://storage.googleapis.com/{bucket.name}/{blob_path}"
    return signed_url, public_url, blob_path


def create_resumable_upload_session_url(
    filename: str,
    content_type: str,
    origin: str | None = None,
) -> tuple[str, str, str]:
    """
    Tworzy sesję GCS Resumable Upload po stronie backendu (z przekazanym Origin dla CORS),
    dzięki czemu przeglądarka mobilna (iOS/Android) może wysyłać duże pliki wideo w małych
    paczkach po 4 MB (PUT z Content-Range) bez 90-sekundowego timeoutu pojedynczego żądania.
    Zwraca (resumable_session_url, public_url, blob_path).
    """
    bucket = _get_bucket()
    if not bucket:
        raise RuntimeError("Firebase Storage bucket nie jest skonfigurowany.")

    clean_mime = (content_type or "video/mp4").split(";")[0].strip() or "video/mp4"
    blob_path = f"uploads/{filename}"
    blob = bucket.blob(blob_path)
    session_url = blob.create_resumable_upload_session(
        content_type=clean_mime,
        origin=origin if origin else None,
        timeout=30,
    )
    public_url = f"https://storage.googleapis.com/{bucket.name}/{blob_path}"
    return session_url, public_url, blob_path


def finalize_cloud_upload(blob_path: str, local_filename: str) -> tuple[str, str, bytes]:
    """
    Upublicznia plik wrzucony bezpośrednio przez Signed URL i pobiera go lokalnie do analizy AI.
    Zwraca (public_url, filepath, file_bytes).
    """
    bucket = _get_bucket()
    if not bucket:
        raise RuntimeError("Firebase Storage bucket nie jest skonfigurowany.")

    blob = bucket.blob(blob_path)
    if not blob.exists():
        raise FileNotFoundError(f"Plik {blob_path} nie został jeszcze przesłany do Firebase Storage.")

    blob.make_public()
    os.makedirs("uploads", exist_ok=True)
    filepath = os.path.join("uploads", local_filename)
    blob.download_to_filename(filepath)
    with open(filepath, "rb") as f:
        file_bytes = f.read()
    return blob.public_url, filepath, file_bytes


def make_blob_public_only(blob_path: str) -> str:
    """
    Upublicznia plik wideo wysłany bezpośrednio przez Signed PUT URL bez pobierania go na Cloud Run
    (idealne dla długich archiwalnych nagrań wideo z sesji Gemini Live).
    """
    bucket = _get_bucket()
    if not bucket:
        raise RuntimeError("Firebase Storage bucket nie jest skonfigurowany.")
    blob = bucket.blob(blob_path)
    if not blob.exists():
        raise FileNotFoundError(f"Plik {blob_path} nie został znaleziony w Firebase Storage.")
    blob.make_public()
    return blob.public_url


def upload_source_file_sync(
    file_bytes: bytes,
    filename: str,
    content_type: str = "application/octet-stream",
) -> tuple[str | None, str, str]:
    """
    Synchroniczny zapis pliku źródłowego (PDF, DOCX, zdjęcie, TXT) do Firebase Storage.
    Zwraca (public_url, clean_mime, blob_path).
    """
    clean_mime = (content_type or "application/octet-stream").split(";")[0].strip() or "application/octet-stream"
    blob_path = f"uploads/sources/{filename}"
    try:
        bucket = _get_bucket()
        if not bucket:
            print("[Storage Sync] Brak zainicjalizowanego bucketu Firebase Storage dla pliku źródłowego.")
            return None, clean_mime, blob_path

        blob = bucket.blob(blob_path)
        blob.upload_from_string(file_bytes, content_type=clean_mime)
        blob.make_public()
        cloud_url = blob.public_url
        print(f"[Storage Sync] Zapisano plik źródłowy w Firebase Storage: {cloud_url}")
        return cloud_url, clean_mime, blob_path
    except Exception as e:
        print(f"[Storage Sync] Błąd uploadu pliku źródłowego do Firebase Storage ({e}).")
        return None, clean_mime, blob_path


def generate_signed_source_upload_url(filename: str, content_type: str) -> tuple[str, str, str]:
    """
    Generuje podpisany URL PUT (v4) do bezpośredniego uploadu dużych plików źródłowych (>20 MB, np. projekty PDF).
    Zwraca (signed_put_url, public_url, blob_path).
    """
    bucket = _get_bucket()
    if not bucket:
        raise RuntimeError("Firebase Storage bucket nie jest skonfigurowany.")

    clean_mime = (content_type or "application/pdf").split(";")[0].strip() or "application/pdf"
    blob_path = f"uploads/sources/{filename}"
    blob = bucket.blob(blob_path)
    signed_url = blob.generate_signed_url(
        version="v4",
        expiration=timedelta(minutes=20),
        method="PUT",
        content_type=clean_mime,
    )
    public_url = f"https://storage.googleapis.com/{bucket.name}/{blob_path}"
    return signed_url, public_url, blob_path


def download_source_bytes(blob_path: str | None = None, fallback_url: str | None = None) -> bytes | None:
    """
    Pobiera binarną zawartość pliku źródłowego z Firebase Storage (lub lokalnego /uploads / URL)
    na potrzeby multimodalnej analizy przez Google Gemini.
    """
    if blob_path:
        try:
            bucket = _get_bucket()
            if bucket:
                blob = bucket.blob(blob_path)
                if blob.exists():
                    return blob.download_as_bytes()
        except Exception as e:
            print(f"[Storage] Błąd pobierania bloba {blob_path}: {e}")

    if fallback_url:
        if fallback_url.startswith("/uploads/"):
            local_path = "." + fallback_url
            if os.path.exists(local_path):
                with open(local_path, "rb") as f:
                    return f.read()
        elif fallback_url.startswith("http"):
            try:
                import urllib.request
                with urllib.request.urlopen(fallback_url, timeout=30) as resp:
                    return resp.read()
            except Exception as e:
                print(f"[Storage] Błąd pobierania URL {fallback_url}: {e}")
    return None


def delete_blob_if_exists(blob_path: str | None) -> None:
    """Usuwa plik z Firebase Storage, jeśli istnieje."""
    if not blob_path:
        return
    try:
        bucket = _get_bucket()
        if not bucket:
            return
        blob = bucket.blob(blob_path)
        if blob.exists():
            blob.delete()
            print(f"[Storage] Usunięto blob: {blob_path}")
    except Exception as e:
        print(f"[Storage] Nie udało się usunąć bloba {blob_path}: {e}")


def sync_media_to_cloud_bg(
    note_id: str,
    uid: str,
    filepath: str,
    filename: str,
    content_type: str,
    db,
    already_cloud_url: str | None = None,
):
    """
    Zadanie wykonywane w tle (BackgroundTasks):
    1. Jeśli plik nie ma jeszcze trwałego URL-a w chmurze, wysyła go do Firebase Storage.
    2. Jeśli plik nie jest w uniwersalnym formacie (.mp4 dla wideo / .mp3 dla audio), konwertuje go przez ffmpeg
       dla pełnej zgodności z iOS Safari/Chrome i podmienia URL w Firestore.
    """
    if not os.path.exists(filepath):
        return

    cloud_url = None
    updated_media_type = None
    clean_mime = (content_type or "audio/webm").split(";")[0].strip()

    needs_audio_conv = clean_mime.startswith("audio") and not filename.lower().endswith(".mp3")
    needs_video_conv = clean_mime.startswith("video") and not filename.lower().endswith(".mp4")

    # Jeśli plik jest już w trwałym Firebase Storage i w uniwersalnym formacie, nie trzeba go wysyłać ponownie
    if already_cloud_url and already_cloud_url.startswith("http") and not needs_audio_conv and not needs_video_conv:
        print(f"[Storage Sync BG] Plik {filename} jest już trwale zapisany w chmurze ({already_cloud_url}). Pomijam ponowny upload.")
        return

    # 0. Konwersja do uniwersalnego formatu (MP3 dla audio, MP4 dla wideo) kompatybilnego z Safari/iOS/Chrome
    upload_path = filepath
    upload_filename = filename
    upload_mime = clean_mime
    base_name = filename.rsplit(".", 1)[0] if "." in filename else filename
    converted_tmp = None

    try:
        if needs_audio_conv:
            converted_tmp = filepath + ".universal.mp3"
            subprocess.run(
                ["ffmpeg", "-y", "-i", filepath, "-vn", "-ac", "1", "-ar", "24000", "-acodec", "libmp3lame", "-ab", "64k", converted_tmp],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True
            )
            if os.path.exists(converted_tmp):
                upload_path = converted_tmp
                upload_filename = f"{base_name}.mp3"
                upload_mime = "audio/mp3"
                updated_media_type = "audio/mp3"
        elif needs_video_conv:
            converted_tmp = filepath + ".universal.mp4"
            subprocess.run(
                [
                    "ffmpeg", "-y", "-i", filepath,
                    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "28",
                    "-c:a", "aac", "-b:a", "64k", "-ac", "1",
                    "-movflags", "+faststart", converted_tmp
                ],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True
            )
            if os.path.exists(converted_tmp):
                upload_path = converted_tmp
                upload_filename = f"{base_name}.mp4"
                upload_mime = "video/mp4"
                updated_media_type = "video/mp4"
    except Exception as conv_err:
        print(f"[Storage Sync BG] Ostrzeżenie konwersji uniwersalnej ({conv_err}), pozostawiono oryginał.")
        converted_tmp = None
        if already_cloud_url and already_cloud_url.startswith("http"):
            return

    try:
        # 1. Wrzucenie do Firebase Storage Bucket
        bucket = _get_bucket()
        if bucket:
            try:
                blob_path = f"uploads/{upload_filename}"
                blob = bucket.blob(blob_path)
                blob.upload_from_filename(upload_path, content_type=upload_mime)
                blob.make_public()
                cloud_url = blob.public_url
                print(f"[Storage Sync BG] Pomyślnie wysłano plik {upload_filename} do Firebase Storage: {cloud_url}")
            except Exception as e:
                print(f"[Storage Sync BG] Pominięto Firebase Storage ({e}), użycie Data URL.")

        # 2. Fallback do Data URL (gdyby Storage był niedostępny)
        max_raw_bytes = 720 * 1024
        if not cloud_url and not already_cloud_url:
            if os.path.exists(upload_path) and os.path.getsize(upload_path) <= max_raw_bytes:
                with open(upload_path, "rb") as f:
                    file_bytes = f.read()
                b64_str = base64.b64encode(file_bytes).decode("utf-8")
                cloud_url = f"data:{upload_mime};base64,{b64_str}"
                print(f"[Storage Sync BG] Przekonwertowano plik {upload_filename} do Base64 Data URL.")
    finally:
        if converted_tmp and os.path.exists(converted_tmp):
            os.remove(converted_tmp)

    # 3. Zaktualizuj pole media_url notatki w bazie danych (Firestore / Mock DB)
    if cloud_url and db:
        try:
            doc_ref = db.collection("users").document(uid).collection("notes").document(note_id)
            upd = {"media_url": cloud_url}
            if updated_media_type:
                upd["media_type"] = updated_media_type
            doc_ref.update(upd)
            print(f"[Storage Sync BG] Zaktualizowano notatkę {note_id} o trwały media_url w bazie.")
        except Exception as e:
            print(f"[Storage Sync BG] Błąd aktualizacji notatki w bazie: {e}")


def process_media_and_cloud_sync_bg(
    note_id: str,
    uid: str,
    filepath: str,
    filename: str,
    file_bytes: bytes,
    content_type: str,
    is_video: bool,
    db,
    user_timezone: str = "Europe/Warsaw",
    already_cloud_url: str | None = None,
    quick_voice: bool = False,
):
    """
    Pełne przetwarzanie w tle (BackgroundTasks):
    1. Przeprowadza transkrypcję i analizę AI z uwzględnieniem strefy czasowej użytkownika.
    2. Aktualizuje tytuł i treść notatki w chmurze Firestore.
    3. Jeśli wymagane, konwertuje i aktualizuje plik w Firebase Storage (oryginał jest już w chmurze).
    """
    from src.services.ai_service import analyze_audio_note, analyze_video_note
    from src.crud import get_user_teams

    # 0. Przygotowanie kontekstu współpracowników
    team_members = []
    if db:
        try:
            teams = get_user_teams(db, uid)
            members_set = set()
            for t in teams:
                owner = t.get("owner_id")
                if owner:
                    members_set.add(owner)
                for member in t.get("member_ids", []):
                    members_set.add(member)
            team_members = list(members_set)
        except Exception as e:
            print(f"[BG Process] Błąd pobierania członków zespołu: {e}")

    # 0b. Kontekst załączników / plików źródłowych notatki (jeśli użytkownik je dołączył)
    sources_context = ""
    if db:
        try:
            from src.routers.sources import build_sources_text_context
            sources_context = build_sources_text_context(db, uid, note_id) or ""
        except Exception as e:
            print(f"[BG Process] Ostrzeżenie przy wczytywaniu załączników: {e}")

    # 1. Analiza AI w tle
    try:
        if is_video:
            ai_result = analyze_video_note(
                file_bytes,
                content_type,
                user_timezone=user_timezone,
                team_members=team_members,
                sources_context=sources_context,
            )
        else:
            ai_result = analyze_audio_note(
                file_bytes,
                content_type,
                user_timezone=user_timezone,
                team_members=team_members,
                quick_voice=quick_voice,
                sources_context=sources_context,
            )

        if ai_result.get("error"):
            raise RuntimeError(ai_result.get("error_message") or ai_result.get("content") or "Błąd analizy AI")

        title = ai_result.get("title") or "Notatka z nagrania"
        content = ai_result.get("content") or "Brak przetworzonej treści."

        if db:
            try:
                doc_ref = db.collection("users").document(uid).collection("notes").document(note_id)
                # Zachowaj zdjęcia wykonane podczas nagrywania wideo (jeśli użytkownik zrobił je równolegle)
                existing_snap = doc_ref.get()
                existing_data = existing_snap.to_dict() if getattr(existing_snap, "exists", False) else {}
                captured_photos = existing_data.get("captured_photos") or []
                if captured_photos:
                    missing_photos = [p for p in captured_photos if (p.get("url") or "") and p["url"] not in content]
                    photos_md = format_captured_photos_markdown(missing_photos)
                    if photos_md:
                        content = f"{content.rstrip()}\n\n{photos_md}"

                update_data = {
                    "title": title,
                    "content": content,
                    "processing_status": "completed"
                }
                if "events" in ai_result:
                    update_data["events"] = ai_result["events"]
                if "raw_transcript" in ai_result:
                    update_data["raw_transcript"] = ai_result["raw_transcript"]
                if "suggested_assignees" in ai_result and ai_result["suggested_assignees"]:
                    update_data["suggested_assignees"] = ai_result["suggested_assignees"]

                doc_ref.update(update_data)
                print(f"[BG Process] Notatka {note_id} pomyślnie zaktualizowana o treść AI: '{title}'")
            except Exception as e:
                print(f"[BG Process Error] Błąd aktualizacji Firestore dla notatki {note_id}: {e}")
    except Exception as e:
        print(f"[BG Process Error] Wyjątek podczas analizy AI mediów: {e}")
        if db:
            try:
                doc_ref = db.collection("users").document(uid).collection("notes").document(note_id)
                existing_snap = doc_ref.get()
                existing_data = existing_snap.to_dict() if getattr(existing_snap, "exists", False) else {}
                captured_photos = existing_data.get("captured_photos") or []
                err_content = f"Błąd syntezy AI ({str(e)}). Surowe nagranie zostało zapisane. Kliknij 'Ponów analizę', aby spróbować ponownie."
                photos_md = format_captured_photos_markdown(captured_photos)
                if photos_md:
                    err_content = f"{err_content}\n\n{photos_md}"
                doc_ref.update({
                    "processing_status": "error_ai",
                    "content": err_content
                })
            except Exception as update_err:
                print(f"[BG Process Error] Błąd zapisu statusu awarii dla notatki {note_id}: {update_err}")

    # 2. Ewentualna konwersja do uniwersalnego formatu i aktualizacja Firebase Storage
    sync_media_to_cloud_bg(
        note_id,
        uid,
        filepath,
        filename,
        content_type,
        db,
        already_cloud_url=already_cloud_url,
    )
