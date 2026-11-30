from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import json
import logging
from uuid import uuid4

from app.core.config import SessionLocal
from app.models.user import UserMemoryRecord
from app.rag.embeddings import cosine_similarity, embed_query_text
from app.schemas.trip import Itinerary, TripRequest
from app.schemas.user import MemoryCategory, UserMemoryItem, UserMemoryListResponse


logger = logging.getLogger(__name__)

DEDUP_COSINE_THRESHOLD = 0.92
MAX_MEMORIES_PER_USER = 50


@contextmanager
def _session_scope():
    if SessionLocal is None:
        raise RuntimeError(
            "Database is not configured because SQLAlchemy is unavailable in the current environment."
        )
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


def _record_to_item(record: UserMemoryRecord) -> UserMemoryItem:
    return UserMemoryItem(
        memory_id=record.memory_id,
        user_id=record.user_id,
        category=record.category,
        content=record.content,
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


def add_user_memory(
    user_id: str,
    content: str,
    category: MemoryCategory = "preference",
) -> UserMemoryItem:
    """
    Store a compact long-term memory with semantic embedding.
    Automatically deduplicates exact or semantically near-identical memories (>= 0.92 cosine).
    """
    clean_uid = user_id.strip()
    clean_content = " ".join(content.strip().split())
    if not clean_uid or not clean_content:
        raise ValueError("user_id and content must not be empty.")

    new_vector = embed_query_text(f"[{category}] {clean_content}")
    now = datetime.now(timezone.utc)

    with _session_scope() as session:
        existing_records = (
            session.query(UserMemoryRecord)
            .filter(UserMemoryRecord.user_id == clean_uid)
            .order_by(UserMemoryRecord.updated_at.desc())
            .all()
        )

        # Deduplicate exact or near-duplicate memories in the same category
        for rec in existing_records:
            if rec.category == category and rec.content.strip().lower() == clean_content.lower():
                rec.updated_at = now
                if new_vector is not None and not rec.embedding_json:
                    rec.embedding_json = json.dumps(new_vector)
                session.commit()
                return _record_to_item(rec)

            if new_vector is not None and rec.category == category and rec.embedding_json:
                try:
                    existing_vec = json.loads(rec.embedding_json)
                    if cosine_similarity(new_vector, existing_vec) >= DEDUP_COSINE_THRESHOLD:
                        rec.content = clean_content
                        rec.embedding_json = json.dumps(new_vector)
                        rec.updated_at = now
                        session.commit()
                        return _record_to_item(rec)
                except Exception:
                    continue

        record = UserMemoryRecord(
            memory_id=f"mem_{uuid4().hex[:12]}",
            user_id=clean_uid,
            category=category,
            content=clean_content,
            embedding_json=json.dumps(new_vector) if new_vector is not None else None,
            created_at=now,
            updated_at=now,
        )
        session.add(record)

        # Keep per-user memory table bounded by pruning oldest non-dietary entries
        if len(existing_records) >= MAX_MEMORIES_PER_USER:
            prunable = [r for r in reversed(existing_records) if r.category != "dietary"]
            for stale in prunable[: len(existing_records) - MAX_MEMORIES_PER_USER + 1]:
                session.delete(stale)

        session.commit()
        session.refresh(record)
        return _record_to_item(record)


def list_user_memories(user_id: str) -> UserMemoryListResponse:
    """List all stored long-term memories for a user."""
    clean_uid = user_id.strip()
    with _session_scope() as session:
        records = (
            session.query(UserMemoryRecord)
            .filter(UserMemoryRecord.user_id == clean_uid)
            .order_by(UserMemoryRecord.updated_at.desc(), UserMemoryRecord.id.desc())
            .all()
        )
        items = [_record_to_item(r) for r in records]
        return UserMemoryListResponse(user_id=clean_uid, total=len(items), items=items)


def delete_user_memory(user_id: str, memory_id: str) -> bool:
    """Delete a single user memory by memory_id."""
    with _session_scope() as session:
        record = (
            session.query(UserMemoryRecord)
            .filter(
                UserMemoryRecord.user_id == user_id.strip(),
                UserMemoryRecord.memory_id == memory_id.strip(),
            )
            .first()
        )
        if record is None:
            return False
        session.delete(record)
        session.commit()
        return True


def clear_user_memories(user_id: str) -> int:
    """Clear all stored memories for a user."""
    with _session_scope() as session:
        count = (
            session.query(UserMemoryRecord)
            .filter(UserMemoryRecord.user_id == user_id.strip())
            .delete()
        )
        session.commit()
        return int(count)


def retrieve_relevant_memories(
    user_id: str | None,
    query_text: str,
    top_k: int = 6,
) -> list[UserMemoryItem]:
    """
    Semantically retrieve the most relevant long-term memories for a trip request.
    Always includes critical `dietary` memories first, then ranks remaining memories
    by vector cosine similarity (falling back to recency if embeddings are offline).
    """
    if not user_id or not user_id.strip():
        return []

    clean_uid = user_id.strip()
    with _session_scope() as session:
        records = (
            session.query(UserMemoryRecord)
            .filter(UserMemoryRecord.user_id == clean_uid)
            .order_by(UserMemoryRecord.updated_at.desc(), UserMemoryRecord.id.desc())
            .all()
        )
        if not records:
            return []

        dietary_items = [_record_to_item(r) for r in records if r.category == "dietary"]
        other_records = [r for r in records if r.category != "dietary"]

        remaining_slots = max(top_k - len(dietary_items), 0)
        if remaining_slots == 0 or not other_records:
            return dietary_items[:top_k]

        query_vec = embed_query_text(query_text)
        scored: list[tuple[float, int, UserMemoryItem]] = []
        for idx, rec in enumerate(other_records):
            score = 0.0
            if query_vec is not None and rec.embedding_json:
                try:
                    rec_vec = json.loads(rec.embedding_json)
                    score = cosine_similarity(query_vec, rec_vec)
                except Exception:
                    score = 0.0
            else:
                # Recency + simple word overlap fallback
                q_words = set(query_text.lower().split())
                r_words = set(rec.content.lower().split())
                score = len(q_words & r_words) * 0.1 - (idx * 0.01)

            scored.append((score, -idx, _record_to_item(rec)))

        scored.sort(key=lambda x: (x[0], x[1]), reverse=True)
        selected_others = [item for _, _, item in scored[:remaining_slots]]
        return dietary_items + selected_others


def extract_and_save_memories_from_trip(
    user_id: str | None,
    request: TripRequest,
    itinerary: Itinerary | None = None,
) -> list[UserMemoryItem]:
    """
    Deterministically distill durable semantic preferences and an episodic trip record
    from a completed trip request (zero extra LLM cost, zero hallucinated facts).
    """
    if not user_id or not user_id.strip():
        return []

    saved: list[UserMemoryItem] = []

    for diet in request.dietary_preferences:
        if diet.strip():
            saved.append(add_user_memory(user_id, f"Dietary preference: {diet.strip()}", category="dietary"))

    if request.pace and request.pace.strip().lower() != "moderate":
        saved.append(
            add_user_memory(user_id, f"Prefers a {request.pace.strip().lower()} travel pace", category="style")
        )

    if request.hotel_level and request.hotel_level.strip().lower() not in ("comfort", "comfortable"):
        saved.append(
            add_user_memory(user_id, f"Prefers {request.hotel_level.strip()} hotels", category="style")
        )

    if request.preferences:
        prefs_text = ", ".join(p.strip() for p in request.preferences if p.strip())
        if prefs_text:
            saved.append(add_user_memory(user_id, f"Enjoys {prefs_text}", category="preference"))

    if request.special_notes and request.special_notes.strip():
        saved.append(
            add_user_memory(user_id, f"Travel note: {request.special_notes.strip()}", category="preference")
        )

    day_count = max((request.end_date - request.start_date).days + 1, 1)
    month_label = request.start_date.strftime("%b %Y")
    dest_label = itinerary.destination if itinerary is not None else request.destination
    saved.append(
        add_user_memory(
            user_id,
            f"Planned a {day_count}-day trip to {dest_label} ({month_label}) for {request.travelers} traveler(s)",
            category="episodic",
        )
    )

    return saved