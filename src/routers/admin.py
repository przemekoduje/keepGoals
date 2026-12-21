import datetime
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from firebase_admin import auth as fb_auth
from pydantic import BaseModel
from src.auth import verify_token
from src.database import get_db
from src.services.ai_guard import (
    ACTIVE_MODELS_CONFIG,
    get_ai_guard_config,
    invalidate_ai_guard_cache,
    is_admin_email,
)

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


def _require_admin(user: dict = Depends(verify_token)) -> dict:
    if not is_admin_email(user.get("email")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"error_code": "FORBIDDEN", "message": "Brak uprawnień administratora."},
        )
    return user


class AiGuardUpdateRequest(BaseModel):
    ai_enabled: Optional[bool] = None
    global_daily_limit: Optional[int] = None
    user_daily_limit: Optional[int] = None
    user_daily_image_limit: Optional[int] = None
    user_daily_live_limit: Optional[int] = None
    burst_per_minute: Optional[int] = None


class UserBlockRequest(BaseModel):
    ai_blocked: bool


@router.get("/verify")
def verify_admin_access(user: dict = Depends(verify_token)):
    return {"is_admin": is_admin_email(user.get("email"))}


@router.get("/stats")
def get_admin_stats(
    admin_user: dict = Depends(_require_admin),
    db=Depends(get_db),
):
    """
    Zwraca pełne statystyki panelu administratora KeepGoals (1:1 ze Speakling):
    - zweryfikowane konta użytkowników (Firebase Auth + Firestore users),
    - liczba notatek / projektów per użytkownik,
    - logi zużycia modeli Gemini (api_usage) z tokenami i kosztami USD/PLN,
    - konfiguracja AI Guard (Kill Switch + limity dzienne).
    """
    users_by_uid: Dict[str, Dict[str, Any]] = {}

    # 1. Firebase Auth users
    try:
        page = fb_auth.list_users()
        while page:
            for u in page.users:
                email = (u.email or "").strip().lower()
                if not email:
                    continue
                created_iso = ""
                if u.user_metadata and u.user_metadata.creation_timestamp:
                    created_iso = datetime.datetime.fromtimestamp(
                        u.user_metadata.creation_timestamp / 1000.0,
                        tz=datetime.timezone.utc,
                    ).isoformat()
                users_by_uid[u.uid] = {
                    "uid": u.uid,
                    "email": email,
                    "full_name": u.display_name or "",
                    "created_at": created_iso,
                    "ai_blocked": False,
                    "notes_count": 0,
                    "projects_count": 0,
                }
            page = page.get_next_page()
    except Exception as e:
        print(f"[ADMIN STATS] Błąd list_users Firebase Auth: {e}")

    # 2. Merge Firestore users profiles (ai_blocked, extra profiles)
    try:
        for doc in db.collection("users").stream():
            d = doc.to_dict() or {}
            uid = doc.id
            if uid in users_by_uid:
                users_by_uid[uid]["ai_blocked"] = bool(d.get("ai_blocked", False))
                if d.get("display_name") and not users_by_uid[uid]["full_name"]:
                    users_by_uid[uid]["full_name"] = d.get("display_name")
            else:
                email = (d.get("email") or "").strip().lower()
                if email:
                    users_by_uid[uid] = {
                        "uid": uid,
                        "email": email,
                        "full_name": d.get("display_name") or "",
                        "created_at": str(d.get("created_at") or ""),
                        "ai_blocked": bool(d.get("ai_blocked", False)),
                        "notes_count": 0,
                        "projects_count": 0,
                    }
    except Exception as e:
        print(f"[ADMIN STATS] Błąd odczytu users z Firestore: {e}")

    # 3. Count notes & projects per user
    try:
        for uid, u_obj in users_by_uid.items():
            notes_cnt = sum(1 for _ in db.collection("users").document(uid).collection("notes").select([]).stream())
            proj_cnt = sum(1 for _ in db.collection("users").document(uid).collection("projects").select([]).stream())
            u_obj["notes_count"] = notes_cnt
            u_obj["projects_count"] = proj_cnt
    except Exception as e:
        print(f"[ADMIN STATS] Błąd zliczania notatek/projektów: {e}")

    # 4. Read api_usage logs
    usage_logs: List[Dict[str, Any]] = []
    try:
        for doc in db.collection("api_usage").stream():
            d = doc.to_dict() or {}
            ts = d.get("timestamp")
            if hasattr(ts, "isoformat"):
                ts_str = ts.isoformat()
            else:
                ts_str = str(ts or "")
            usage_logs.append(
                {
                    "id": doc.id,
                    "uid": d.get("uid", ""),
                    "user_email": (d.get("user_email") or "").strip().lower(),
                    "timestamp": ts_str,
                    "service": d.get("service", "google_gemini"),
                    "feature": d.get("feature", "generic"),
                    "model": d.get("model", "gemini-flash-lite-latest"),
                    "prompt_tokens": int(d.get("prompt_tokens", 0) or 0),
                    "completion_tokens": int(d.get("completion_tokens", 0) or 0),
                    "total_tokens": int(d.get("total_tokens", 0) or 0),
                    "quantity": float(d.get("quantity", 0) or 0),
                    "cost_usd": float(d.get("cost_usd", 0) or 0),
                    "cost_pln": float(d.get("cost_pln", 0) or 0),
                }
            )
    except Exception as e:
        print(f"[ADMIN STATS] Błąd odczytu api_usage: {e}")

    # 5. Today's daily AI Guard summary
    cfg = get_ai_guard_config(db, force_refresh=True)
    today = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    today_global_calls = 0
    try:
        gsnap = db.collection("ai_usage_daily").document(today).get()
        if getattr(gsnap, "exists", False):
            today_global_calls = int((gsnap.to_dict() or {}).get("total_calls", 0) or 0)
    except Exception:
        pass

    return {
        "users": list(users_by_uid.values()),
        "usage": usage_logs,
        "active_models": ACTIVE_MODELS_CONFIG,
        "ai_guard": {
            "config": cfg,
            "today": today,
            "today_global_calls": today_global_calls,
        },
    }


@router.get("/ai-guard")
def get_admin_ai_guard_status(
    admin_user: dict = Depends(_require_admin),
    db=Depends(get_db),
):
    cfg = get_ai_guard_config(db, force_refresh=True)
    today = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    today_global_calls = 0
    top_users = []

    try:
        global_ref = db.collection("ai_usage_daily").document(today)
        gsnap = global_ref.get()
        if getattr(gsnap, "exists", False):
            today_global_calls = int((gsnap.to_dict() or {}).get("total_calls", 0) or 0)
        for doc in global_ref.collection("users").stream():
            d = doc.to_dict() or {}
            top_users.append(
                {
                    "uid": d.get("uid", doc.id),
                    "email": d.get("email", ""),
                    "total_calls": int(d.get("total_calls", 0) or 0),
                    "image_calls": int(d.get("image_calls", 0) or 0),
                    "live_calls": int(d.get("live_calls", 0) or 0),
                }
            )
        top_users.sort(key=lambda x: x["total_calls"], reverse=True)
    except Exception as e:
        print(f"[ADMIN AI_GUARD] Błąd odczytu statystyk: {e}")

    return {
        "config": cfg,
        "today": today,
        "today_global_calls": today_global_calls,
        "top_users": top_users[:30],
    }


@router.put("/ai-guard")
def update_admin_ai_guard_config(
    req: AiGuardUpdateRequest,
    admin_user: dict = Depends(_require_admin),
    db=Depends(get_db),
):
    updates = {
        "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "updated_by": admin_user.get("email", "admin"),
    }
    if req.ai_enabled is not None:
        updates["ai_enabled"] = req.ai_enabled
    for field in (
        "global_daily_limit",
        "user_daily_limit",
        "user_daily_image_limit",
        "user_daily_live_limit",
        "burst_per_minute",
    ):
        val = getattr(req, field)
        if val is not None and val >= 0:
            updates[field] = int(val)

    db.collection("system_config").document("ai_guard").set(updates, merge=True)
    invalidate_ai_guard_cache()
    return {"success": True, "config": get_ai_guard_config(db, force_refresh=True)}


@router.put("/users/{target_uid}/ai-block")
def set_user_ai_block(
    target_uid: str,
    req: UserBlockRequest,
    admin_user: dict = Depends(_require_admin),
    db=Depends(get_db),
):
    db.collection("users").document(target_uid).set(
        {
            "ai_blocked": req.ai_blocked,
            "ai_blocked_updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "ai_blocked_by": admin_user.get("email", "admin"),
        },
        merge=True,
    )
    return {"success": True, "uid": target_uid, "ai_blocked": req.ai_blocked}


def _delete_refs_in_batches(db, refs: List[Any]) -> int:
    """Usuwa listę DocumentReference w paczkach po max 450 dokumentów."""
    if not refs:
        return 0
    deleted = 0
    for i in range(0, len(refs), 450):
        batch = db.batch()
        chunk = refs[i : i + 450]
        for ref in chunk:
            batch.delete(ref)
        batch.commit()
        deleted += len(chunk)
    return deleted


def _collect_doc_tree_refs(doc_ref) -> List[Any]:
    """Zbiera referencje do wszystkich dokumentów w podkolekcjach danego dokumentu (bottom-up)."""
    refs: List[Any] = []
    try:
        for subcol in doc_ref.collections():
            for subdoc in subcol.stream():
                refs.extend(_collect_doc_tree_refs(subdoc.reference))
                refs.append(subdoc.reference)
    except Exception as e:
        print(f"[ADMIN DELETE] Błąd przeglądania podkolekcji {doc_ref.path}: {e}")
    return refs


@router.delete("/users/{target_uid}")
def delete_user_account(
    target_uid: str,
    delete_usage_logs: bool = True,
    email: Optional[str] = None,
    admin_user: dict = Depends(_require_admin),
    db=Depends(get_db),
):
    """
    Trwale usuwa konto użytkownika KeepGoals:
    1. Konto w Firebase Authentication (jeśli istnieje),
    2. Dokument users/{uid} oraz wszystkie jego podkolekcje (notes, sources, delegations,
       generated_documents, projects, goals, settings, source_templates),
    3. Członkostwo w kolekcji teams (oraz puste zespoły, których użytkownik był właścicielem),
    4. Opcjonalnie logi kosztów AI w api_usage (domyślnie True) i dzisiejszy licznik ai_usage_daily.
    """
    if target_uid == admin_user.get("uid"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error_code": "CANNOT_DELETE_SELF", "message": "Nie możesz usunąć własnego konta administratora."},
        )

    resolved_email = (email or "").strip().lower()
    auth_user_exists = False

    # 1. Sprawdź użytkownika w Firebase Auth
    try:
        fb_user = fb_auth.get_user(target_uid)
        auth_user_exists = True
        if fb_user.email:
            resolved_email = fb_user.email.strip().lower()
    except fb_auth.UserNotFoundError:
        auth_user_exists = False
    except Exception as e:
        print(f"[ADMIN DELETE] Ostrzeżenie przy pobieraniu usera z Auth ({target_uid}): {e}")

    # 2. Sprawdź e-mail również w Firestore users/{target_uid}
    user_doc_ref = db.collection("users").document(target_uid)
    user_doc_exists = False
    try:
        snap = user_doc_ref.get()
        if getattr(snap, "exists", False):
            user_doc_exists = True
            doc_email = ((snap.to_dict() or {}).get("email") or "").strip().lower()
            if doc_email and not resolved_email:
                resolved_email = doc_email
    except Exception as e:
        print(f"[ADMIN DELETE] Błąd odczytu users/{target_uid}: {e}")

    # Ochrona kont administratorów
    if resolved_email and is_admin_email(resolved_email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error_code": "CANNOT_DELETE_ADMIN", "message": "Nie można usunąć konta administratora."},
        )

    # 3. Usuń z Firebase Authentication
    auth_deleted = False
    if auth_user_exists:
        try:
            fb_auth.delete_user(target_uid)
            auth_deleted = True
        except fb_auth.UserNotFoundError:
            auth_deleted = False
        except Exception as e:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail={"error_code": "AUTH_DELETE_FAILED", "message": f"Błąd usuwania konta z Firebase Auth: {e}"},
            )

    # 4. Rekurencyjnie usuń dokument users/{target_uid} i wszystkie jego podkolekcje
    refs_to_delete = _collect_doc_tree_refs(user_doc_ref)
    if user_doc_exists or refs_to_delete:
        refs_to_delete.append(user_doc_ref)
    firestore_docs_deleted = _delete_refs_in_batches(db, refs_to_delete)

    # 5. Wyczyść członkostwa w zespołach (teams)
    teams_updated = 0
    try:
        for tdoc in db.collection("teams").stream():
            tdata = tdoc.to_dict() or {}
            owner_id = tdata.get("owner_id")
            members = list(tdata.get("member_ids") or [])
            identifiers = {x for x in (target_uid, resolved_email) if x}
            new_members = [m for m in members if str(m).strip().lower() not in identifiers and m != target_uid]

            if owner_id == target_uid:
                if not new_members:
                    tdoc.reference.delete()
                else:
                    tdoc.reference.update({"member_ids": new_members})
                teams_updated += 1
            elif len(new_members) != len(members):
                tdoc.reference.update({"member_ids": new_members})
                teams_updated += 1
    except Exception as e:
        print(f"[ADMIN DELETE] Błąd czyszczenia zespołów dla {target_uid}: {e}")

    # 6. Usuń dzisiejszy licznik AI Guard oraz opcjonalnie logi api_usage
    usage_logs_deleted = 0
    try:
        today = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
        db.collection("ai_usage_daily").document(today).collection("users").document(target_uid).delete()
    except Exception:
        pass

    if delete_usage_logs:
        try:
            usage_refs: Dict[str, Any] = {}
            for doc in db.collection("api_usage").where("uid", "==", target_uid).stream():
                usage_refs[doc.id] = doc.reference
            if resolved_email:
                for doc in db.collection("api_usage").where("user_email", "==", resolved_email).stream():
                    usage_refs[doc.id] = doc.reference
            usage_logs_deleted = _delete_refs_in_batches(db, list(usage_refs.values()))
        except Exception as e:
            print(f"[ADMIN DELETE] Błąd usuwania logów api_usage dla {target_uid}: {e}")

    print(
        f"[ADMIN DELETE] Admin {admin_user.get('email')} usunął użytkownika uid={target_uid} "
        f"email={resolved_email} (auth={auth_deleted}, fs_docs={firestore_docs_deleted}, "
        f"usage_logs={usage_logs_deleted}, teams={teams_updated})"
    )

    return {
        "success": True,
        "uid": target_uid,
        "email": resolved_email,
        "auth_deleted": auth_deleted,
        "firestore_docs_deleted": firestore_docs_deleted,
        "usage_logs_deleted": usage_logs_deleted,
        "teams_updated": teams_updated,
    }
