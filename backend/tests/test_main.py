from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import Base
from app.main import app
from app.services import storage_service


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Create a TestClient backed by an isolated temporary SQLite database."""
    test_db_path = tmp_path / "test_app.db"
    test_engine = create_engine(
        f"sqlite:///{test_db_path.as_posix()}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )
    TestSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    monkeypatch.setattr(storage_service, "engine", test_engine)
    monkeypatch.setattr(storage_service, "SessionLocal", TestSessionLocal)
    monkeypatch.setattr(storage_service, "Base", Base)

    # Also disable LLM calls during unit tests so generate/edit run fast & deterministically
    monkeypatch.setattr("app.agents.trip_planner_agent.LLM_API_KEY", "")

    with TestClient(app) as test_client:
        yield test_client

    test_engine.dispose()


def test_health_check(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_cors_allows_configured_domain_and_parses_env() -> None:
    from app.core.config import _DEFAULT_CORS_ORIGINS, _parse_cors_origins

    assert "https://www.iebbei.com" in _DEFAULT_CORS_ORIGINS
    assert _parse_cors_origins("") == _DEFAULT_CORS_ORIGINS
    assert _parse_cors_origins(" https://a.example.com/ , https://b.example.com ") == [
        "https://a.example.com",
        "https://b.example.com",
    ]


def test_cors_header_returned_for_allowed_origin(client: TestClient) -> None:
    response = client.get("/health", headers={"Origin": "https://www.iebbei.com"})
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "https://www.iebbei.com"


def test_generate_trip_validation_rejects_invalid_dates(client: TestClient) -> None:
    response = client.post(
        "/trip/generate",
        json={
            "destination": "Kraków",
            "start_date": "2026-12-15",
            "end_date": "2026-12-10",  # end before start
            "travelers": 2,
            "budget": 1000,
        },
    )
    assert response.status_code == 422


def test_full_trip_lifecycle_generate_edit_save_export_delete(client: TestClient) -> None:
    # 1. Generate
    gen_resp = client.post(
        "/trip/generate",
        json={
            "destination": "Kraków",
            "start_date": "2026-12-10",
            "end_date": "2026-12-12",
            "travelers": 2,
            "budget": 1200,
            "preferences": ["old town", "food"],
            "pace": "relaxed",
            "hotel_level": "Comfort",
            "special_notes": "Want to explore the old town, no early wake up",
        },
    )
    assert gen_resp.status_code == 200
    itinerary = gen_resp.json()
    trip_id = itinerary["trip_id"]
    assert trip_id.startswith("trip_krakow_2026-12-10_")
    assert len(itinerary["days"]) == 3
    assert itinerary["estimated_budget"] > 0

    # 2. Edit Day 2
    itinerary["days"][1]["spots"][0]["image_url"] = "https://example.com/old.jpg"
    edit_resp = client.post(
        "/trip/edit",
        json={
            "trip_id": trip_id,
            "current_itinerary": itinerary,
            "user_instruction": "Make Day 2 more relaxed with free time",
            "edit_scope": "day_2",
            "preserve_constraints": ["budget"],
        },
    )
    assert edit_resp.status_code == 200
    edited = edit_resp.json()
    assert edited["days"][1]["spots"][0]["image_url"] is None  # stale image cleared
    assert "free activity" in edited["days"][1]["spots"][0]["name"].lower()

    # 3. Save
    save_resp = client.post(
        "/trip/save",
        json={"trip_id": trip_id, "itinerary": edited},
    )
    assert save_resp.status_code == 200
    assert save_resp.json()["trip_id"] == trip_id

    # 4. List & Detail
    list_resp = client.get("/trip")
    assert list_resp.status_code == 200
    assert list_resp.json()["total"] == 1
    assert list_resp.json()["items"][0]["trip_id"] == trip_id

    detail_resp = client.get(f"/trip/{trip_id}")
    assert detail_resp.status_code == 200
    assert detail_resp.json()["itinerary"]["destination"] == "Kraków"

    # 5. Export Markdown
    md_resp = client.get(f"/export/{trip_id}/markdown")
    assert md_resp.status_code == 200
    assert "# Kraków Itinerary" in md_resp.text
    assert "USD" in md_resp.text

    # 6. Export PDF
    pdf_resp = client.get(f"/export/{trip_id}/pdf")
    assert pdf_resp.status_code in (200, 503)  # 503 only if reportlab isn't installed
    if pdf_resp.status_code == 200:
        assert pdf_resp.headers["content-type"] == "application/pdf"
        assert pdf_resp.content.startswith(b"%PDF-")

    # 7. Delete & verify 404
    del_resp = client.delete(f"/trip/{trip_id}")
    assert del_resp.status_code == 200
    assert client.get(f"/trip/{trip_id}").status_code == 404


def test_weather_forecast_endpoint(client: TestClient) -> None:
    mock_payload = {
        "city": "Krakow",
        "province": "Lesser Poland",
        "adcode": None,
        "report_time": "2026-11-18T12:00:00+00:00",
        "days": [
            {
                "date": "2026-11-18",
                "week": "Wednesday",
                "day_weather": "Partly cloudy",
                "night_weather": "Partly cloudy",
                "day_temp": "8",
                "night_temp": "2",
                "day_wind": "W",
                "night_wind": "W",
            }
        ],
    }
    with patch("app.api.routes.weather.get_weather_forecast", return_value=mock_payload):
        response = client.get("/weather/forecast?city=Krakow")
        assert response.status_code == 200
        data = response.json()
        assert data["city"] == "Krakow"
        assert len(data["days"]) == 1