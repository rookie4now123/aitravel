from __future__ import annotations

from app.schemas.trip import BudgetBreakdown, DayPlan, HotelItem, Itinerary, SpotItem
from app.services import media_service


def _sample_itinerary() -> Itinerary:
    return Itinerary(
        trip_id="trip_media_1",
        destination="Krakow",
        destinations=["Krakow"],
        summary="Test trip",
        days=[
            DayPlan(
                day_index=1,
                date="2026-12-10",
                city="Krakow",
                theme="Old Town",
                spots=[
                    SpotItem(name="Wawel Castle", description="Historic castle"),
                    SpotItem(name="Free activity / Flexible schedule", description="Rest"),
                ],
                hotel=HotelItem(name="Hotel Stary", level="Luxury"),
            ),
            DayPlan(
                day_index=2,
                date="2026-12-11",
                city="Krakow",
                theme="Flexible",
                spots=[],
                hotel=HotelItem(name="Krakow Comfortable accommodation 1", level="Comfort"),
            ),
        ],
        estimated_budget=500.0,
        budget_breakdown=BudgetBreakdown(
            transport=50.0,
            hotel=250.0,
            meals=120.0,
            tickets=80.0,
            other=0.0,
            total=500.0,
        ),
    )


def test_enrich_itinerary_with_free_media_and_pins_skips_placeholders(monkeypatch) -> None:
    wiki_queries: list[str] = []
    nominatim_queries: list[str] = []

    def fake_fetch_wiki(query: str, width: int = 1000, client=None):
        wiki_queries.append(query)
        if query == "Krakow":
            return "https://upload.wikimedia.org/wikipedia/commons/krakow_hero.jpg", False
        if "Wawel Castle" in query:
            return "https://upload.wikimedia.org/wikipedia/commons/wawel.jpg", False
        return None, False

    def fake_nominatim(place_name: str, city: str, client):
        nominatim_queries.append(place_name)
        if place_name == "Wawel Castle":
            return {
                "latitude": 50.054,
                "longitude": 19.935,
                "address": "Wawel 5, Krakow",
                "poi_id": "12345",
            }, False
        if place_name == "Hotel Stary":
            return {
                "latitude": 50.062,
                "longitude": 19.936,
                "address": "Szczepanska 5, Krakow",
                "poi_id": "67890",
            }, False
        return None, False

    monkeypatch.setattr(media_service, "fetch_wikipedia_image_url", fake_fetch_wiki)
    monkeypatch.setattr(media_service, "_nominatim_geocode_place", fake_nominatim)

    itinerary = _sample_itinerary()
    enriched = media_service.enrich_itinerary_with_free_media_and_pins(itinerary)

    assert enriched.hero_image_url == "https://upload.wikimedia.org/wikipedia/commons/krakow_hero.jpg"
    assert enriched.days[0].spots[0].image_url == "https://upload.wikimedia.org/wikipedia/commons/wawel.jpg"
    assert enriched.days[0].spots[0].latitude == 50.054
    assert enriched.days[0].spots[0].longitude == 19.935
    assert enriched.days[0].spots[0].poi_id == "12345"
    assert enriched.days[0].hotel is not None
    assert enriched.days[0].hotel.latitude == 50.062

    # Generic placeholders must not trigger Wikimedia or Nominatim lookups
    assert enriched.days[0].spots[1].image_url is None
    assert enriched.days[0].spots[1].latitude is None
    assert enriched.days[1].hotel is not None
    assert enriched.days[1].hotel.latitude is None
    assert all("Flexible schedule" not in q for q in wiki_queries)
    assert "Free activity / Flexible schedule" not in nominatim_queries
    assert "Krakow Comfortable accommodation 1" not in nominatim_queries


def test_is_valid_photo_url_filters_flags_svgs_and_gifs() -> None:
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/city.jpg") is True
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/Flag_of_Poland.svg") is False
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/anim.gif") is False
    assert media_service._is_valid_photo_url("not-a-url") is False
