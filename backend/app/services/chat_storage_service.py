from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass, field
import threading
import time

from app.schemas.chat import ChatMessageItem, TripSlots
from app.schemas.trip import Itinerary
from app.services.cache_service import get_cached_json, set_cached_json


CHAT_SESSION_TTL_SECONDS = 2 * 3600  # Auto-expire temporary chats after 2 hours
MAX_IN_MEMORY_SESSIONS = 500
MAX_HISTORY_MESSAGES = 20  # Keep memory/token footprint small


@dataclass
class ChatSessionState:
    session_id: str
    slots: TripSlots = field(default_factory=TripSlots)
    history: list[ChatMessageItem] = field(default_factory=list)
    itinerary: Itinerary | None = None
    asked_optional_preferences: bool = False


_memory_lock = threading.Lock()
_memory_store: OrderedDict[str, tuple[float, dict]] = OrderedDict()


def _serialize_state(state: ChatSessionState) -> dict:
    return {
        "session_id": state.session_id,
        "slots": state.slots.model_dump(mode="json"),
        "history": [m.model_dump(mode="json") for m in state.history[-MAX_HISTORY_MESSAGES:]],
        "itinerary": state.itinerary.model_dump(mode="json") if state.itinerary is not None else None,
        "asked_optional_preferences": state.asked_optional_preferences,
    }


def _deserialize_state(payload: dict) -> ChatSessionState:
    return ChatSessionState(
        session_id=str(payload["session_id"]),
        slots=TripSlots.model_validate(payload.get("slots") or {}),
        history=[ChatMessageItem.model_validate(m) for m in (payload.get("history") or [])],
        itinerary=(
            Itinerary.model_validate(payload["itinerary"])
            if payload.get("itinerary")
            else None
        ),
        asked_optional_preferences=bool(payload.get("asked_optional_preferences", False)),
    )


def _prune_expired_memory(now: float) -> None:
    expired_keys = [k for k, (expires_at, _) in _memory_store.items() if expires_at <= now]
    for key in expired_keys:
        _memory_store.pop(key, None)


def get_chat_session(session_id: str) -> ChatSessionState | None:
    """Load temporary chat session from Redis first, falling back to bounded in-memory TTL store."""
    redis_key = f"chat:session:{session_id}"
    cached = get_cached_json(redis_key)
    if isinstance(cached, dict):
        return _deserialize_state(cached)

    now = time.monotonic()
    with _memory_lock:
        _prune_expired_memory(now)
        entry = _memory_store.get(session_id)
        if entry is None:
            return None
        _memory_store.move_to_end(session_id)
        return _deserialize_state(entry[1])


def save_chat_session(state: ChatSessionState) -> None:
    """Save temporary chat session to Redis (if enabled) and bounded in-memory TTL store."""
    payload = _serialize_state(state)
    set_cached_json(
        f"chat:session:{state.session_id}",
        payload,
        expire_seconds=CHAT_SESSION_TTL_SECONDS,
    )

    now = time.monotonic()
    expires_at = now + CHAT_SESSION_TTL_SECONDS
    with _memory_lock:
        _prune_expired_memory(now)
        _memory_store[state.session_id] = (expires_at, payload)
        _memory_store.move_to_end(state.session_id)
        while len(_memory_store) > MAX_IN_MEMORY_SESSIONS:
            _memory_store.popitem(last=False)