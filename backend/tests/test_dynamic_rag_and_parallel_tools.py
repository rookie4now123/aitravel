from __future__ import annotations

from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import time
from urllib.parse import parse_qs, urlparse

import pytest

from app.agents import orchestrator
from app.agents.tools import local_guide_tool, rag_tool
from app.rag import sqlite_store
from app.services import wikivoyage_service


def test_dynamic_wikivoyage_rag_ingestion_caching_and_ttl(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    request_count = 0

    extract_text = (
        "Lisbon is Portugal's coastal capital known for tiled facades and trams.\n\n"
        "== See ==\n"
        "Alfama district, Belém Tower, and Jerónimos Monastery overlook the Tagus.\n\n"
        "== Eat ==\n"
        "Pastéis de Belém and grilled sardines in Bairro Alto.\n\n"
        "== Get around ==\n"
        "Historic Tram 28 and the Lisbon Metro connect hilltop neighborhoods.\n"
    )

    class LocalWikivoyageHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:  # noqa: N802
            nonlocal request_count
            request_count += 1
            parsed = urlparse(self.path)
            qs = parse_qs(parsed.query)
            titles = (qs.get("titles") or ["Lisbon"])[0]
            payload = {
                "query": {
                    "pages": [
                        {
                            "pageid": 42,
                            "title": titles,
                            "extract": extract_text,
                        }
                    ]
                }
            }
            body = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), LocalWikivoyageHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    monkeypatch.setattr(
        wikivoyage_service,
        "WIKIVOYAGE_API_URL",
        f"http://127.0.0.1:{port}/w/api.php",
    )
    monkeypatch.setattr(sqlite_store, "RAG_DYNAMIC_INGESTION_ENABLED", True)
    monkeypatch.setattr(local_guide_tool, "RAG_DYNAMIC_INGESTION_ENABLED", True)
    monkeypatch.setattr(rag_tool, "RAG_DYNAMIC_INGESTION_ENABLED", True)

    try:
        # Start with static guides only
        sqlite_store.ingest_guide_chunks_to_sqlite()
        assert not sqlite_store.has_fresh_city_chunks("Lisbon")

        # First query dynamically fetches, chunks, persists, and returns chunks immediately
        res_first = json.loads(
            local_guide_tool.search_local_guide.invoke(
                {"city": "Lisbon", "topic": "tram food"}
            )
        )
        assert res_first["found"] is True
        assert res_first["count"] >= 3
        assert any("Tram 28" in c["content"] or "Pastéis de Belém" in c["content"] for c in res_first["chunks"])
        assert request_count == 1
        assert sqlite_store.has_fresh_city_chunks("Lisbon")

        # Second query hits SQLite with zero extra HTTP requests
        res_second = json.loads(
            local_guide_tool.search_local_guide.invoke(
                {"city": "Lisbon", "topic": "Alfama"}
            )
        )
        assert res_second["found"] is True
        assert request_count == 1

        # Static re-ingestion preserves fresh dynamic chunks
        sqlite_store.ingest_guide_chunks_to_sqlite()
        assert sqlite_store.has_fresh_city_chunks("Lisbon")

        # Workflow rag_tool also retrieves dynamically ingested Lisbon chunks
        workflow_chunks = rag_tool.get_destination_guide_context(
            destination="Lisbon",
            preferences=["food", "old town"],
            top_k=3,
        )
        assert len(workflow_chunks) >= 1

        # Expiring dynamic chunks and Wikivoyage L2 cache triggers fresh HTTP re-ingestion
        expired_ts = time.time() - (sqlite_store.RAG_DYNAMIC_TTL_SECONDS + 600)
        with closing(sqlite_store._connect()) as conn:
            with conn:
                conn.execute(
                    "UPDATE guide_chunks SET ingested_at = ? WHERE city_key = 'lisbon'",
                    (expired_ts,),
                )
                conn.execute("DELETE FROM wikivoyage_cache WHERE city_key = 'lisbon'")

        assert not sqlite_store.has_fresh_city_chunks("Lisbon")
        res_reingested = json.loads(
            local_guide_tool.search_local_guide.invoke(
                {"city": "Lisbon", "topic": "monastery"}
            )
        )
        assert res_reingested["found"] is True
        assert request_count == 2
    finally:
        server.shutdown()
        server.server_close()


def test_parallel_tool_execution_batching_and_timeout() -> None:
    def fake_executor(name: str, args: dict) -> tuple[str, bool]:
        delay = float(args.get("delay", 0.0))
        if delay > 0:
            time.sleep(delay)
        return json.dumps({"tool": name, "city": args.get("city")}), True

    calls = [
        {"id": "c1", "name": "fetch_weather_forecast", "args": {"city": "Lisbon", "delay": 0.15}},
        {"id": "c2", "name": "search_local_guide", "args": {"city": "Lisbon", "delay": 0.15}},
        {"id": "c3", "name": "search_places", "args": {"city": "Lisbon", "delay": 0.15}},
    ]
    events: list[tuple[str, dict]] = []
    t0 = time.monotonic()
    batch = orchestrator.execute_tool_batch(
        calls,
        tool_executor=fake_executor,
        on_event=lambda et, payload: events.append((et, payload)),
        timeout_seconds=2.0,
        max_workers=3,
    )
    elapsed = time.monotonic() - t0

    # Concurrent execution finishes well under 3 * 0.15s = 0.45s and keeps index ordering
    assert elapsed < 0.38
    assert [item["tool_id"] for item in batch] == ["c1", "c2", "c3"]
    assert all(item["ok"] is True for item in batch)
    assert sum(1 for et, p in events if et == "progress" and p["stage"] == "tool_start") == 3
    assert sum(1 for et, p in events if et == "progress" and p["stage"] == "tool_end") == 3

    # Slow tool exceeding timeout_seconds fails gracefully without blocking fast tools
    mixed_calls = [
        {"id": "fast", "name": "fetch_weather_forecast", "args": {"city": "Porto", "delay": 0.02}},
        {"id": "slow", "name": "search_places", "args": {"city": "Porto", "delay": 0.40}},
    ]
    t1 = time.monotonic()
    mixed_batch = orchestrator.execute_tool_batch(
        mixed_calls,
        tool_executor=fake_executor,
        timeout_seconds=0.10,
        max_workers=2,
    )
    mixed_elapsed = time.monotonic() - t1

    assert mixed_elapsed < 0.30
    assert mixed_batch[0]["tool_id"] == "fast"
    assert mixed_batch[0]["ok"] is True
    assert mixed_batch[1]["tool_id"] == "slow"
    assert mixed_batch[1]["ok"] is False
    assert "timed out" in mixed_batch[1]["output"]
