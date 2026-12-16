from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import Base
from app.main import app
from app.rag import embeddings, sqlite_store
from app.services import (
    chat_storage_service,
    memory_service,
    observability_service,
    quota_service,
    storage_service,
    wikivoyage_service,
)


@pytest.fixture(autouse=True)
def isolated_db_and_no_live_llm(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Isolate SQLite DBs per test and prevent accidental live LLM or embedding calls."""
    test_db_path = tmp_path / "test_app.db"
    test_rag_path = tmp_path / "test_rag.sqlite3"
    test_engine = create_engine(
        f"sqlite:///{test_db_path.as_posix()}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )
    TestSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    monkeypatch.setattr(storage_service, "engine", test_engine)
    monkeypatch.setattr(storage_service, "SessionLocal", TestSessionLocal)
    monkeypatch.setattr(storage_service, "Base", Base)
    monkeypatch.setattr(memory_service, "SessionLocal", TestSessionLocal)

    monkeypatch.setattr(sqlite_store, "RAG_SQLITE_DB_PATH", test_rag_path)
    monkeypatch.setattr(wikivoyage_service, "RAG_SQLITE_DB_PATH", test_rag_path)

    for mod_path in (
        "app.core.config",
        "app.agents.trip_planner_agent",
        "app.agents.travel_agent",
        "app.rag.embeddings",
    ):
        monkeypatch.setattr(f"{mod_path}.LLM_API_KEY", "", raising=False)
        monkeypatch.setattr(f"{mod_path}.LLM_USE_VERTEXAI", False, raising=False)
        monkeypatch.setattr(f"{mod_path}.GOOGLE_CLOUD_PROJECT", "", raising=False)

    monkeypatch.setattr("app.services.trip_service.ENABLE_FREE_MAP_ENRICHMENT", False, raising=False)
    monkeypatch.setattr(
        "app.services.trip_service.ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT",
        False,
        raising=False,
    )
    monkeypatch.setattr("app.rag.sqlite_store.RAG_DYNAMIC_INGESTION_ENABLED", False, raising=False)
    monkeypatch.setattr(
        "app.agents.tools.local_guide_tool.RAG_DYNAMIC_INGESTION_ENABLED",
        False,
        raising=False,
    )
    monkeypatch.setattr("app.agents.tools.rag_tool.RAG_DYNAMIC_INGESTION_ENABLED", False, raising=False)

    monkeypatch.setattr(embeddings, "_emb_client", None)
    monkeypatch.setattr(embeddings, "_emb_init_failed", True)

    with chat_storage_service._memory_lock:
        chat_storage_service._memory_store.clear()
    with observability_service._metrics_lock:
        observability_service._recent_runs.clear()
    with quota_service._lock:
        quota_service._mem_counters.clear()

    storage_service.init_db()
    yield
    test_engine.dispose()


@pytest.fixture()
def client() -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client
