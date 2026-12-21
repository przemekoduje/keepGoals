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
