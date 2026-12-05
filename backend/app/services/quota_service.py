from __future__ import annotations

from datetime import datetime, timedelta, timezone
import threading
from typing import Any

from fastapi import HTTPException, Request

from app.core.config import (
    DAILY_FREE_PLANS_PER_IP,
    HOURLY_CHAT_MESSAGES_PER_IP,
    MAX_DAILY_GLOBAL_COST_USD,
    MAX_DAILY_GLOBAL_TOKENS,
    QUOTA_ENFORCEMENT_ENABLED,
    TRUST_PROXY_HEADERS,
)
from app.services.cache_service import _build_key, _get_redis_client


_lock = threading.Lock()
_mem_counters: dict[str, float] = {}


def _utc_day_key() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _utc_hour_key() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d-%H")


def _next_utc_midnight_iso() -> str:
    now = datetime.now(timezone.utc)
    tomorrow = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return tomorrow.isoformat()


def extract_client_ip(request: Request) -> str:
    """Safely extract client IP, honoring Cloudflare/reverse-proxy headers when enabled."""
    if TRUST_PROXY_HEADERS:
        cf_ip = request.headers.get("cf-connecting-ip")
        if cf_ip and cf_ip.strip():
            return cf_ip.strip()
        xff = request.headers.get("x-forwarded-for")
        if xff and xff.strip():
            first_ip = xff.split(",")[0].strip()
            if first_ip:
                return first_ip
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _get_counter(key: str) -> float:
    client = _get_redis_client()
    if client is not None:
        try:
            raw = client.get(_build_key(key))
            return float(raw) if raw is not None else 0.0
        except Exception:
            pass
    with _lock:
        return float(_mem_counters.get(key, 0.0))


def _incr_counter(key: str, amount: float, ttl_seconds: int) -> float:
    """Atomically increment a counter in Redis (if enabled) or thread-safe in-memory dict."""
    client = _get_redis_client()
    if client is not None:
        try:
            full_key = _build_key(key)
            if isinstance(amount, int) or float(amount).is_integer():
                new_val = float(client.incrby(full_key, int(amount)))
            else:
                new_val = float(client.incrbyfloat(full_key, float(amount)))
            if client.ttl(full_key) < 0:
                client.expire(full_key, ttl_seconds)
            return new_val
        except Exception:
            pass

    with _lock:
        # Keep in-memory dictionary clean when UTC day rolls over
        today = _utc_day_key()
        if len(_mem_counters) > 2000:
            stale = [k for k in _mem_counters if today not in k]
            for s in stale:
                _mem_counters.pop(s, None)
        new_val = float(_mem_counters.get(key, 0.0)) + float(amount)
        _mem_counters[key] = new_val
        return new_val


def _ip_plan_key(client_ip: str) -> str:
    return f"quota:ip_plans:{_utc_day_key()}:{client_ip}"


def _ip_chat_key(client_ip: str) -> str:
    return f"quota:ip_chat:{_utc_hour_key()}:{client_ip}"


def _global_tokens_key() -> str:
    return f"quota:global_tokens:{_utc_day_key()}"


def _global_cost_key() -> str:
    return f"quota:global_cost_usd:{_utc_day_key()}"


def record_global_usage(total_tokens: int, estimated_cost_usd: float) -> None:
    """Record tokens and USD cost toward today's global kill switch (called by observability_service)."""
    if total_tokens > 0:
        _incr_counter(_global_tokens_key(), int(total_tokens), ttl_seconds=48 * 3600)
    if estimated_cost_usd > 0:
        _incr_counter(_global_cost_key(), float(estimated_cost_usd), ttl_seconds=48 * 3600)


def check_global_kill_switch() -> None:
    """Raise HTTP 429 if today's global token or USD cost ceiling has been reached."""
    if not QUOTA_ENFORCEMENT_ENABLED:
        return

    tokens_today = int(_get_counter(_global_tokens_key()))
    cost_today = round(_get_counter(_global_cost_key()), 6)

    if tokens_today >= MAX_DAILY_GLOBAL_TOKENS or cost_today >= MAX_DAILY_GLOBAL_COST_USD:
        raise HTTPException(
            status_code=429,
            detail={
                "code": "global_daily_quota_exceeded",
                "message": (
                    "Today's free AI token budget has been reached. "
                    "Explore our 3 Instant Demo trips at zero cost, or check back after midnight UTC!"
                ),
                "reset_at_utc": _next_utc_midnight_iso(),
                "demo_endpoint": "/trip/demos",
            },
        )


def enforce_and_consume_plan_quota(client_ip: str) -> None:
    """Check global kill switch and consume 1 of this IP's daily free AI itinerary plans."""
    if not QUOTA_ENFORCEMENT_ENABLED:
        return

    check_global_kill_switch()

    key = _ip_plan_key(client_ip)
    used = int(_get_counter(key))
    if used >= DAILY_FREE_PLANS_PER_IP:
        raise HTTPException(
            status_code=429,
            detail={
                "code": "ip_daily_plan_limit_reached",
                "message": (
                    f"You have used all {DAILY_FREE_PLANS_PER_IP} free AI itinerary generations for today. "
                    "Try our Instant Demo trips or come back tomorrow!"
                ),
                "daily_limit": DAILY_FREE_PLANS_PER_IP,
                "used_today": used,
                "remaining_today": 0,
                "reset_at_utc": _next_utc_midnight_iso(),
                "demo_endpoint": "/trip/demos",
            },
        )

    _incr_counter(key, 1, ttl_seconds=36 * 3600)


def enforce_and_consume_chat_quota(client_ip: str) -> None:
    """Check global kill switch and consume 1 of this IP's hourly chat/edit messages."""
    if not QUOTA_ENFORCEMENT_ENABLED:
        return

    check_global_kill_switch()

    key = _ip_chat_key(client_ip)
    used = int(_get_counter(key))
    if used >= HOURLY_CHAT_MESSAGES_PER_IP:
        raise HTTPException(
            status_code=429,
            detail={
                "code": "ip_hourly_chat_limit_reached",
                "message": (
                    f"Rate limit reached ({HOURLY_CHAT_MESSAGES_PER_IP} chat/edit requests per hour). "
                    "Please wait a bit or explore our Instant Demo trips!"
                ),
                "hourly_limit": HOURLY_CHAT_MESSAGES_PER_IP,
                "used_this_hour": used,
                "demo_endpoint": "/trip/demos",
            },
        )

    _incr_counter(key, 1, ttl_seconds=2 * 3600)


def get_quota_status(client_ip: str) -> dict[str, Any]:
    """Return current IP quota & global kill-switch status for the React UI."""
    plans_used = int(_get_counter(_ip_plan_key(client_ip)))
    chat_used = int(_get_counter(_ip_chat_key(client_ip)))
    global_tokens = int(_get_counter(_global_tokens_key()))
    global_cost = round(_get_counter(_global_cost_key()), 6)
    kill_switch_active = (
        QUOTA_ENFORCEMENT_ENABLED
        and (
            global_tokens >= MAX_DAILY_GLOBAL_TOKENS
            or global_cost >= MAX_DAILY_GLOBAL_COST_USD
        )
    )

    return {
        "quota_enabled": QUOTA_ENFORCEMENT_ENABLED,
        "daily_free_plans_limit": DAILY_FREE_PLANS_PER_IP,
        "plans_used_today": plans_used,
        "plans_remaining_today": max(0, DAILY_FREE_PLANS_PER_IP - plans_used),
        "hourly_chat_limit": HOURLY_CHAT_MESSAGES_PER_IP,
        "chat_used_this_hour": chat_used,
        "chat_remaining_this_hour": max(0, HOURLY_CHAT_MESSAGES_PER_IP - chat_used),
        "global_kill_switch_active": kill_switch_active,
        "global_daily_tokens_used": global_tokens,
        "global_daily_tokens_limit": MAX_DAILY_GLOBAL_TOKENS,
        "global_daily_cost_usd": global_cost,
        "global_daily_cost_limit_usd": MAX_DAILY_GLOBAL_COST_USD,
        "reset_at_utc": _next_utc_midnight_iso(),
    }