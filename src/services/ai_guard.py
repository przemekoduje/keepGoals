import os
import time
import threading
import datetime
import contextvars
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, Tuple
from fastapi import HTTPException, status
from firebase_admin import firestore

_DEFAULT_ADMIN_EMAILS = {
    "przemek.rakotny@gmail.com",
    "przemokoduje@gmail.com",
}

_DEFAULT_CONFIG: Dict[str, Any] = {
    "ai_enabled": True,
    "global_daily_limit": 300,
    "user_daily_limit": 40,
    "user_daily_image_limit": 5,
    "user_daily_live_limit": 6,
    "burst_per_minute": 15,
}

ACTIVE_MODELS_CONFIG = [
    {
        "key": "gemini_fast",
        "id": "gemini-flash-lite-latest",
        "name": "Gemini Flash Lite",
        "role": "Notatki głosowe/wideo, czat AI, poranne plany i podsumowania",
    },
    {
        "key": "gemini_flash",
        "id": "gemini-2.5-flash",
        "name": "Gemini 2.5 Flash",
        "role": "Generowanie protokołów, analiza źródeł PDF/zdjęć i rzutów 2D JSON",
    },
    {
        "key": "gemini_image",
        "id": "gemini-3.1-flash-image",
        "name": "Gemini 3.1 Flash Image (Nano Banana)",
        "role": "Wizualizacje marketingowe rzutów mieszkań 2D/3D",
    },
    {
        "key": "gemini_live",
        "id": "gemini-4-live",
        "name": "Gemini 4 Live",
        "role": "Inspektor wideo/audio na żywo (WebSocket Live)",
    },
]

_LOCK = threading.Lock()
_BURST_BUCKETS: Dict[str, list[float]] = {}
_CONFIG_CACHE: Tuple[float, Dict[str, Any]] | None = None
_USAGE_EXECUTOR = ThreadPoolExecutor(max_workers=4)
_CURRENT_AI_CTX: contextvars.ContextVar[Dict[str, Any] | None] = contextvars.ContextVar(
    "keepgoals_ai_ctx", default=None
)


def is_admin_email(email: str | None) -> bool:
    clean = (email or "").strip().lower()
    if not clean:
        return False
    extra = {
        e.strip().lower()
        for e in os.getenv("ADMIN_EMAILS", "").split(",")
        if e.strip()
    }
    return clean in (_DEFAULT_ADMIN_EMAILS | extra)


def invalidate_ai_guard_cache() -> None:
    global _CONFIG_CACHE
    with _LOCK:
        _CONFIG_CACHE = None


def estimate_gemini_cost_usd(
    model: str,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    quantity: float = 0.0,
) -> float:
    m = (model or "").lower()
    if "image" in m:
        # Gemini Flash Image generation (~$0.039 / rendered image)
        base = max(1, int(quantity or 1)) * 0.039
        tok_cost = (prompt_tokens * 0.0000003) + (completion_tokens * 0.0000025)
        return round(base + tok_cost, 6)
    if "live" in m or "audio" in m or "native" in m:
        if prompt_tokens > 0 or completion_tokens > 0:
            return round((prompt_tokens * 0.000003) + (completion_tokens * 0.000012), 6)
        if quantity > 0:
            return round(float(quantity) * 0.00045, 6)
        return 0.0
    if "pro" in m or "hydrogen" in m:
        return round((prompt_tokens * 0.00000125) + (completion_tokens * 0.00001), 6)
    if "2.5-flash" in m and "lite" not in m:
        return round((prompt_tokens * 0.0000003) + (completion_tokens * 0.0000025), 6)
    # Flash Lite / default
    return round((prompt_tokens * 0.0000001) + (completion_tokens * 0.0000004), 6)


def log_api_usage(
    db: Any,
    user_email: str,
    uid: str,
    feature: str,
    model: str,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    quantity: float = 0.0,
) -> None:
    if db is None:
        return
    clean_email = (user_email or "").strip().lower() or uid or "unknown"
    p_tok = max(0, int(prompt_tokens or 0))
    c_tok = max(0, int(completion_tokens or 0))
    cost_usd = estimate_gemini_cost_usd(model, p_tok, c_tok, quantity)
    cost_pln = round(cost_usd * 4.0, 6)

    usage_doc = {
        "uid": uid or "",
        "user_email": clean_email,
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "service": "google_gemini",
        "feature": feature or "generic",
        "model": model or "gemini-flash-lite-latest",
        "prompt_tokens": p_tok,
        "completion_tokens": c_tok,
        "total_tokens": p_tok + c_tok,
        "quantity": float(quantity or 0.0),
        "cost_usd": cost_usd,
        "cost_pln": cost_pln,
    }

    def _persist():
        try:
            db.collection("api_usage").add(usage_doc)
        except Exception as e:
            print(f"[AI_USAGE] Błąd zapisu api_usage: {e}")

    _USAGE_EXECUTOR.submit(_persist)


def record_gemini_usage(
    model: str,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    quantity: float = 0.0,
    feature_override: str | None = None,
) -> None:
    ctx = _CURRENT_AI_CTX.get()
    if not ctx:
        return
    log_api_usage(
        db=ctx.get("db"),
        user_email=ctx.get("email", ""),
        uid=ctx.get("uid", ""),
        feature=feature_override or ctx.get("feature", "generic"),
        model=model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        quantity=quantity,
    )


def get_ai_guard_config(db: Any, force_refresh: bool = False) -> Dict[str, Any]:
    global _CONFIG_CACHE
    now = time.time()
    with _LOCK:
        if not force_refresh and _CONFIG_CACHE and _CONFIG_CACHE[0] > now:
            return dict(_CONFIG_CACHE[1])

    cfg = dict(_DEFAULT_CONFIG)
    try:
        if db is not None:
            snap = db.collection("system_config").document("ai_guard").get()
            if getattr(snap, "exists", False):
                data = snap.to_dict() or {}
                cfg["ai_enabled"] = data.get("ai_enabled", True) is not False
                for key in (
                    "global_daily_limit",
                    "user_daily_limit",
                    "user_daily_image_limit",
                    "user_daily_live_limit",
                    "burst_per_minute",
                ):
                    val = data.get(key)
                    if isinstance(val, (int, float)) and val >= 0:
                        cfg[key] = int(val)
    except Exception as e:
        print(f"[AI_GUARD] Błąd odczytu konfiguracji z Firestore (używam bezpiecznych domyślnych): {e}")

    with _LOCK:
        _CONFIG_CACHE = (now + 30.0, cfg)
    return dict(cfg)


def _check_burst(key: str, max_calls: int, window_seconds: int = 60) -> Tuple[bool, int]:
    now = time.time()
    cutoff = now - window_seconds
    with _LOCK:
        if len(_BURST_BUCKETS) > 5000:
            _BURST_BUCKETS.clear()
        stamps = [t for t in _BURST_BUCKETS.get(key, []) if t > cutoff]
        if len(stamps) >= max_calls:
            retry_after = max(1, int(stamps[0] + window_seconds - now) + 1)
            _BURST_BUCKETS[key] = stamps
            return False, retry_after
        stamps.append(now)
        _BURST_BUCKETS[key] = stamps
        return True, 0


def _today_key() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")


def enforce_ai_quota(
    db: Any,
    user: Dict[str, Any],
    category: str = "llm",
    feature: str = "generic",
) -> None:
    """
    Centralna bramka bezpieczeństwa przed każdym płatnym wywołaniem Gemini AI w KeepGoals.
    Ustawia również kontekst bieżącego użytkownika dla automatycznego logowania tokenów i kosztów USD/PLN.
    """
    uid = str(user.get("uid") or "").strip()
    email = str(user.get("email") or "").strip().lower()
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"error_code": "MISSING_UID", "message": "Wymagane zalogowanie."},
        )

    admin = is_admin_email(email)
    cfg = get_ai_guard_config(db)

    if not cfg.get("ai_enabled", True) and not admin:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "error_code": "AI_DISABLED",
                "message": "Funkcje AI są chwilowo wstrzymane przez administratora. Spróbuj później.",
            },
        )

    burst_max = 120 if admin else max(1, int(cfg.get("burst_per_minute", 15)))
    if category == "image" and not admin:
        burst_max = min(burst_max, 5)
    elif category == "live" and not admin:
        burst_max = min(burst_max, 5)

    ok_burst, retry = _check_burst(f"{uid}:{category}", burst_max, 60)
    if not ok_burst:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={
                "error_code": "AI_BURST_LIMIT",
                "message": f"Zbyt wiele zapytań AI w krótkim czasie. Odczekaj {retry} s.",
            },
        )

    if db is not None:
        today = _today_key()
        global_ref = db.collection("ai_usage_daily").document(today)
        user_usage_ref = global_ref.collection("users").document(uid)

        if not admin:
            try:
                profile_snap = db.collection("users").document(uid).get()
                if getattr(profile_snap, "exists", False):
                    profile_data = profile_snap.to_dict() or {}
                    if profile_data.get("ai_blocked") is True:
                        raise HTTPException(
                            status_code=status.HTTP_403_FORBIDDEN,
                            detail={
                                "error_code": "AI_USER_BLOCKED",
                                "message": "Dostęp do funkcji AI dla tego konta został zablokowany przez administratora.",
                            },
                        )

                global_snap = global_ref.get()
                global_data = global_snap.to_dict() if getattr(global_snap, "exists", False) else {}
                global_calls = int((global_data or {}).get("total_calls", 0) or 0)
                global_cap = int(cfg.get("global_daily_limit", 300))
                if global_cap > 0 and global_calls >= global_cap:
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail={
                            "error_code": "AI_GLOBAL_CAP",
                            "message": "Osiągnięto dzienny limit bezpieczeństwa AI platformy. Spróbuj jutro.",
                        },
                    )

                user_snap = user_usage_ref.get()
                user_data = user_snap.to_dict() if getattr(user_snap, "exists", False) else {}
                user_data = user_data or {}

                if category == "image":
                    cat_used = int(user_data.get("image_calls", 0) or 0)
                    cat_cap = int(cfg.get("user_daily_image_limit", 5))
                    if cat_cap > 0 and cat_used >= cat_cap:
                        raise HTTPException(
                            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail={
                                "error_code": "AI_IMAGE_DAILY_LIMIT",
                                "message": f"Wykorzystano dzienny limit generowania wizualizacji AI ({cat_cap}/dzień).",
                            },
                        )
                elif category == "live":
                    cat_used = int(user_data.get("live_calls", 0) or 0)
                    cat_cap = int(cfg.get("user_daily_live_limit", 6))
                    if cat_cap > 0 and cat_used >= cat_cap:
                        raise HTTPException(
                            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail={
                                "error_code": "AI_LIVE_DAILY_LIMIT",
                                "message": f"Wykorzystano dzienny limit sesji Gemini Live ({cat_cap}/dzień).",
                            },
                        )

                user_total = int(user_data.get("total_calls", 0) or 0)
                user_cap = int(cfg.get("user_daily_limit", 40))
                if user_cap > 0 and user_total >= user_cap:
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail={
                            "error_code": "AI_USER_DAILY_LIMIT",
                            "message": f"Wykorzystano dzienny limit analiz AI ({user_cap}/dzień). Limit odnowi się jutro.",
                        },
                    )
            except HTTPException:
                raise
            except Exception as e:
                print(f"[AI_GUARD] Błąd weryfikacji limitu Firestore: {e}")

        try:
            now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
            cat_field = f"{category}_calls"
            if hasattr(firestore, "Increment"):
                global_ref.set(
                    {
                        "date": today,
                        "total_calls": firestore.Increment(1),
                        cat_field: firestore.Increment(1),
                        "updated_at": now_iso,
                    },
                    merge=True,
                )
                user_usage_ref.set(
                    {
                        "uid": uid,
                        "email": email,
                        "is_admin": admin,
                        "total_calls": firestore.Increment(1),
                        cat_field: firestore.Increment(1),
                        f"features.{feature}": firestore.Increment(1),
                        "updated_at": now_iso,
                    },
                    merge=True,
                )
        except Exception as e:
            print(f"[AI_GUARD] Błąd zapisu licznika zużycia AI: {e}")

    # Set active request context so low-level Gemini callers automatically record exact token usage
    _CURRENT_AI_CTX.set({"db": db, "uid": uid, "email": email, "feature": feature})
