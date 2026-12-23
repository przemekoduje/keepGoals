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
    # Free Trial (jednorazowy pakiet startowy na konto — NIE odnawia się codziennie)
    "free_lifetime_limit": 10,
    "free_lifetime_image_limit": 1,
    "free_lifetime_live_limit": 1,
    "free_global_daily_limit": 120,
    "free_global_daily_cost_usd": 1.0,
    "require_verified_email_for_free": True,
    # Plan Pro (klienci testowi / abonamentowi — niezależna pula, nie blokowani przez ruch Free)
    "pro_daily_limit": 100,
    "pro_daily_image_limit": 15,
    "pro_daily_live_limit": 15,
    "pro_monthly_cost_cap_usd": 5.0,
    # Globalny bezpiecznik całej platformy (ostatnia linia obrony)
    "global_daily_limit": 1000,
    "global_daily_cost_usd": 10.0,
    # Antyspam minutowy
    "burst_per_minute": 15,
}

_INT_CONFIG_KEYS = (
    "free_lifetime_limit",
    "free_lifetime_image_limit",
    "free_lifetime_live_limit",
    "free_global_daily_limit",
    "pro_daily_limit",
    "pro_daily_image_limit",
    "pro_daily_live_limit",
    "global_daily_limit",
    "burst_per_minute",
)

_FLOAT_CONFIG_KEYS = (
    "free_global_daily_cost_usd",
    "pro_monthly_cost_cap_usd",
    "global_daily_cost_usd",
)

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


def normalize_plan(raw_plan: Any, email: str | None = None) -> str:
    if is_admin_email(email):
        return "admin"
    p = str(raw_plan or "free").strip().lower()
    return "pro" if p == "pro" else "free"


def invalidate_ai_guard_cache() -> None:
    global _CONFIG_CACHE
    with _LOCK:
        _CONFIG_CACHE = None


def _today_key() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")


def _month_key() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m")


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
    plan: str | None = None,
) -> None:
    if db is None:
        return
    clean_email = (user_email or "").strip().lower() or uid or "unknown"
    resolved_plan = normalize_plan(plan, clean_email)
    p_tok = max(0, int(prompt_tokens or 0))
    c_tok = max(0, int(completion_tokens or 0))
    cost_usd = estimate_gemini_cost_usd(model, p_tok, c_tok, quantity)
    cost_pln = round(cost_usd * 4.0, 6)
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    today = _today_key()
    month = _month_key()

    usage_doc = {
        "uid": uid or "",
        "user_email": clean_email,
        "plan": resolved_plan,
        "timestamp": now_iso,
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

        # Atomowa akumulacja kosztów (dziennych i miesięcznych) dla szybkiego sprawdzania limitów USD
        if cost_usd > 0 and hasattr(firestore, "Increment"):
            try:
                daily_update: Dict[str, Any] = {
                    "date": today,
                    "total_cost_usd": firestore.Increment(cost_usd),
                    "updated_at": now_iso,
                }
                if resolved_plan == "free":
                    daily_update["free_cost_usd"] = firestore.Increment(cost_usd)
                elif resolved_plan == "pro":
                    daily_update["pro_cost_usd"] = firestore.Increment(cost_usd)
                else:
                    daily_update["admin_cost_usd"] = firestore.Increment(cost_usd)
                db.collection("ai_usage_daily").document(today).set(daily_update, merge=True)

                if uid:
                    db.collection("ai_usage_monthly").document(month).collection("users").document(uid).set(
                        {
                            "uid": uid,
                            "email": clean_email,
                            "plan": resolved_plan,
                            "month": month,
                            "cost_usd": firestore.Increment(cost_usd),
                            "calls": firestore.Increment(1),
                            "updated_at": now_iso,
                        },
                        merge=True,
                    )
            except Exception as e:
                print(f"[AI_USAGE] Błąd aktualizacji budżetu USD: {e}")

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
        plan=ctx.get("plan"),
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
                if "require_verified_email_for_free" in data:
                    cfg["require_verified_email_for_free"] = bool(data.get("require_verified_email_for_free"))
                for key in _INT_CONFIG_KEYS:
                    val = data.get(key)
                    if isinstance(val, (int, float)) and val >= 0:
                        cfg[key] = int(val)
                for key in _FLOAT_CONFIG_KEYS:
                    val = data.get(key)
                    if isinstance(val, (int, float)) and val >= 0:
                        cfg[key] = round(float(val), 4)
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


def get_user_quota_status(db: Any, user: Dict[str, Any]) -> Dict[str, Any]:
    """Zwraca przejrzysty status planu i pozostałych limitów AI dla zalogowanego użytkownika."""
    uid = str(user.get("uid") or "").strip()
    email = str(user.get("email") or "").strip().lower()
    email_verified = bool(user.get("email_verified", False))
    admin = is_admin_email(email)
    cfg = get_ai_guard_config(db)

    profile: Dict[str, Any] = {}
    daily_user: Dict[str, Any] = {}
    monthly_user: Dict[str, Any] = {}
    today = _today_key()
    month = _month_key()

    if db is not None and uid:
        try:
            psnap = db.collection("users").document(uid).get()
            if getattr(psnap, "exists", False):
                profile = psnap.to_dict() or {}
        except Exception:
            pass
        try:
            dsnap = db.collection("ai_usage_daily").document(today).collection("users").document(uid).get()
            if getattr(dsnap, "exists", False):
                daily_user = dsnap.to_dict() or {}
        except Exception:
            pass
        try:
            msnap = db.collection("ai_usage_monthly").document(month).collection("users").document(uid).get()
            if getattr(msnap, "exists", False):
                monthly_user = msnap.to_dict() or {}
        except Exception:
            pass

    plan = "admin" if admin else normalize_plan(profile.get("plan"), email)
    ai_blocked = False if admin else bool(profile.get("ai_blocked", False))

    custom_cap = profile.get("custom_monthly_cost_cap_usd")
    pro_cap_usd = (
        float(custom_cap)
        if isinstance(custom_cap, (int, float)) and custom_cap >= 0
        else float(cfg.get("pro_monthly_cost_cap_usd", 5.0))
    )

    return {
        "plan": plan,
        "ai_enabled": bool(cfg.get("ai_enabled", True)),
        "ai_blocked": ai_blocked,
        "email_verified": email_verified,
        "require_verified_email_for_free": bool(cfg.get("require_verified_email_for_free", True)),
        "today": today,
        "month": month,
        "free_trial": {
            "calls_used": int(profile.get("trial_used_calls", 0) or 0),
            "calls_limit": int(cfg.get("free_lifetime_limit", 10)),
            "image_used": int(profile.get("trial_used_image_calls", 0) or 0),
            "image_limit": int(cfg.get("free_lifetime_image_limit", 1)),
            "live_used": int(profile.get("trial_used_live_calls", 0) or 0),
            "live_limit": int(cfg.get("free_lifetime_live_limit", 1)),
        },
        "pro_limits": {
            "daily_calls_used": int(daily_user.get("total_calls", 0) or 0),
            "daily_calls_limit": int(cfg.get("pro_daily_limit", 100)),
            "daily_image_used": int(daily_user.get("image_calls", 0) or 0),
            "daily_image_limit": int(cfg.get("pro_daily_image_limit", 15)),
            "daily_live_used": int(daily_user.get("live_calls", 0) or 0),
            "daily_live_limit": int(cfg.get("pro_daily_live_limit", 15)),
            "monthly_cost_usd": round(float(monthly_user.get("cost_usd", 0.0) or 0.0), 4),
            "monthly_cost_pln": round(float(monthly_user.get("cost_usd", 0.0) or 0.0) * 4.0, 2),
            "monthly_cost_cap_usd": round(pro_cap_usd, 2),
            "monthly_cost_cap_pln": round(pro_cap_usd * 4.0, 2),
        },
    }


def enforce_ai_quota(
    db: Any,
    user: Dict[str, Any],
    category: str = "llm",
    feature: str = "generic",
) -> None:
    """
    Centralna bramka bezpieczeństwa przed każdym płatnym wywołaniem Gemini AI w KeepGoals:
    - Rozdziela konta Free (jednorazowy pakiet startowy + osobna pula dzienna USD)
      od klientów Pro (wysokie limity dzienne + miesięczny sufit kosztowy USD, niezależni od ruchu Free),
    - Weryfikuje potwierdzony adres e-mail dla kont Free (ochrona przed multikontami),
    - Ustawia kontekst bieżącego użytkownika dla automatycznego logowania tokenów i kosztów USD/PLN.
    """
    uid = str(user.get("uid") or "").strip()
    email = str(user.get("email") or "").strip().lower()
    email_verified = bool(user.get("email_verified", False))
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
    if category in ("image", "live") and not admin:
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

    plan = "admin" if admin else "free"

    if db is not None:
        today = _today_key()
        month = _month_key()
        user_profile_ref = db.collection("users").document(uid)
        global_ref = db.collection("ai_usage_daily").document(today)
        user_usage_ref = global_ref.collection("users").document(uid)
        monthly_user_ref = db.collection("ai_usage_monthly").document(month).collection("users").document(uid)

        if not admin:
            try:
                profile_snap = user_profile_ref.get()
                profile_data = profile_snap.to_dict() if getattr(profile_snap, "exists", False) else {}
                profile_data = profile_data or {}

                if profile_data.get("ai_blocked") is True:
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail={
                            "error_code": "AI_USER_BLOCKED",
                            "message": "Dostęp do funkcji AI dla tego konta został zablokowany przez administratora.",
                        },
                    )

                plan = normalize_plan(profile_data.get("plan"), email)

                global_snap = global_ref.get()
                global_data = global_snap.to_dict() if getattr(global_snap, "exists", False) else {}
                global_data = global_data or {}

                # Ostatnia linia obrony: twardy bezpiecznik całej platformy
                global_calls = int(global_data.get("total_calls", 0) or 0)
                global_cap = int(cfg.get("global_daily_limit", 1000))
                if global_cap > 0 and global_calls >= global_cap:
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail={
                            "error_code": "AI_GLOBAL_CAP",
                            "message": "Osiągnięto dzienny limit bezpieczeństwa AI platformy. Spróbuj jutro.",
                        },
                    )

                global_cost_usd = float(global_data.get("total_cost_usd", 0.0) or 0.0)
                global_cost_cap = float(cfg.get("global_daily_cost_usd", 10.0))
                if global_cost_cap > 0 and global_cost_usd >= global_cost_cap:
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail={
                            "error_code": "AI_GLOBAL_COST_CAP",
                            "message": "Osiągnięto dzienny bezpiecznik budżetowy AI platformy. Spróbuj jutro.",
                        },
                    )

                if plan == "free":
                    # 1. Antymultikonto: potwierdzony e-mail dla kont Free
                    if cfg.get("require_verified_email_for_free", True) and not email_verified:
                        raise HTTPException(
                            status_code=status.HTTP_403_FORBIDDEN,
                            detail={
                                "error_code": "EMAIL_NOT_VERIFIED",
                                "message": "Potwierdź adres e-mail (lub zaloguj się przez Google/Facebook), aby skorzystać z darmowego pakietu startowego AI.",
                            },
                        )

                    # 2. Osobna pula dzienna dla kont Free (nie wpływa na klientów Pro!)
                    free_calls_today = int(global_data.get("free_calls", 0) or 0)
                    free_daily_cap = int(cfg.get("free_global_daily_limit", 120))
                    if free_daily_cap > 0 and free_calls_today >= free_daily_cap:
                        raise HTTPException(
                            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail={
                                "error_code": "AI_FREE_POOL_EXHAUSTED",
                                "message": "Dzienny limit bezpłatnych testów AI został wyczerpany. Spróbuj jutro lub przejdź na Plan Pro.",
                            },
                        )

                    free_cost_today = float(global_data.get("free_cost_usd", 0.0) or 0.0)
                    free_cost_cap = float(cfg.get("free_global_daily_cost_usd", 1.0))
                    if free_cost_cap > 0 and free_cost_today >= free_cost_cap:
                        raise HTTPException(
                            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail={
                                "error_code": "AI_FREE_COST_POOL_EXHAUSTED",
                                "message": "Dzienny budżet darmowych testów AI został wyczerpany. Spróbuj jutro lub aktywuj Plan Pro.",
                            },
                        )

                    # 3. Jednorazowy pakiet startowy (Lifetime Trial) per użytkownik
                    trial_calls = int(profile_data.get("trial_used_calls", 0) or 0)
                    trial_cap = int(cfg.get("free_lifetime_limit", 10))
                    if trial_cap <= 0 or trial_calls >= trial_cap:
                        raise HTTPException(
                            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail={
                                "error_code": "AI_FREE_TRIAL_EXHAUSTED",
                                "message": f"Wykorzystano darmowy pakiet startowy AI ({trial_calls}/{trial_cap} analiz). Twoje notatki pozostają dostępne — aktywuj Plan Pro, aby kontynuować.",
                            },
                        )

                    if category == "image":
                        trial_img = int(profile_data.get("trial_used_image_calls", 0) or 0)
                        trial_img_cap = int(cfg.get("free_lifetime_image_limit", 1))
                        if trial_img_cap <= 0 or trial_img >= trial_img_cap:
                            raise HTTPException(
                                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                                detail={
                                    "error_code": "AI_FREE_TRIAL_IMAGE_EXHAUSTED",
                                    "message": f"Wykorzystano darmowy limit wizualizacji AI w pakiecie startowym ({trial_img}/{trial_img_cap}). Aktywuj Plan Pro, aby generować więcej wizualizacji.",
                                },
                            )
                    elif category == "live":
                        trial_live = int(profile_data.get("trial_used_live_calls", 0) or 0)
                        trial_live_cap = int(cfg.get("free_lifetime_live_limit", 1))
                        if trial_live_cap <= 0 or trial_live >= trial_live_cap:
                            raise HTTPException(
                                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                                detail={
                                    "error_code": "AI_FREE_TRIAL_LIVE_EXHAUSTED",
                                    "message": f"Wykorzystano darmową próbę inspektora Live w pakiecie startowym ({trial_live}/{trial_live_cap}). Aktywuj Plan Pro, aby korzystać z Live bez przeszkód.",
                                },
                            )
                else:
                    # Plan PRO: niezależny od puli Free, chroniony limitami dziennymi i miesięcznym budżetem USD
                    monthly_snap = monthly_user_ref.get()
                    monthly_data = monthly_snap.to_dict() if getattr(monthly_snap, "exists", False) else {}
                    month_cost_usd = float((monthly_data or {}).get("cost_usd", 0.0) or 0.0)

                    custom_cap = profile_data.get("custom_monthly_cost_cap_usd")
                    pro_cost_cap = (
                        float(custom_cap)
                        if isinstance(custom_cap, (int, float)) and custom_cap >= 0
                        else float(cfg.get("pro_monthly_cost_cap_usd", 5.0))
                    )
                    if pro_cost_cap > 0 and month_cost_usd >= pro_cost_cap:
                        raise HTTPException(
                            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail={
                                "error_code": "AI_PRO_MONTHLY_COST_CAP",
                                "message": f"Osiągnięto miesięczny budżet AI dla planu Pro ({pro_cost_cap * 4:.0f} PLN/mies.). Skontaktuj się z administratorem, aby go podnieść.",
                            },
                        )

                    user_snap = user_usage_ref.get()
                    user_data = user_snap.to_dict() if getattr(user_snap, "exists", False) else {}
                    user_data = user_data or {}

                    if category == "image":
                        cat_used = int(user_data.get("image_calls", 0) or 0)
                        cat_cap = int(cfg.get("pro_daily_image_limit", 15))
                        if cat_cap > 0 and cat_used >= cat_cap:
                            raise HTTPException(
                                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                                detail={
                                    "error_code": "AI_IMAGE_DAILY_LIMIT",
                                    "message": f"Wykorzystano dzienny limit wizualizacji AI w planie Pro ({cat_cap}/dzień).",
                                },
                            )
                    elif category == "live":
                        cat_used = int(user_data.get("live_calls", 0) or 0)
                        cat_cap = int(cfg.get("pro_daily_live_limit", 15))
                        if cat_cap > 0 and cat_used >= cat_cap:
                            raise HTTPException(
                                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                                detail={
                                    "error_code": "AI_LIVE_DAILY_LIMIT",
                                    "message": f"Wykorzystano dzienny limit sesji Gemini Live w planie Pro ({cat_cap}/dzień).",
                                },
                            )

                    user_total = int(user_data.get("total_calls", 0) or 0)
                    user_cap = int(cfg.get("pro_daily_limit", 100))
                    if user_cap > 0 and user_total >= user_cap:
                        raise HTTPException(
                            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail={
                                "error_code": "AI_USER_DAILY_LIMIT",
                                "message": f"Wykorzystano dzienny limit analiz AI w planie Pro ({user_cap}/dzień). Limit odnowi się jutro.",
                            },
                        )
            except HTTPException:
                raise
            except Exception as e:
                print(f"[AI_GUARD] Błąd weryfikacji limitu Firestore: {e}")

        # Zapis liczników (dziennych + dla Free także jednorazowego licznika Trial)
        try:
            now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
            cat_field = f"{category}_calls"
            if hasattr(firestore, "Increment"):
                daily_global_payload: Dict[str, Any] = {
                    "date": today,
                    "total_calls": firestore.Increment(1),
                    cat_field: firestore.Increment(1),
                    "updated_at": now_iso,
                }
                if plan == "free":
                    daily_global_payload["free_calls"] = firestore.Increment(1)
                elif plan == "pro":
                    daily_global_payload["pro_calls"] = firestore.Increment(1)
                else:
                    daily_global_payload["admin_calls"] = firestore.Increment(1)
                global_ref.set(daily_global_payload, merge=True)

                user_usage_ref.set(
                    {
                        "uid": uid,
                        "email": email,
                        "plan": plan,
                        "is_admin": admin,
                        "total_calls": firestore.Increment(1),
                        cat_field: firestore.Increment(1),
                        f"features.{feature}": firestore.Increment(1),
                        "updated_at": now_iso,
                    },
                    merge=True,
                )

                if plan == "free":
                    trial_payload: Dict[str, Any] = {
                        "email": email,
                        "plan": "free",
                        "trial_used_calls": firestore.Increment(1),
                        "trial_last_used_at": now_iso,
                    }
                    if category == "image":
                        trial_payload["trial_used_image_calls"] = firestore.Increment(1)
                    elif category == "live":
                        trial_payload["trial_used_live_calls"] = firestore.Increment(1)
                    user_profile_ref.set(trial_payload, merge=True)
        except Exception as e:
            print(f"[AI_GUARD] Błąd zapisu licznika zużycia AI: {e}")

    # Ustaw kontekst bieżącego żądania dla automatycznego logowania tokenów i kosztów USD/PLN
    _CURRENT_AI_CTX.set({"db": db, "uid": uid, "email": email, "feature": feature, "plan": plan})


# ==============================================================================
# TWARDE LIMITY MEDIÓW, SESJI LIVE I EKSPORTU ZIP (OCHRONA PRZED NADUŻYCIAMI)
# ==============================================================================

PLAN_MEDIA_LIMITS: Dict[str, Dict[str, int]] = {
    "free": {
        "max_video_mb": 30,
        "max_video_sec": 180,     # 3 minuty
        "max_audio_mb": 10,
        "max_audio_sec": 300,     # 5 minut
        "max_photo_mb": 10,
        "live_max_minutes": 5,    # 5 minut Live dla Free Trial
        "export_zip_per_10min": 5,
    },
    "pro": {
        "max_video_mb": 150,
        "max_video_sec": 900,     # 15 minut
        "max_audio_mb": 40,
        "max_audio_sec": 1800,    # 30 minut
        "max_photo_mb": 20,
        "live_max_minutes": 20,
        "export_zip_per_10min": 20,
    },
    "admin": {
        "max_video_mb": 500,
        "max_video_sec": 3600,
        "max_audio_mb": 100,
        "max_audio_sec": 7200,
        "max_photo_mb": 30,
        "live_max_minutes": 30,
        "export_zip_per_10min": 100,
    },
}

_EXPORT_ZIP_BUCKETS: Dict[str, list[float]] = {}


def get_user_plan_and_limits(db, user: dict) -> Tuple[str, Dict[str, int], Dict[str, Any]]:
    """Zwraca (plan, limity_mediow, profil_uzytkownika) bez inkrementowania liczników AI."""
    uid = user.get("uid", "")
    email = (user.get("email") or "").strip().lower()
    if is_admin_email(email):
        return "admin", PLAN_MEDIA_LIMITS["admin"], {}

    profile: Dict[str, Any] = {}
    if db and uid:
        try:
            snap = db.collection("users").document(uid).get()
            if getattr(snap, "exists", False):
                profile = snap.to_dict() or {}
        except Exception:
            pass

    plan = normalize_plan(profile.get("plan"), email=email)
    return plan, PLAN_MEDIA_LIMITS.get(plan, PLAN_MEDIA_LIMITS["free"]), profile


def enforce_upload_allowed(db, user: dict) -> Tuple[str, Dict[str, int]]:
    """
    Chroni endpoint /video/upload-url przed wrzucaniem gigabajtów do Firebase Storage
    przez konta zablokowane lub z wyczerpanym pakietem Free Trial.
    """
    plan, limits, profile = get_user_plan_and_limits(db, user)
    if plan == "admin":
        return plan, limits

    if profile.get("ai_blocked"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"message": "Dostęp do funkcji AI i uploadu nagrań dla tego konta jest zablokowany."},
        )

    if plan == "free":
        cfg = get_ai_guard_config(db)
        used = int(profile.get("trial_used_calls", 0) or 0)
        limit = int(cfg.get("free_lifetime_limit", 10))
        if used >= limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "message": (
                        f"Wykorzystałeś już pełny pakiet startowy ({used}/{limit} analiz). "
                        "Skontaktuj się z administratorem, aby aktywować Plan Pro."
                    )
                },
            )

    return plan, limits


def probe_media_duration_seconds(filepath: str) -> float | None:
    """Odczytuje czas trwania pliku audio/wideo przez ffprobe (w sekundach)."""
    if not filepath or not os.path.isfile(filepath):
        return None
    try:
        import subprocess
        res = subprocess.run(
            [
                "ffprobe",
                "-v", "error",
                "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1",
                filepath,
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=10,
        )
        if res.returncode == 0 and res.stdout.strip():
            val = float(res.stdout.strip())
            if val > 0:
                return val
    except Exception:
        pass
    return None


def enforce_media_limits(
    db,
    user: dict,
    file_bytes: bytes,
    media_kind: str,  # "video" | "audio" | "photo"
    filepath: str | None = None,
) -> None:
    """
    Twarda weryfikacja rozmiaru (MB) i długości nagrania (sekundy przez ffprobe)
    PRZED wysłaniem pliku do Gemini API.
    """
    plan, limits, _ = get_user_plan_and_limits(db, user)
    size_mb = len(file_bytes) / (1024 * 1024)

    if media_kind == "video":
        max_mb = limits["max_video_mb"]
        max_sec = limits["max_video_sec"]
        if size_mb > max_mb:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail={
                    "message": (
                        f"Plik wideo jest zbyt duży ({size_mb:.1f} MB). "
                        f"Limit dla Twojego planu ({plan.upper()}) to {max_mb} MB i {max_sec // 60} min."
                    )
                },
            )
        if filepath:
            dur = probe_media_duration_seconds(filepath)
            if dur is not None and dur > max_sec + 5:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail={
                        "message": (
                            f"Nagranie wideo jest zbyt długie ({int(dur // 60)} min {int(dur % 60)} s). "
                            f"Limit dla Twojego planu ({plan.upper()}) to maksymalnie {max_sec // 60} min."
                        )
                    },
                )
    elif media_kind == "audio":
        max_mb = limits["max_audio_mb"]
        max_sec = limits["max_audio_sec"]
        if size_mb > max_mb:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail={
                    "message": (
                        f"Plik audio jest zbyt duży ({size_mb:.1f} MB). "
                        f"Limit dla Twojego planu ({plan.upper()}) to {max_mb} MB i {max_sec // 60} min."
                    )
                },
            )
        if filepath:
            dur = probe_media_duration_seconds(filepath)
            if dur is not None and dur > max_sec + 5:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail={
                        "message": (
                            f"Nagranie głosowe jest zbyt długie ({int(dur // 60)} min). "
                            f"Limit dla Twojego planu ({plan.upper()}) to maksymalnie {max_sec // 60} min."
                        )
                    },
                )
    elif media_kind == "photo":
        max_mb = limits["max_photo_mb"]
        if size_mb > max_mb:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail={
                    "message": f"Zdjęcie jest zbyt duże ({size_mb:.1f} MB). Maksymalny rozmiar to {max_mb} MB."
                },
            )


def enforce_export_rate_limit(db, user: dict) -> None:
    """Chroni eksport .ZIP przed nadmiernym obciążeniem CPU i transferu wychodzącego."""
    plan, limits, _ = get_user_plan_and_limits(db, user)
    if plan == "admin":
        return
    uid = user.get("uid", "anon")
    max_calls = limits["export_zip_per_10min"]
    now = time.time()
    window_sec = 600.0
    with _LOCK:
        bucket = [t for t in _EXPORT_ZIP_BUCKETS.get(uid, []) if now - t < window_sec]
        if len(bucket) >= max_calls:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "message": f"Osiągnięto limit eksportu paczek ZIP ({max_calls} na 10 minut). Spróbuj ponownie za chwilę."
                },
            )
        bucket.append(now)
        _EXPORT_ZIP_BUCKETS[uid] = bucket
