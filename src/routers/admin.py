import datetime
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from src.auth import verify_token
from src.database import get_db
from src.services.ai_guard import (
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
