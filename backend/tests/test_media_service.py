from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
from urllib.parse import parse_qs, urlparse

from app.schemas.trip import BudgetBreakdown, DayPlan, HotelItem, Itinerary, SpotItem
from app.services import intercity_service, media_service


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
    hero_queries: list[str] = []
    spot_queries: list[tuple[str, str]] = []
    nominatim_queries: list[str] = []

    def fake_fetch_wiki(query: str, width: int = 1000, client=None):
        hero_queries.append(query)
        if query == "Krakow":
            return "https://upload.wikimedia.org/wikipedia/commons/krakow_hero.jpg", False
        return None, False

    def fake_fetch_spot(spot_name: str, city: str, width: int = 800, client=None, city_geo=None):
        spot_queries.append((spot_name, city))
        if "Wawel Castle" in spot_name:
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

    monkeypatch.setattr(
        media_service,
        "geocode_city_global",
        lambda city: {"city": city, "latitude": 50.0647, "longitude": 19.945},
    )
    monkeypatch.setattr(media_service, "fetch_wikipedia_image_url", fake_fetch_wiki)
    monkeypatch.setattr(media_service, "fetch_verified_spot_photo", fake_fetch_spot)
    monkeypatch.setattr(media_service, "_nominatim_geocode_place", fake_nominatim)

    itinerary = _sample_itinerary()
    itinerary.days[0].spots.append(
        SpotItem(name="Barcelona recommended attractions 1", description="Fallback")
    )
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
    assert enriched.days[0].spots[2].image_url is None
    assert enriched.days[1].hotel is not None
    assert enriched.days[1].hotel.latitude is None
    assert hero_queries == ["Krakow"]
    assert all("Flexible schedule" not in name for name, _ in spot_queries)
    assert all("recommended attractions" not in name for name, _ in spot_queries)
    assert "Free activity / Flexible schedule" not in nominatim_queries
    assert "Krakow Comfortable accommodation 1" not in nominatim_queries


def test_is_valid_photo_url_filters_flags_svgs_and_gifs_without_false_positives() -> None:
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/city.jpg") is True
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/Design_Museum_Barcelona.jpg") is True
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/Iconic_Sagrada_Familia.jpg") is True
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/Flag_of_Poland.svg") is False
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/anim.gif") is False
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/No_selfie_sticks_sign.jpg") is False
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/Warning_sign_metro.png") is False
    assert media_service._is_valid_photo_url("https://upload.wikimedia.org/Barcelona_location_map.png") is False
    assert media_service._is_valid_photo_url("not-a-url") is False


def test_clean_thumbnail_and_accent_folded_title_matching() -> None:
    assert (
        media_service._is_clean_photo_thumbnail(
            {
                "source": "https://upload.wikimedia.org/wikipedia/commons/sagrada_familia.jpg",
                "width": 800,
                "height": 533,
            }
        )
        is True
    )
    # Standard 2:3 vertical landmark photo stays allowed, skinny 1:2 banner/sign is rejected
    assert (
        media_service._is_clean_photo_thumbnail(
            {
                "source": "https://upload.wikimedia.org/wikipedia/commons/sagrada_spire.jpg",
                "width": 533,
                "height": 800,
            }
        )
        is True
    )
    assert (
        media_service._is_clean_photo_thumbnail(
            {
                "source": "https://upload.wikimedia.org/wikipedia/commons/tall_banner.jpg",
                "width": 360,
                "height": 900,
            }
        )
        is False
    )
    assert (
        media_service._is_clean_photo_thumbnail(
            {
                "source": "https://upload.wikimedia.org/wikipedia/commons/tiny_thumb.jpg",
                "width": 200,
                "height": 150,
            }
        )
        is False
    )
    assert media_service._title_matches_query("Sagrada Familia", "Sagrada Família", "Barcelona") is True
    assert media_service._title_matches_query("Tourist attraction", "Barcelona recommended attractions 1", "Barcelona") is False


def test_barcelona_photo_enrichment_integration_rejects_wrong_city_and_signs(monkeypatch) -> None:
    """Real local HTTP server integration test verifying GPS distance and sign guardrails."""
    media_service._photo_mem_cache.clear()
    media_service._geo_mem_cache.clear()

    class FakeWikiAndNominatimHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            parsed = urlparse(self.path)
            qs = parse_qs(parsed.query)

            if parsed.path == "/nominatim":
                q = (qs.get("q") or [""])[0].lower()
                if "barcelona" in q and "," not in q:
                    body = [
                        {
                            "name": "Barcelona",
                            "lat": "41.3874",
                            "lon": "2.1686",
                            "address": {"city": "Barcelona", "country": "Spain", "country_code": "es"},
                        }
                    ]
                else:
                    body = []
                self._send_json(body)
                return

            if parsed.path == "/w/api.php":
                titles = (qs.get("titles") or [""])[0].lower()
                gsrsearch = (qs.get("gsrsearch") or [""])[0].lower()

                if titles == "barcelona":
                    pages = [
                        {
                            "index": 0,
                            "title": "Barcelona",
                            "coordinates": [{"lat": 41.3874, "lon": 2.1686}],
                            "thumbnail": {
                                "source": "https://upload.wikimedia.org/wikipedia/commons/barcelona_skyline.jpg",
                                "width": 1280,
                                "height": 720,
                            },
                        }
                    ]
                elif titles == "sagrada família" or "sagrada" in gsrsearch:
                    pages = [
                        {
                            "index": 0,
                            "title": "Sagrada Familia",
                            "coordinates": [{"lat": 41.4036, "lon": 2.1744}],
                            "thumbnail": {
                                "source": "https://upload.wikimedia.org/wikipedia/commons/sagrada_familia.jpg",
                                "width": 800,
                                "height": 533,
                            },
                        }
                    ]
                elif "times square test" in gsrsearch or titles == "times square test":
                    # Candidate #0 is Times Square NYC (>60km from Barcelona), #1 is Barcelona city article
                    pages = [
                        {
                            "index": 0,
                            "title": "Tourist attraction",
                            "coordinates": [{"lat": 40.7580, "lon": -73.9855}],
                            "thumbnail": {
                                "source": "https://upload.wikimedia.org/wikipedia/commons/times_square_nyc.jpg",
                                "width": 800,
                                "height": 533,
                            },
                        },
                        {
                            "index": 1,
                            "title": "Barcelona",
                            "coordinates": [{"lat": 41.3874, "lon": 2.1686}],
                            "thumbnail": {
                                "source": "https://upload.wikimedia.org/wikipedia/commons/barcelona_skyline.jpg",
                                "width": 800,
                                "height": 533,
                            },
                        },
                    ]
                elif "selfie sign test" in gsrsearch or titles == "selfie sign test":
                    pages = [
                        {
                            "index": 0,
                            "title": "Selfie Sign Test",
                            "coordinates": [{"lat": 41.3900, "lon": 2.1700}],
                            "thumbnail": {
                                "source": "https://upload.wikimedia.org/wikipedia/commons/No_selfie_sticks_sign.jpg",
                                "width": 800,
                                "height": 533,
                            },
                        }
                    ]
                else:
                    pages = []
                self._send_json({"query": {"pages": pages}})
                return

            self.send_response(404)
            self.end_headers()

        def _send_json(self, payload):
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeWikiAndNominatimHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        base_url = f"http://127.0.0.1:{port}"
        monkeypatch.setattr(media_service, "WIKIPEDIA_API_URL", f"{base_url}/w/api.php")
        monkeypatch.setattr(media_service, "NOMINATIM_SEARCH_URL", f"{base_url}/nominatim")
        monkeypatch.setattr(intercity_service, "NOMINATIM_SEARCH_URL", f"{base_url}/nominatim")

        itinerary = Itinerary(
            trip_id="trip_bcn_verify",
            destination="Barcelona",
            destinations=["Barcelona"],
            summary="Barcelona verification trip",
            days=[
                DayPlan(
                    day_index=1,
                    date="2026-12-10",
                    city="Barcelona",
                    theme="Gaudí & Eixample",
                    spots=[
                        SpotItem(name="Sagrada Família", description="Basilica"),
                        SpotItem(name="Times Square Test", description="Should reject NYC coords and city page"),
                        SpotItem(name="Selfie Sign Test", description="Should reject sign filename"),
                        SpotItem(name="Barcelona recommended attractions 1", description="Placeholder"),
                        SpotItem(name="Barcelona Evening Promenade & Sunset Viewpoint", description="Placeholder"),
                    ],
                )
            ],
            estimated_budget=400.0,
            budget_breakdown=BudgetBreakdown(total=400.0),
        )

        enriched = media_service.enrich_itinerary_with_free_media_and_pins(itinerary)
        assert enriched.hero_image_url == "https://upload.wikimedia.org/wikipedia/commons/barcelona_skyline.jpg"
        spots = enriched.days[0].spots
        assert spots[0].image_url == "https://upload.wikimedia.org/wikipedia/commons/sagrada_familia.jpg"
        assert spots[1].image_url is None
        assert spots[2].image_url is None
        assert spots[3].image_url is None
        assert spots[4].image_url is None
    finally:
        server.shutdown()
        server.server_close()
