from __future__ import annotations

from datetime import date
import json
from types import SimpleNamespace

from fastapi.testclient import TestClient
import httpx
from langchain_core.messages import AIMessage

import app.agents.travel_agent as travel_agent
from app.agents.tools.local_guide_tool import search_local_guide
from app.agents.trip_planner_agent import DayEditDraft
import app.rag.sqlite_store as sqlite_store
import app.services.chat_service as chat_service
import app.services.export_service as export_service
import app.services.intercity_service as intercity_service
import app.services.map_service as map_service
import app.services.memory_service as memory_service
import app.services.trip_service as trip_service
from app.agents.chat_intake_agent import (
    ChatTurnAnalysis,
    _extract_fallback_dates,
    _fallback_parse_chat_turn,
)
from app.agents.travel_agent import (
    AgentDayDraft,
    AgentMealDraft,
    AgentPlannerDraft,
    AgentSpotDraft,
)
from app.schemas.chat import AgentChatRequest, TripSlots
from app.schemas.trip import DestinationStop, TripDetailResponse, TripRequest


def _parse_sse_events(body: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in body.strip().split("\n\n"):
        if not block.strip() or block.startswith(":"):
            continue
        event_name = ""
        data_line = ""
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_line = line.split(":", 1)[1].strip()
        if event_name and data_line:
            events.append((event_name, json.loads(data_line)))
    return events


def test_agent_generate_with_tools_critic_revision_and_metrics(
    client: TestClient, monkeypatch
) -> None:
    draft_v1 = AgentPlannerDraft(
        summary="Initial Krakow 2-day draft.",
        tips=["Pack layers."],
        days=[
            AgentDayDraft(
                day_index=1,
                city="Krakow",
                theme="Old Town",
                spots=[
                    AgentSpotDraft(
                        name="Main Market Square",
                        start_time="10:00",
                        end_time="12:30",
                        description="Walk the square.",
                        ticket_cost_per_person=0.0,
                    )
                ],
                meals=[
                    AgentMealDraft(
                        name="Milk Bar",
                        meal_type="lunch",
                        notes="Simple lunch.",
                        cost_per_person=20.0,
                    )
                ],
                hotel_name="Hotel Polski",
                hotel_cost_per_night=120.0,
                transport_mode="walking",
                transport_cost_per_person=0.0,
                daily_note="Relaxed start.",
            ),
            AgentDayDraft(
                day_index=2,
                city="Krakow",
                theme="Outdoor Park",
                spots=[
                    AgentSpotDraft(
                        name="Planty Park",
                        start_time="09:30",
                        end_time="12:00",
                        description="Walk outdoors.",
                        ticket_cost_per_person=0.0,
                    )
                ],
                meals=[
                    AgentMealDraft(
                        name="Cafe Camelot",
                        meal_type="lunch",
                        notes="Lunch.",
                        cost_per_person=25.0,
                    )
                ],
                hotel_name="Hotel Polski",
                hotel_cost_per_night=120.0,
                transport_mode="walking",
                transport_cost_per_person=0.0,
                daily_note="Outdoor walk.",
            ),
        ],
    )
    draft_v2 = draft_v1.model_copy(deep=True)
    draft_v2.days[1].theme = "Indoor Museums"
    draft_v2.days[1].spots[0].name = "Rynek Underground Museum"
    draft_v2.days[1].spots[0].ticket_cost_per_person = 12.0
    draft_v2.days[1].transport_mode = "tram"
    draft_v2.days[1].transport_cost_per_person = 2.0

    critique_fail = travel_agent.ItineraryCritique(
        weather_score=2,
        budget_score=5,
        notes_score=5,
        grounding_score=5,
        passed=False,
        issues=["Day 2 schedules an outdoor park despite rain."],
        revision_feedback="Move Day 2 to an indoor museum.",
    )

    class FakeToolLLM:
        def __init__(self) -> None:
            self.step = 0

        def bind_tools(self, tools):
            return self

        def invoke(self, messages):
            self.step += 1
            if self.step == 1:
                return AIMessage(
                    content="",
                    tool_calls=[
                        {"name": "fetch_weather_forecast", "args": {"city": "Krakow"}, "id": "c1"}
                    ],
                    usage_metadata={"input_tokens": 100, "output_tokens": 20, "total_tokens": 120},
                )
            return AIMessage(
                content="Tools complete.",
                usage_metadata={"input_tokens": 120, "output_tokens": 30, "total_tokens": 150},
            )

    monkeypatch.setattr(travel_agent, "_build_chat_llm", lambda: FakeToolLLM())
    monkeypatch.setattr(
        travel_agent,
        "_execute_tool_call",
        lambda name, args: (json.dumps({"city": "Krakow", "days": []}), True),
    )

    structured_calls = iter([draft_v1, critique_fail, draft_v2])

    def fake_invoke_structured(llm, schema_cls, messages, step_name="s", tracker=None):
        if tracker is not None:
            tracker.record_llm_call(
                step_name,
                50,
                AIMessage(
                    content="ok",
                    usage_metadata={"input_tokens": 200, "output_tokens": 80, "total_tokens": 280},
                ),
            )
        return next(structured_calls)

    monkeypatch.setattr(travel_agent, "_invoke_structured", fake_invoke_structured)

    payload = {
        "destination": "Krakow",
        "start_date": "2026-12-10",
        "end_date": "2026-12-11",
        "travelers": 2,
        "budget": 900,
        "preferences": ["old town"],
        "user_id": "alex",
        "dietary_preferences": ["vegetarian"],
    }
    resp = client.post("/trip/agent/generate", json=payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["days"][1]["spots"][0]["name"] == "Rynek Underground Museum"
    # 2 travelers * $12 ticket = $24; 2 * ($20+$25 meals) = $90; 1 room * $120 * 2 nights = $240; 2 * $2 tram = $4
    assert data["budget_breakdown"]["tickets"] == 24.0
    assert data["budget_breakdown"]["meals"] == 90.0
    assert data["budget_breakdown"]["hotel"] == 240.0
    assert data["budget_breakdown"]["transport"] == 4.0
    assert data["budget_breakdown"]["total"] == 358.0

    # Memory distilled automatically from trip request
    mem_resp = client.get("/user/alex/memories")
    assert mem_resp.status_code == 200
    assert mem_resp.json()["total"] >= 2

    # Metrics recorded
    metrics_resp = client.get("/trip/agent/metrics")
    assert metrics_resp.status_code == 200
    metrics = metrics_resp.json()
    assert metrics["total_runs_recorded"] == 1
    assert metrics["recent_runs"][0]["revision_triggered"] is True
    assert metrics["recent_runs"][0]["total_tokens"] > 0


def test_agent_generate_stream_emits_sse_events(client: TestClient) -> None:
    resp = client.post(
        "/trip/agent/generate/stream",
        json={
            "destination": "Krakow",
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
            "travelers": 2,
            "budget": 800,
        },
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    events = _parse_sse_events(resp.text)
    event_types = [name for name, _ in events]
    assert "progress" in event_types
    assert "metrics" in event_types
    assert "result" in event_types
    assert event_types[-1] == "done"


def test_multi_turn_agent_chat_stream_and_session_reload(client: TestClient, monkeypatch) -> None:
    # Turn 1: Missing dates, travelers, and budget
    r1 = client.post("/trip/agent/chat", json={"message": "I want to visit Gdansk", "user_id": "alex"})
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["status"] == "needs_clarification"
    assert d1["missing_mandatory"] == ["dates", "travelers", "budget"]
    assert d1["extracted_slots"]["destination"] == "Gdansk"
    sid = d1["session_id"]

    # Turn 2: Dates provided -> travelers and budget are still mandatory
    r2 = client.post(
        "/trip/agent/chat",
        json={"session_id": sid, "message": "From 2026-11-27 to 2026-11-28", "user_id": "alex"},
    )
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["status"] == "needs_clarification"
    assert d2["awaiting_optional_preferences"] is False
    assert d2["missing_mandatory"] == ["travelers", "budget"]

    # Turn 3: Travelers, budget, and preferences provided -> itinerary_ready
    r3 = client.post(
        "/trip/agent/chat",
        json={
            "session_id": sid,
            "message": "2 people, budget $900, love old town views",
            "user_id": "alex",
        },
    )
    assert r3.status_code == 200
    d3 = r3.json()
    assert d3["status"] == "itinerary_ready"
    assert d3["missing_mandatory"] == []
    assert len(d3["itinerary"]["days"]) == 2

    # Turn 4: Edit itinerary via SSE stream & verify tracker captures day_edit LLM call
    fake_edit = DayEditDraft(
        theme="Cozy Old Town Afternoon",
        spot_name="St. Mary's Street",
        spot_description="Relaxed stroll.",
        spot_estimated_cost=0.0,
        meal_name="Cafe Drukarnia",
        meal_notes="Specialty coffee.",
        meal_estimated_cost=30.0,
        transport_mode="walking",
        transport_estimated_cost=0.0,
        daily_note="Easy afternoon pace.",
    )
    monkeypatch.setattr(
        trip_service,
        "generate_day_edit_draft",
        lambda req, day, tracker=None: (
            tracker.record_llm_call(
                "day_edit",
                42,
                SimpleNamespace(
                    usage_metadata=SimpleNamespace(
                        prompt_token_count=150, candidates_token_count=50, total_token_count=200
                    )
                ),
            )
            if tracker is not None
            else None,
            fake_edit,
        )[1],
    )

    r4 = client.post(
        "/trip/agent/chat/stream",
        json={"session_id": sid, "message": "Make Day 2 more relaxed"},
    )
    assert r4.status_code == 200
    events = _parse_sse_events(r4.text)
    result_payload = next(payload for name, payload in events if name == "result")
    metrics_payload = next(payload for name, payload in events if name == "metrics")
    assert result_payload["status"] == "itinerary_updated"
    assert result_payload["itinerary"]["days"][1]["spots"][0]["name"] == "St. Mary's Street"
    assert metrics_payload["llm_call_count"] >= 1
    assert metrics_payload["total_tokens"] >= 200

    # Turn 5: Question intent
    monkeypatch.setattr(
        chat_service,
        "analyze_chat_turn",
        lambda **kwargs: ChatTurnAnalysis(
            intent="question",
            direct_reply="Day 2 features St. Mary's Street with $0 entry.",
        ),
    )
    r5 = client.post("/trip/agent/chat", json={"session_id": sid, "message": "What is on Day 2?"})
    assert r5.status_code == 200
    assert r5.json()["status"] == "answered"

    # Session reload
    r6 = client.get(f"/trip/agent/chat/{sid}")
    assert r6.status_code == 200
    assert len(r6.json()["history"]) == 10
    assert client.get("/trip/agent/chat/missing_session").status_code == 404


def test_user_memory_crud_and_dedup(client: TestClient) -> None:
    r1 = client.post(
        "/user/u1/memories",
        json={"category": "dietary", "content": "Vegetarian; no shellfish"},
    )
    assert r1.status_code == 200
    mem_id = r1.json()["memory_id"]

    # Exact duplicate in same category deduplicates instead of creating a second row
    r2 = client.post(
        "/user/u1/memories",
        json={"category": "dietary", "content": "Vegetarian;   no shellfish"},
    )
    assert r2.status_code == 200
    assert r2.json()["memory_id"] == mem_id

    lst = client.get("/user/u1/memories").json()
    assert lst["total"] == 1

    del_one = client.delete(f"/user/u1/memories/{mem_id}")
    assert del_one.status_code == 200
    assert client.delete(f"/user/u1/memories/{mem_id}").status_code == 404

    client.post("/user/u1/memories", json={"category": "style", "content": "Prefers boutique hotels"})
    cleared = client.delete("/user/u1/memories")
    assert cleared.status_code == 200
    assert cleared.json()["deleted_count"] == 1


def test_local_guide_handles_xian_apostrophe_and_city_isolation() -> None:
    sqlite_store.ingest_guide_chunks_to_sqlite()
    res = json.loads(search_local_guide.invoke({"city": "Xi'an", "topic": "terracotta"}))
    assert res["found"] is True
    assert all(chunk["source"] == "xian_guide.md" for chunk in res["chunks"])

    missing = json.loads(search_local_guide.invoke({"city": "Vienna", "topic": "museums"}))
    assert missing["found"] is False


def test_fallback_chat_parser_does_not_capture_trailing_prepositions() -> None:
    parsed = _fallback_parse_chat_turn(
        "Plan 3 days in Krakow from 2026-11-27 to 2026-11-29 budget $900 relaxed",
        has_itinerary=False,
    )
    assert parsed.destination == "Krakow"
    assert parsed.start_date == "2026-11-27"
    assert parsed.end_date == "2026-11-29"
    assert parsed.budget == 900.0
    assert parsed.pace == "relaxed"

    parsed_lower = _fallback_parse_chat_turn("I want to visit gdansk", has_itinerary=False)
    assert parsed_lower.destination == "Gdansk"


def test_edit_trip_rejects_out_of_range_edit_scope(client: TestClient) -> None:
    itinerary = client.post(
        "/trip/generate",
        json={
            "destination": "Krakow",
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
            "travelers": 2,
            "budget": 800,
        },
    ).json()
    bad_edit = client.post(
        "/trip/edit",
        json={
            "trip_id": itinerary["trip_id"],
            "current_itinerary": itinerary,
            "user_instruction": "Change day 99",
            "edit_scope": "day_99",
        },
    )
    assert bad_edit.status_code == 400


def test_save_trip_preserves_and_filters_by_user_id(client: TestClient) -> None:
    itin_a = client.post(
        "/trip/generate",
        json={
            "destination": "Krakow",
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
            "travelers": 2,
            "budget": 800,
        },
    ).json()
    itin_b = client.post(
        "/trip/generate",
        json={
            "destination": "Gdansk",
            "start_date": "2026-12-15",
            "end_date": "2026-12-16",
            "travelers": 1,
            "budget": 600,
        },
    ).json()
    client.post("/trip/save", json={"trip_id": itin_a["trip_id"], "itinerary": itin_a, "user_id": "alex"})
    client.post("/trip/save", json={"trip_id": itin_b["trip_id"], "itinerary": itin_b, "user_id": "bob"})

    all_trips = client.get("/trip").json()
    alex_trips = client.get("/trip?user_id=alex").json()
    detail_a = client.get(f"/trip/{itin_a['trip_id']}").json()
    assert all_trips["total"] == 2
    assert alex_trips["total"] == 1
    assert alex_trips["items"][0]["trip_id"] == itin_a["trip_id"]
    assert alex_trips["items"][0]["user_id"] == "alex"
    assert detail_a["user_id"] == "alex"


def test_map_photo_url_never_leaks_api_key(monkeypatch) -> None:
    monkeypatch.setattr(map_service, "GOOGLE_MAPS_API_KEY", "SECRET_TEST_KEY")

    class FakeClient:
        def get(self, url, params=None, follow_redirects=False):
            assert follow_redirects is False
            return httpx.Response(
                302,
                headers={"location": "https://lh3.googleusercontent.com/places/public-photo"},
            )

    resolved = map_service._build_photo_url([{"photo_reference": "abc"}], client=FakeClient())
    assert resolved == "https://lh3.googleusercontent.com/places/public-photo"
    assert "SECRET_TEST_KEY" not in resolved


def test_export_includes_transport_lines(client: TestClient) -> None:
    itinerary = client.post(
        "/trip/generate",
        json={
            "destination": "Krakow",
            "start_date": "2026-12-10",
            "end_date": "2026-12-10",
            "travelers": 2,
            "budget": 500,
        },
    ).json()
    client.post("/trip/save", json={"trip_id": itinerary["trip_id"], "itinerary": itinerary})
    md_resp = client.get(f"/export/{itinerary['trip_id']}/markdown")
    assert md_resp.status_code == 200
    assert "- Transport:" in md_resp.text

    detail = TripDetailResponse(trip_id=itinerary["trip_id"], itinerary=itinerary)
    pdf_bytes = export_service.itinerary_to_pdf_bytes(detail)
    assert pdf_bytes.startswith(b"%PDF-")



def test_guest_memories_never_persist_to_db_and_forward_via_chat(
    client: TestClient, monkeypatch
) -> None:
    # Normalize validator mirrors TripRequest
    chat_req = AgentChatRequest(
        message="Plan Paris",
        guest_memories=["  Vegetarian  ", "", "   ", "x" * 350],
    )
    assert chat_req.guest_memories[0] == "Vegetarian"
    assert len(chat_req.guest_memories) == 2
    assert len(chat_req.guest_memories[1]) == 300

    # Guest /trip/generate must not write anything to DB
    guest_gen = client.post(
        "/trip/generate",
        json={
            "destination": "Krakow",
            "start_date": "2026-12-10",
            "end_date": "2026-12-10",
            "travelers": 2,
            "budget": 500,
            "guest_memories": ["Vegetarian", "Prefers boutique hotels"],
        },
    )
    assert guest_gen.status_code == 200
    assert memory_service.list_user_memories("anonymous").total == 0
    assert memory_service.list_user_memories("guest").total == 0

    # Chat endpoint forwards guest_memories into TripRequest on generation
    captured_requests: list[TripRequest] = []
    orig_generate = chat_service.generate_agent_trip_itinerary

    def spy_generate(trip_request, on_event=None, tracker=None):
        captured_requests.append(trip_request)
        return orig_generate(trip_request, on_event=on_event, tracker=tracker)

    monkeypatch.setattr(chat_service, "generate_agent_trip_itinerary", spy_generate)

    r1 = client.post(
        "/trip/agent/chat",
        json={
            "message": "Visit Gdansk from 2026-12-10 to 2026-12-11 for 2 people, budget $800, no preferences",
            "guest_memories": ["Vegan", "Window seat"],
        },
    )
    assert r1.status_code == 200
    assert r1.json()["status"] == "itinerary_ready"
    assert len(captured_requests) == 1
    assert captured_requests[0].guest_memories == ["Vegan", "Window seat"]
    assert captured_requests[0].user_id is None


def test_multi_city_chat_intake_and_slot_preservation(client: TestClient) -> None:
    parsed = _fallback_parse_chat_turn(
        "One-way trip flying from Warsaw to Miami from 2026-07-01 to 2026-07-07",
        has_itinerary=False,
    )
    assert parsed.origin == "Warsaw"
    assert parsed.destination == "Miami"
    assert parsed.intercity_transport == "flight"
    assert parsed.return_to_origin is False

    parsed_non_city = _fallback_parse_chat_turn("Travel from May to June budget $800", has_itinerary=False)
    assert parsed_non_city.origin is None

    # Turn 1 sets multi-city stops with dates; Turn 2 sends follow-up prefs only; Turn 3 changes duration
    slots = TripSlots()
    slots = chat_service._merge_slots(
        slots,
        ChatTurnAnalysis(
            intent="plan_trip",
            origin="Warsaw",
            destinations=[
                DestinationStop(city="Miami", days=4),
                DestinationStop(city="Los Angeles", days=5),
            ],
            start_date="2026-07-01",
            return_to_origin=False,
            intercity_transport="flight",
        ),
    )
    assert slots.destination == "Miami → Los Angeles"
    assert slots.end_date == "2026-07-09"

    # Follow-up turn mentions single keyword/note without stops -> multi-city stops preserved
    slots = chat_service._merge_slots(
        slots,
        ChatTurnAnalysis(
            intent="plan_trip",
            destination="Miami",
            budget=4000.0,
        ),
    )
    assert len(slots.destinations) == 2
    assert slots.destination == "Miami → Los Angeles"

    # Changing stop durations recomputes stale end_date
    slots = chat_service._merge_slots(
        slots,
        ChatTurnAnalysis(
            intent="plan_trip",
            destinations=[
                DestinationStop(city="Miami", days=3),
                DestinationStop(city="Los Angeles", days=4),
            ],
        ),
    )
    assert slots.end_date == "2026-07-07"

    req = chat_service._slots_to_trip_request(slots, guest_memories=["Aisle seat"])
    assert req.origin == "Warsaw"
    assert [s.city for s in req.destinations] == ["Miami", "Los Angeles"]
    assert req.return_to_origin is False
    assert req.intercity_transport == "flight"
    assert req.guest_memories == ["Aisle seat"]


def test_intercity_service_ocean_island_car_cost_and_booking_url(monkeypatch) -> None:
    fake_coords = {
        "miami": {"city": "Miami", "latitude": 25.7617, "longitude": -80.1918, "country_code": "us", "province": "florida"},
        "nassau": {"city": "Nassau", "latitude": 25.0443, "longitude": -77.3504, "country_code": "bs", "province": "new providence"},
        "los angeles": {"city": "Los Angeles", "latitude": 34.0522, "longitude": -118.2437, "country_code": "us", "province": "california"},
        "honolulu": {"city": "Honolulu", "latitude": 21.3069, "longitude": -157.8583, "country_code": "us", "province": "hawaii"},
        "orlando": {"city": "Orlando", "latitude": 28.5383, "longitude": -81.3792, "country_code": "us", "province": "florida"},
    }
    monkeypatch.setattr(
        intercity_service,
        "geocode_city_global",
        lambda name: fake_coords.get(name.strip().lower()),
    )

    # Google Maps ocean guard: Miami (US) -> Nassau (BS) must reject car
    overseas = intercity_service.estimate_intercity_route("Miami", "Nassau", preferred_mode="car", travelers=2)
    assert overseas["recommended_mode"] in ("flight", "vessel")
    assert overseas["mode_comparison"]["car"]["feasible"] is False

    # Domestic island guard: Los Angeles (CA, US) -> Honolulu (HI, US) must reject car
    island = intercity_service.estimate_intercity_route("Los Angeles", "Honolulu", preferred_mode="car", travelers=2)
    assert island["recommended_mode"] == "flight"
    assert island["mode_comparison"]["car"]["feasible"] is False

    # Car vehicle group cost must be invariant across travelers=1 and travelers=4
    drive_1 = intercity_service.estimate_intercity_route("Miami", "Orlando", preferred_mode="car", travelers=1)
    drive_4 = intercity_service.estimate_intercity_route("Miami", "Orlando", preferred_mode="car", travelers=4)
    assert drive_1["recommended_mode"] == "car"
    assert drive_1["estimated_group_cost_usd"] == drive_4["estimated_group_cost_usd"]
    assert drive_1["estimated_cost_per_person_usd"] > drive_4["estimated_cost_per_person_usd"]

    # Booking URL must detect "direct flight" cleanly
    flight_url = intercity_service.build_intercity_booking_url("Warsaw", "Miami", "direct flight")
    assert "google.com/travel/flights" in flight_url


def test_multicity_leg_departure_days_and_day_allocation() -> None:
    # _expand_fallback_day_cities must not overflow when remaining_days < len(unspecified_stops)
    req_overflow = TripRequest(
        destination="A → B → C → D",
        destinations=[
            DestinationStop(city="A", days=3),
            DestinationStop(city="B"),
            DestinationStop(city="C"),
            DestinationStop(city="D"),
        ],
        start_date=date(2026, 7, 1),
        end_date=date(2026, 7, 4),
        travelers=2,
        budget=1500,
    )
    day_cities = trip_service._expand_fallback_day_cities(req_overflow, 4)
    assert day_cities == ["A", "A", "A", "B"]

    # _build_intercity_legs assigns exact transition departure_day without origin
    req_no_origin = TripRequest(
        destination="Miami → Orlando",
        destinations=[
            DestinationStop(city="Miami", days=2),
            DestinationStop(city="Orlando", days=2),
        ],
        start_date=date(2026, 7, 1),
        end_date=date(2026, 7, 4),
        travelers=2,
        budget=2000,
        intercity_transport="car",
    )
    legs = trip_service._build_intercity_legs(
        req_no_origin,
        llm_draft=None,
        day_count=4,
        travelers=2,
    )
    assert len(legs) == 1
    assert legs[0].from_city == "Miami"
    assert legs[0].to_city == "Orlando"
    assert legs[0].departure_day == 3

    # With origin + return_to_origin=False + uneven stop durations (3d + 4d)
    req_one_way = TripRequest(
        origin="Warsaw",
        destination="Miami → Los Angeles",
        destinations=[
            DestinationStop(city="Miami", days=3),
            DestinationStop(city="Los Angeles", days=4),
        ],
        return_to_origin=False,
        start_date=date(2026, 7, 1),
        end_date=date(2026, 7, 7),
        travelers=2,
        budget=5000,
    )
    one_way_legs = trip_service._build_intercity_legs(
        req_one_way,
        llm_draft=None,
        day_count=7,
        travelers=2,
    )
    assert [(l.from_city, l.to_city, l.departure_day) for l in one_way_legs] == [
        ("Warsaw", "Miami", 1),
        ("Miami", "Los Angeles", 4),
    ]


def test_export_includes_multicity_legs_origin_and_packing_tips(client: TestClient) -> None:
    itinerary = client.post(
        "/trip/generate",
        json={
            "origin": "Warsaw",
            "destination": "Miami → Los Angeles",
            "destinations": [
                {"city": "Miami", "days": 1},
                {"city": "Los Angeles", "days": 1},
            ],
            "return_to_origin": True,
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
            "travelers": 2,
            "budget": 3000,
        },
    ).json()
    itinerary["packing_tips"] = ["Pack reef-safe sunscreen.", "Bring a light jacket for LA evenings."]
    client.post("/trip/save", json={"trip_id": itinerary["trip_id"], "itinerary": itinerary})

    md_resp = client.get(f"/export/{itinerary['trip_id']}/markdown")
    assert md_resp.status_code == 200
    assert "- Origin: Warsaw" in md_resp.text
    assert "## Inter-City Travel Legs" in md_resp.text
    assert "### Day 1 (Miami)" in md_resp.text
    assert "## Packing & Preparation Tips" in md_resp.text
    assert "Pack reef-safe sunscreen." in md_resp.text

    detail = TripDetailResponse(trip_id=itinerary["trip_id"], itinerary=itinerary)
    pdf_bytes = export_service.itinerary_to_pdf_bytes(detail)
    assert pdf_bytes.startswith(b"%PDF-")


def test_chat_with_current_itinerary_hydrates_destination_stops_and_caps_guest_memories(
    client: TestClient, monkeypatch
) -> None:
    itinerary = client.post(
        "/trip/generate",
        json={
            "origin": "Warsaw",
            "destination": "Miami → Los Angeles",
            "destinations": [
                {"city": "Miami", "days": 1},
                {"city": "Los Angeles", "days": 1},
            ],
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
            "travelers": 2,
            "budget": 3000,
        },
    ).json()

    monkeypatch.setattr(
        chat_service,
        "analyze_chat_turn",
        lambda **kwargs: ChatTurnAnalysis(
            intent="question",
            direct_reply="You visit Miami on Day 1 and Los Angeles on Day 2.",
        ),
    )

    resp = client.post(
        "/trip/agent/chat",
        json={
            "message": "Which cities do I visit?",
            "current_itinerary": itinerary,
            "guest_memories": [f"pref_{i}" for i in range(18)],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "answered"
    assert [s["city"] for s in data["extracted_slots"]["destinations"]] == [
        "Miami",
        "Los Angeles",
    ]


def test_fallback_chat_parser_extracts_natural_dates_and_ignores_month_destinations() -> None:
    parsed = _fallback_parse_chat_turn(
        "from Warsaw to Lisbon, Dec 20 to Dec 29",
        has_itinerary=False,
    )
    assert parsed.origin == "Warsaw"
    assert parsed.destination == "Lisbon"
    assert parsed.start_date is not None and parsed.start_date.endswith("-12-20")
    assert parsed.end_date is not None and parsed.end_date.endswith("-12-29")

    parsed_no_comma = _fallback_parse_chat_turn(
        "from Warsaw to Lisbon Dec 20 to Dec 29",
        has_itinerary=False,
    )
    assert parsed_no_comma.origin == "Warsaw"
    assert parsed_no_comma.destination == "Lisbon"
    assert parsed_no_comma.start_date == parsed.start_date
    assert parsed_no_comma.end_date == parsed.end_date

    dates_only = _fallback_parse_chat_turn("Nov 26 to Nov 29", has_itinerary=False)
    assert dates_only.destination is None
    assert dates_only.start_date is not None and dates_only.start_date.endswith("-11-26")
    assert dates_only.end_date is not None and dates_only.end_date.endswith("-11-29")

    may_to_june = _fallback_parse_chat_turn("Travel from May to June budget $800", has_itinerary=False)
    assert may_to_june.origin is None
    assert may_to_june.destination is None

    assert _extract_fallback_dates("Dec 20-29", today=date(2026, 12, 6)) == (
        "2026-12-20",
        "2026-12-29",
    )
    assert _extract_fallback_dates("20 Dec to 29 Dec", today=date(2026, 12, 6)) == (
        "2026-12-20",
        "2026-12-29",
    )
    assert _extract_fallback_dates("Dec 28 to Jan 3", today=date(2026, 12, 6)) == (
        "2026-12-28",
        "2027-01-03",
    )
    assert _extract_fallback_dates("3 days starting Dec 5", today=date(2026, 12, 6)) == (
        "2027-12-05",
        None,
    )


def test_invoke_structured_skips_json_fallback_on_credentials_error() -> None:
    class DefaultCredentialsError(Exception):
        pass

    class DummyStructured:
        def invoke(self, _messages):
            raise DefaultCredentialsError("Your default credentials were not found.")

    class DummyLLM:
        def __init__(self) -> None:
            self.fallback_called = False

        def with_structured_output(self, *_args, **_kwargs):
            return DummyStructured()

        def invoke(self, _messages):
            self.fallback_called = True
            raise AssertionError("Fallback llm.invoke should not be called on auth errors")

    dummy = DummyLLM()
    res = travel_agent._invoke_structured(dummy, ChatTurnAnalysis, [])
    assert res is None
    assert dummy.fallback_called is False


def test_resolve_vertex_credentials_rejects_missing_file(monkeypatch, tmp_path) -> None:
    import app.core.config as config

    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "/nonexistent/path/gcp-key.json")
    assert config.resolve_vertex_credentials() is False

    secrets_dir = tmp_path / "secrets"
    secrets_dir.mkdir()
    key_file = secrets_dir / "gcp.json"
    key_file.write_text('{"type": "service_account", "project_id": "demo"}', encoding="utf-8")

    monkeypatch.delenv("GOOGLE_APPLICATION_CREDENTIALS", raising=False)
    monkeypatch.setattr(config, "BACKEND_DIR", tmp_path)
    assert config.resolve_vertex_credentials() is True
    assert config.os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") == str(key_file)



def test_fallback_intake_extracts_flight_code_and_times() -> None:
    parsed = _fallback_parse_chat_turn(
        "Plan a trip from Warsaw to Beijing Dec 18 to Dec 22 on CA998 19:00 to 01:00+1",
        has_itinerary=False,
    )
    assert parsed.origin == "Warsaw"
    assert parsed.destination == "Beijing"
    assert parsed.outbound_transit_hint == "CA998 19:00 -> 01:00+1"


def test_mandatory_travelers_and_budget_clarification_flow(client: TestClient) -> None:
    r1 = client.post(
        "/trip/agent/chat",
        json={"message": "Trip to Lisbon from 2027-05-10 to 2027-05-14, no preferences"},
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["status"] == "needs_clarification"
    assert d1["missing_mandatory"] == ["travelers", "budget"]
    assert d1["awaiting_optional_preferences"] is False
    assert "travelers" in d1["assistant_message"].lower()
    assert "budget" in d1["assistant_message"].lower()
    sid = d1["session_id"]

    r2 = client.post(
        "/trip/agent/chat",
        json={"session_id": sid, "message": "2 people"},
    )
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["status"] == "needs_clarification"
    assert d2["missing_mandatory"] == ["budget"]
    assert d2["awaiting_optional_preferences"] is False
    assert "budget" in d2["assistant_message"].lower()

    r3 = client.post(
        "/trip/agent/chat",
        json={"session_id": sid, "message": "budget $1800"},
    )
    assert r3.status_code == 200
    d3 = r3.json()
    assert d3["status"] == "needs_clarification"
    assert d3["missing_mandatory"] == []
    assert d3["awaiting_optional_preferences"] is True

    r4 = client.post(
        "/trip/agent/chat",
        json={"session_id": sid, "message": "no preferences"},
    )
    assert r4.status_code == 200
    d4 = r4.json()
    assert d4["status"] == "itinerary_ready"
    assert d4["extracted_slots"]["travelers"] == 2
    assert d4["extracted_slots"]["budget"] == 1800.0


def test_new_landing_suggestions_parse_and_generate_directly(client: TestClient) -> None:
    suggestions = [
        (
            "Trip to Lisbon, May 10–14, 2 people, budget $1800 — watch the sunrise & enjoy sunny coastal views",
            "Lisbon",
            2,
            1800.0,
        ),
        (
            "Weekend in Prague, Jun 12–14, 3 people, budget $1200 — relaxed pace, riverside sunset & cozy cafés",
            "Prague",
            3,
            1200.0,
        ),
        (
            "Holiday in Athens, Jul 5–11, 4 people, budget $4200 — chase the sunshine, Acropolis sunset & local street food",
            "Athens",
            4,
            4200.0,
        ),
    ]
    for prompt, expected_dest, expected_travelers, expected_budget in suggestions:
        parsed = _fallback_parse_chat_turn(prompt, has_itinerary=False)
        assert parsed.destination == expected_dest
        assert parsed.start_date is not None
        assert parsed.end_date is not None
        assert parsed.travelers == expected_travelers
        assert parsed.budget == expected_budget
        assert parsed.preferences or parsed.special_notes

    prefixed = _fallback_parse_chat_turn(
        f"From Ostrava: {suggestions[0][0]}",
        has_itinerary=False,
    )
    assert prefixed.origin == "Ostrava"
    assert prefixed.destination == "Lisbon"
    assert prefixed.travelers == 2
    assert prefixed.budget == 1800.0

    resp = client.post("/trip/agent/chat", json={"message": suggestions[0][0]})
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "itinerary_ready"
    assert data["missing_mandatory"] == []
    assert data["extracted_slots"]["travelers"] == 2
    assert data["extracted_slots"]["budget"] == 1800.0
