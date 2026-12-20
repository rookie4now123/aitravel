from __future__ import annotations

from datetime import date

from fastapi.testclient import TestClient

from app.schemas.trip import (
    BudgetBreakdown,
    DayPlan,
    HotelItem,
    Itinerary,
    MealItem,
    SpotItem,
    TransportItem,
    TravelLeg,
    TripDetailResponse,
)
from app.services.export_service import _fold_ics_line, itinerary_to_ics


def _unfold_ics(raw_ics: str) -> str:
    return raw_ics.replace("\r\n ", "")


def test_export_ics_endpoint_and_v1_alias(client: TestClient) -> None:
    generated = client.post(
        "/trip/generate",
        json={
            "destination": "Krakow",
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
            "travelers": 2,
            "budget": 900,
        },
    ).json()
    trip_id = generated["trip_id"]
    client.post(
        "/trip/save",
        json={"trip_id": trip_id, "itinerary": generated, "user_id": "alex"},
    )

    resp = client.get(f"/export/{trip_id}/ics")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/calendar")
    assert "charset=utf-8" in resp.headers["content-type"].lower()
    assert resp.headers["content-disposition"].startswith("attachment;")
    assert f"{trip_id}.ics" in resp.headers["content-disposition"]
    assert resp.text.startswith("BEGIN:VCALENDAR\r\n")
    assert resp.text.endswith("END:VCALENDAR\r\n")
    assert "BEGIN:VEVENT\r\n" in resp.text

    v1_resp = client.get(f"/api/v1/export/{trip_id}/ics")
    assert v1_resp.status_code == 200
    assert v1_resp.headers["content-type"].startswith("text/calendar")
    assert "BEGIN:VCALENDAR\r\n" in v1_resp.text

    assert client.get("/export/nonexistent_trip_id/ics").status_code == 404


def test_ics_escaping_line_folding_and_utf8() -> None:
    long_desc = (
        "Visit Rynek Główny, Wawel Castle; walk along Wisła\\riverbank\n"
        "東京スカイツリーや浅草寺をめぐる充実した一日の観光スケジュールです。"
        "写真撮影スポットと地元の美味しいカフェも含まれています。"
    )
    detail = TripDetailResponse(
        trip_id="trip_utf8",
        itinerary=Itinerary(
            trip_id="trip_utf8",
            destination="Kraków & 東京",
            destinations=["Kraków"],
            summary="Escaping and folding verification.",
            days=[
                DayPlan(
                    day_index=1,
                    date=date(2026, 12, 10),
                    city="Kraków",
                    theme="Old Town",
                    spots=[
                        SpotItem(
                            name="Square, Castle; Tower\\Main",
                            start_time="09:00",
                            end_time="11:00",
                            description=long_desc,
                            address="Rynek Główny 1, Kraków; Poland",
                        )
                    ],
                )
            ],
            budget_breakdown=BudgetBreakdown(total=500),
        ),
    )

    ics_text = itinerary_to_ics(detail, lang="pl")
    assert "\r\n" in ics_text
    assert "\n" not in ics_text.replace("\r\n", "")

    for raw_line in ics_text.split("\r\n"):
        assert len(raw_line.encode("utf-8")) <= 75

    unfolded = _unfold_ics(ics_text)
    assert r"SUMMARY:Square\, Castle\; Tower\\Main" in unfolded
    assert r"LOCATION:Rynek Główny 1\, Kraków\; Poland" in unfolded
    assert r"Rynek Główny\, Wawel Castle\; walk along Wisła\\riverbank\n東京スカイツリー" in unfolded

    folded = _fold_ics_line("DESCRIPTION:" + ("あ" * 40))
    for part in folded.split("\r\n"):
        assert len(part.encode("utf-8")) <= 75
    assert _unfold_ics(folded) == "DESCRIPTION:" + ("あ" * 40)


def test_ics_time_defaults_overnight_transit_meals_hotel_and_booking_urls() -> None:
    detail = TripDetailResponse(
        trip_id="trip_full",
        itinerary=Itinerary(
            trip_id="trip_full",
            destination="Warsaw → Lisbon",
            origin="Warsaw",
            destinations=["Lisbon"],
            summary="Full schedule test.",
            intercity_legs=[
                TravelLeg(
                    from_city="Warsaw",
                    to_city="Lisbon",
                    mode="flight",
                    departure_day=1,
                    departure_date=date(2026, 5, 10),
                    carrier="TAP",
                    service_number="TP 1205",
                    flight_numbers=["TP 1205"],
                    departure_hub="WAW",
                    arrival_hub="LIS",
                    departure_time="19:00",
                    arrival_time="01:00",
                    arrival_day_offset=1,
                    estimated_cost=300,
                    booking_url="https://example.com/flights/tp1205",
                ),
                TravelLeg(
                    from_city="Lisbon",
                    to_city="Warsaw",
                    mode="flight",
                    departure_day=2,
                    departure_date=date(2026, 5, 11),
                    departure_hub="LIS",
                    arrival_hub="WAW",
                    departure_time="16:00",
                    arrival_time="21:30",
                    estimated_cost=280,
                    booking_url="https://example.com/flights/return",
                ),
            ],
            days=[
                DayPlan(
                    day_index=1,
                    date=date(2026, 5, 10),
                    city="Lisbon",
                    theme="Arrival",
                    spots=[
                        SpotItem(
                            name="Overnight Flight TP 1205",
                            kind="transit",
                            start_time="19:00",
                            end_time="01:00",
                            description="Direct flight to Lisbon.",
                        ),
                        SpotItem(
                            name="Alfama Walk",
                            description="Untimed morning walk.",
                            latitude=38.7117,
                            longitude=-9.1303,
                            estimated_cost=12.5,
                        ),
                        SpotItem(
                            name="Belém Tower",
                            description="Second untimed stop.",
                        ),
                    ],
                    meals=[
                        MealItem(
                            name="Time Out Market",
                            meal_type="lunch",
                            estimated_cost=25,
                            address="Av. 24 de Julho 49",
                            latitude=38.7069,
                            longitude=-9.1459,
                        )
                    ],
                    hotel=HotelItem(
                        name="AlmaLusa Baixa",
                        level="Comfort",
                        estimated_cost=190,
                        address="Praça do Município 21",
                        latitude=38.7077,
                        longitude=-9.1396,
                    ),
                    transport=[
                        TransportItem(
                            mode="tram",
                            from_place="Baixa",
                            to_place="Alfama",
                            duration="15 min",
                        )
                    ],
                    notes=["Wear comfortable shoes."],
                ),
                DayPlan(
                    day_index=2,
                    date=date(2026, 5, 11),
                    city="Lisbon",
                    theme="Departure",
                    spots=[],
                    meals=[],
                    hotel=None,
                    transport=[],
                    notes=[],
                ),
            ],
            budget_breakdown=BudgetBreakdown(total=807.5),
        ),
    )

    unfolded = _unfold_ics(itinerary_to_ics(detail, lang="en"))

    # Overnight transit spot rolls DTEND to next calendar day.
    assert "SUMMARY:Overnight Flight TP 1205" in unfolded
    assert "DTSTART:20260510T190000\r\nDTEND:20260511T010000" in unfolded
    assert "https://example.com/flights/tp1205" in unfolded

    # Untimed sightseeing spots advance sequentially from 09:00 without stacking.
    assert "DTSTART:20260510T090000\r\nDTEND:20260510T100000\r\nSUMMARY:Alfama Walk" in unfolded
    assert "DTSTART:20260510T103000\r\nDTEND:20260510T113000\r\nSUMMARY:Belém Tower" in unfolded
    assert "GEO:38.7117;-9.1303" in unfolded
    assert "Estimated Cost: $12.50" in unfolded
    assert "Local Transit: tram (Baixa -> Alfama) · 15 min" in unfolded
    assert "Wear comfortable shoes." in unfolded

    # Meal timed slot and hotel all-day stay marker.
    assert "DTSTART:20260510T123000\r\nDTEND:20260510T133000\r\nSUMMARY:Lunch: Time Out Market" in unfolded
    assert "GEO:38.7069;-9.1459" in unfolded
    assert "DTSTART;VALUE=DATE:20260510\r\nDTEND;VALUE=DATE:20260511\r\nSUMMARY:Stay: AlmaLusa Baixa" in unfolded
    assert "GEO:38.7077;-9.1396" in unfolded

    # Standalone inter-city leg on Day 2 (not duplicated by a transit spot) emits its own event.
    assert "UID:trip_full-leg-1@aitravel" in unfolded
    assert "DTSTART:20260511T160000\r\nDTEND:20260511T213000" in unfolded
    assert "https://example.com/flights/return" in unfolded
    assert "UID:trip_full-leg-0@aitravel" not in unfolded


def test_ics_localization_pl_and_ja(client: TestClient) -> None:
    generated = client.post(
        "/trip/generate",
        json={
            "destination": "Kraków",
            "start_date": "2026-12-10",
            "end_date": "2026-12-10",
            "travelers": 2,
            "budget": 600,
        },
    ).json()
    trip_id = generated["trip_id"]
    client.post(
        "/trip/save",
        json={"trip_id": trip_id, "itinerary": generated},
    )

    resp_pl = client.get(f"/export/{trip_id}/ics?lang=pl")
    assert resp_pl.status_code == 200
    unfolded_pl = _unfold_ics(resp_pl.text)
    assert "X-WR-CALNAME:Kraków Plan podróży" in unfolded_pl

    resp_ja = client.get(f"/export/{trip_id}/ics?lang=ja")
    assert resp_ja.status_code == 200
    unfolded_ja = _unfold_ics(resp_ja.text)
    assert "X-WR-CALNAME:Kraków 旅程" in unfolded_ja
