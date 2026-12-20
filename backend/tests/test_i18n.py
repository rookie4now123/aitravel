from __future__ import annotations

from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.i18n import (
    SUPPORTED_LANGUAGES,
    contains_cjk,
    get_chat_message,
    get_export_labels,
    normalize_language,
    resolve_language,
    translate_weather_code,
)
from app.services import weather_service


def test_language_normalization_and_accept_language_negotiation() -> None:
    assert normalize_language("pl-PL") == "pl"
    assert normalize_language("pt_BR") == "pt"
    assert normalize_language("JA-jp") == "ja"
    assert normalize_language("zh-CN") is None

    assert resolve_language("de", "fr-FR,fr;q=0.9") == "de"
    assert resolve_language(None, "zh-CN,ja;q=0.8,en;q=0.5") == "ja"
    assert resolve_language(None, "es-ES;q=0.4,pl-PL;q=0.9") == "pl"
    assert resolve_language("xx", "yy") == "en"
    assert contains_cjk("東京の旅") is True
    assert contains_cjk("Kraków") is False


def test_all_seven_languages_have_chat_export_and_weather_translations() -> None:
    assert set(SUPPORTED_LANGUAGES) == {"en", "pl", "es", "pt", "de", "fr", "ja"}
    for lang in SUPPORTED_LANGUAGES:
        msg = get_chat_message(
            lang,
            "itinerary_ready",
            day_count=3,
            destination="Kraków",
            start_date="2026-12-10",
            end_date="2026-12-12",
            budget=1200.0,
            travelers=2,
        )
        assert "Kraków" in msg
        assert get_chat_message(lang, "missing_all")
        missing_travelers = get_chat_message(lang, "missing_field_travelers")
        missing_budget = get_chat_message(lang, "missing_field_budget")
        assert get_chat_message(lang, "missing_field_destination")
        assert get_chat_message(lang, "missing_field_dates")
        assert missing_travelers
        assert missing_budget
        assert get_chat_message(
            lang,
            "missing_fields",
            missing_fields=f"{missing_travelers}, {missing_budget}",
        )
        assert get_chat_message(
            lang,
            "missing_fields_with_destination",
            destination="Kraków",
            duration_hint=" (3)",
            missing_fields=missing_travelers,
        )
        assert get_chat_message(
            lang,
            "missing_fields_with_trip",
            destination="Kraków",
            start_date="2026-12-10",
            end_date="2026-12-12",
            missing_fields=missing_budget,
        )
        assert get_chat_message(
            lang,
            "date_error_with_missing",
            date_error="Invalid dates.",
            missing_fields=missing_budget,
        )
        labels = get_export_labels(lang)
        assert labels["budget_breakdown"]
        assert labels["origin"]
        assert labels["transport_local"]
        assert labels["estimated_cost"]
        assert labels["booking_link"]
        assert labels["hotel_stay"]
        assert labels["local_transit"]
        assert translate_weather_code(0, lang)


def test_generate_trip_persists_resolved_language_and_localizes_exports(client: TestClient) -> None:
    payload = {
        "origin": "Warszawa",
        "destination": "Kraków",
        "start_date": "2026-12-10",
        "end_date": "2026-12-11",
        "travelers": 2,
        "budget": 900,
        "language": "pl-PL",
    }
    gen_resp = client.post("/trip/generate", json=payload)
    assert gen_resp.status_code == 200
    itinerary = gen_resp.json()
    assert itinerary["language"] == "pl"

    save_resp = client.post(
        "/trip/save",
        json={"trip_id": itinerary["trip_id"], "itinerary": itinerary},
    )
    assert save_resp.status_code == 200

    # Export without ?lang= uses saved itinerary.language ('pl')
    md_pl = client.get(f"/export/{itinerary['trip_id']}/markdown")
    assert md_pl.status_code == 200
    assert "# Kraków Plan podróży" in md_pl.text
    assert "- Punkt startowy: Warszawa" in md_pl.text
    assert "## Podział budżetu" in md_pl.text

    # Explicit ?lang=ja overrides saved language and produces valid CJK PDF
    md_ja = client.get(f"/export/{itinerary['trip_id']}/markdown?lang=ja")
    assert md_ja.status_code == 200
    assert "# Kraków 旅程" in md_ja.text
    assert "## 予算内訳" in md_ja.text

    pdf_ja = client.get(f"/export/{itinerary['trip_id']}/pdf?lang=ja")
    assert pdf_ja.status_code == 200
    assert pdf_ja.content.startswith(b"%PDF-")

    ics_ja = client.get(f"/export/{itinerary['trip_id']}/ics?lang=ja")
    assert ics_ja.status_code == 200
    assert ics_ja.headers["content-type"].startswith("text/calendar")
    assert "BEGIN:VCALENDAR\r\n" in ics_ja.text
    assert "X-WR-CALNAME:Kraków 旅程" in ics_ja.text.replace("\r\n ", "")


def test_generate_trip_uses_accept_language_when_body_language_omitted(client: TestClient) -> None:
    resp = client.post(
        "/trip/generate",
        json={
            "destination": "Paris",
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
            "travelers": 1,
            "budget": 700,
        },
        headers={"Accept-Language": "fr-FR,fr;q=0.9,en;q=0.7"},
    )
    assert resp.status_code == 200
    assert resp.json()["language"] == "fr"


def test_agent_chat_localizes_clarification_and_ready_messages(client: TestClient) -> None:
    r1 = client.post(
        "/trip/agent/chat",
        json={"message": "Cześć", "language": "pl"},
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["language"] == "pl"
    assert d1["status"] == "needs_clarification"
    assert d1["missing_mandatory"] == ["destination", "dates", "travelers", "budget"]
    assert "podróż" in d1["assistant_message"].lower()

    r2 = client.post(
        "/trip/agent/chat",
        json={
            "session_id": d1["session_id"],
            "message": "Visit Krakow from 2026-12-10 to 2026-12-11, 2 osoby, budżet $900, brak preferencji",
            "language": "pl",
        },
    )
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["language"] == "pl"
    assert d2["status"] == "itinerary_ready"
    assert d2["extracted_slots"]["travelers"] == 2
    assert d2["extracted_slots"]["budget"] == 900.0
    assert d2["itinerary"]["language"] == "pl"
    assert "gotowy" in d2["assistant_message"].lower()


def test_weather_forecast_shares_cache_and_localizes_by_lang(client: TestClient) -> None:
    cached_store: dict[str, dict] = {}
    sample = {
        "city": "Tokyo",
        "province": "Tokyo",
        "adcode": None,
        "report_time": "2026-12-10T00:00:00+00:00",
        "days": [
            {
                "date": "2026-12-10",
                "week": "Thursday",
                "weather_code": 61,
                "day_weather": "Slight rain",
                "night_weather": "Slight rain",
                "day_temp": "12",
                "night_temp": "6",
                "day_wind": "NE",
                "night_wind": "NE",
            }
        ],
    }
    with (
        patch.object(weather_service, "GOOGLE_MAPS_API_KEY", ""),
        patch.object(weather_service, "get_cached_json", side_effect=lambda k: cached_store.get(k)),
        patch.object(weather_service, "set_cached_json", side_effect=lambda k, v, **kw: cached_store.__setitem__(k, v)),
        patch.object(weather_service, "_fetch_open_meteo_weather", return_value=sample) as mock_fetch,
    ):
        resp_ja = client.get("/weather/forecast?city=Tokyo&lang=ja")
        resp_de = client.get("/weather/forecast?city=Tokyo&lang=de")

    assert mock_fetch.call_count == 1
    assert resp_ja.status_code == 200
    assert resp_ja.json()["days"][0]["day_weather"] == "小雨"
    assert resp_de.status_code == 200
    assert resp_de.json()["days"][0]["day_weather"] == "Leichter Regen"
