from fastapi.testclient import TestClient

import app.api.routes.export as export_route
import app.services.trip_service as trip_service


def build_generate_payload() -> dict:
    """Construct a valid payload for generating an itinerary."""
    return {
        "destination": "Krakow",
        "start_date": "2026-12-10",
        "end_date": "2026-12-12",
        "travelers": 2,
        "budget": 1200,
        "preferences": ["old town", "photography", "food"],
        "pace": "relaxed",
        "dietary_preferences": ["vegetarian"],
        "hotel_level": "Comfort",
        "special_notes": "Prefer not to wake up very early; please include a sunset-friendly spot.",
    }


def test_generate_trip_returns_itinerary_successfully(client: TestClient) -> None:
    response = client.post("/trip/generate", json=build_generate_payload())

    assert response.status_code == 200
    data = response.json()
    assert data["destination"] == "Krakow"
    assert "trip_id" in data
    assert "summary" in data
    assert isinstance(data["days"], list)
    assert len(data["days"]) == 3
    assert data["budget_breakdown"]["total"] >= 0


def test_generate_trip_rejects_invalid_request(client: TestClient) -> None:
    payload = build_generate_payload()
    payload["travelers"] = 0

    response = client.post("/trip/generate", json=payload)

    assert response.status_code == 422


def test_root_endpoint_returns_running_message(client: TestClient) -> None:
    response = client.get("/")

    assert response.status_code == 200
    assert response.json() == {"message": "Trip Planner Demo backend is running."}


def test_health_endpoint_returns_ok_status(client: TestClient) -> None:
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_edit_trip_returns_updated_itinerary_successfully(
    client: TestClient, monkeypatch
) -> None:
    monkeypatch.setattr(trip_service, "generate_day_edit_draft", lambda request, target_day: None)

    generated_itinerary = client.post("/trip/generate", json=build_generate_payload()).json()
    edit_payload = {
        "trip_id": generated_itinerary["trip_id"],
        "current_itinerary": generated_itinerary,
        "user_instruction": "Make day 2 more relaxed",
        "edit_scope": "day_2",
        "preserve_constraints": ["preserve budget structure"],
    }

    response = client.post("/trip/edit", json=edit_payload)

    assert response.status_code == 200
    data = response.json()
    assert data["trip_id"] == generated_itinerary["trip_id"]
    assert data["days"][1]["theme"].endswith("(adjusted to be more relaxed)")


def test_edit_trip_rejects_invalid_request(client: TestClient) -> None:
    response = client.post(
        "/trip/edit",
        json={
            "trip_id": "trip_demo",
            "user_instruction": "Make day 2 more relaxed",
        },
    )

    assert response.status_code == 422


def test_save_trip_returns_trip_id_successfully(client: TestClient) -> None:
    generated_itinerary = client.post("/trip/generate", json=build_generate_payload()).json()

    response = client.post(
        "/trip/save",
        json={
            "trip_id": generated_itinerary["trip_id"],
            "itinerary": generated_itinerary,
            "user_id": "user_001",
        },
    )

    assert response.status_code == 200
    data = response.json()
    assert data["trip_id"] == generated_itinerary["trip_id"]
    assert data["message"] == "Trip itinerary saved successfully."


def test_get_trip_detail_returns_saved_itinerary(client: TestClient) -> None:
    generated_itinerary = client.post("/trip/generate", json=build_generate_payload()).json()

    client.post(
        "/trip/save",
        json={
            "trip_id": generated_itinerary["trip_id"],
            "itinerary": generated_itinerary,
            "user_id": "user_001",
        },
    )

    response = client.get(f"/trip/{generated_itinerary['trip_id']}")

    assert response.status_code == 200
    data = response.json()
    assert data["trip_id"] == generated_itinerary["trip_id"]
    assert data["itinerary"]["destination"] == "Krakow"


def test_get_trip_detail_returns_404_for_missing_trip(client: TestClient) -> None:
    response = client.get("/trip/trip_not_exists")

    assert response.status_code == 404


def test_list_trips_returns_saved_trip_summaries(client: TestClient) -> None:
    generated_itinerary = client.post("/trip/generate", json=build_generate_payload()).json()

    client.post(
        "/trip/save",
        json={
            "trip_id": generated_itinerary["trip_id"],
            "itinerary": generated_itinerary,
            "user_id": "user_001",
        },
    )

    response = client.get("/trip")

    assert response.status_code == 200
    data = response.json()
    assert data["total"] == 1
    assert any(item["trip_id"] == generated_itinerary["trip_id"] for item in data["items"])


def test_export_trip_markdown_returns_markdown_text(client: TestClient) -> None:
    generated_itinerary = client.post("/trip/generate", json=build_generate_payload()).json()

    client.post(
        "/trip/save",
        json={
            "trip_id": generated_itinerary["trip_id"],
            "itinerary": generated_itinerary,
            "user_id": "user_001",
        },
    )

    response = client.get(f"/export/{generated_itinerary['trip_id']}/markdown")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/markdown")
    assert generated_itinerary["destination"] in response.text
    assert generated_itinerary["summary"] in response.text


def test_export_trip_pdf_returns_pdf_bytes(client: TestClient, monkeypatch) -> None:
    generated_itinerary = client.post("/trip/generate", json=build_generate_payload()).json()

    client.post(
        "/trip/save",
        json={
            "trip_id": generated_itinerary["trip_id"],
            "itinerary": generated_itinerary,
            "user_id": "user_001",
        },
    )

    monkeypatch.setattr(
        export_route,
        "itinerary_to_pdf_bytes",
        lambda trip_detail, lang=None: b"%PDF-1.4\n%mock pdf\n",
    )

    response = client.get(f"/export/{generated_itinerary['trip_id']}/pdf")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/pdf")
    assert response.content.startswith(b"%PDF")


def test_generate_trip_response_includes_rag_context(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr(
        trip_service,
        "collect_trip_context",
        lambda **kwargs: [
            "[Source: krakow.md | Title: Krakow Old Town]\nWalk through Main Market Square."
        ],
    )

    response = client.post("/trip/generate", json=build_generate_payload())

    assert response.status_code == 200
    data = response.json()
    joined_notes = "\n".join(data["source_notes"])

    assert len(data["source_notes"]) >= 2
    assert "Krakow" in joined_notes