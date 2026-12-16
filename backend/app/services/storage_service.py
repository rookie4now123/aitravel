from contextlib import contextmanager
from datetime import datetime, timezone
import json

from sqlalchemy import inspect

from app.core.config import Base, SessionLocal, engine
from app.models.db_models import TripRecord
from app.schemas.trip import Itinerary, TripDetailResponse, TripListResponse, TripSummaryItem


def init_db() -> None:
    import app.models.user
    import app.models.db_models
    """Explicitly initialize database tables (call once at app startup or in test setup)."""
    if engine is None or Base is None or SessionLocal is None:
        raise RuntimeError(
            "Database is not configured because SQLAlchemy is unavailable in the current environment."
        )
    Base.metadata.create_all(bind=engine)
    # Safely migrate existing trip_records tables that predate the user_id column.
    inspector = inspect(engine)
    columns = {col["name"] for col in inspector.get_columns("trip_records")}
    if "user_id" not in columns:
        with engine.begin() as conn:
            conn.exec_driver_sql("ALTER TABLE trip_records ADD COLUMN user_id VARCHAR(100)")


@contextmanager
def session_scope():
    """Provide a clean SQLAlchemy session with guaranteed cleanup."""
    if SessionLocal is None:
        raise RuntimeError(
            "Database is not configured because SQLAlchemy is unavailable in the current environment."
        )
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


_session_scope = session_scope


def save_itinerary(itinerary: Itinerary, user_id: str | None = None) -> str:
    """Atomically save or update the complete itinerary and return the trip_id."""
    now = datetime.now(timezone.utc)
    clean_user_id = user_id.strip() if user_id and user_id.strip() else None
    itinerary_json = json.dumps(
        itinerary.model_dump(mode="json"),
        ensure_ascii=False,
    )

    with session_scope() as session:
        dialect_name = session.bind.dialect.name if session.bind is not None else "sqlite"

        if dialect_name == "sqlite":
            from sqlalchemy.dialects.sqlite import insert as sqlite_insert

            stmt = sqlite_insert(TripRecord).values(
                trip_id=itinerary.trip_id,
                user_id=clean_user_id,
                destination=itinerary.destination,
                summary=itinerary.summary,
                itinerary_json=itinerary_json,
                created_at=now,
                updated_at=now,
            )
            update_values = {
                "destination": stmt.excluded.destination,
                "summary": stmt.excluded.summary,
                "itinerary_json": stmt.excluded.itinerary_json,
                "updated_at": now,
            }
            if clean_user_id is not None:
                update_values["user_id"] = stmt.excluded.user_id

            session.execute(
                stmt.on_conflict_do_update(
                    index_elements=[TripRecord.trip_id],
                    set_=update_values,
                )
            )
        elif dialect_name == "postgresql":
            from sqlalchemy.dialects.postgresql import insert as pg_insert

            stmt = pg_insert(TripRecord).values(
                trip_id=itinerary.trip_id,
                user_id=clean_user_id,
                destination=itinerary.destination,
                summary=itinerary.summary,
                itinerary_json=itinerary_json,
                created_at=now,
                updated_at=now,
            )
            update_values = {
                "destination": stmt.excluded.destination,
                "summary": stmt.excluded.summary,
                "itinerary_json": stmt.excluded.itinerary_json,
                "updated_at": now,
            }
            if clean_user_id is not None:
                update_values["user_id"] = stmt.excluded.user_id

            session.execute(
                stmt.on_conflict_do_update(
                    index_elements=[TripRecord.trip_id],
                    set_=update_values,
                )
            )
        else:
            existing = (
                session.query(TripRecord)
                .filter(TripRecord.trip_id == itinerary.trip_id)
                .first()
            )
            if existing is None:
                session.add(
                    TripRecord(
                        trip_id=itinerary.trip_id,
                        user_id=clean_user_id,
                        destination=itinerary.destination,
                        summary=itinerary.summary,
                        itinerary_json=itinerary_json,
                        created_at=now,
                        updated_at=now,
                    )
                )
            else:
                existing.destination = itinerary.destination
                existing.summary = itinerary.summary
                existing.itinerary_json = itinerary_json
                existing.updated_at = now
                if clean_user_id is not None:
                    existing.user_id = clean_user_id

        session.commit()
        return itinerary.trip_id


def get_itinerary_by_trip_id(trip_id: str) -> TripDetailResponse | None:
    """Read saved itinerary by trip_id, return None if not found."""
    with _session_scope() as session:
        record = session.query(TripRecord).filter(TripRecord.trip_id == trip_id).first()
        if record is None:
            return None

        itinerary_data = json.loads(record.itinerary_json)
        itinerary = Itinerary(**itinerary_data)

        return TripDetailResponse(
            trip_id=record.trip_id,
            user_id=record.user_id,
            itinerary=itinerary,
            created_at=record.created_at,
            updated_at=record.updated_at,
        )


def list_saved_itineraries(user_id: str | None = None) -> TripListResponse:
    """Return a list of summaries for saved itineraries, optionally filtered by user_id."""
    with _session_scope() as session:
        query = session.query(TripRecord)
        if user_id and user_id.strip():
            query = query.filter(TripRecord.user_id == user_id.strip())
        records = query.order_by(TripRecord.updated_at.desc(), TripRecord.id.desc()).all()

        items = [
            TripSummaryItem(
                trip_id=record.trip_id,
                user_id=record.user_id,
                destination=record.destination,
                summary=record.summary,
                created_at=record.created_at,
                updated_at=record.updated_at,
            )
            for record in records
        ]
        return TripListResponse(total=len(items), items=items)


def delete_itinerary_by_trip_id(trip_id: str) -> bool:
    """Delete a saved itinerary by trip_id, return True if successful."""
    with _session_scope() as session:
        record = session.query(TripRecord).filter(TripRecord.trip_id == trip_id).first()
        if record is None:
            return False

        session.delete(record)
        session.commit()
        return True