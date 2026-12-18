from __future__ import annotations

import json
import re
import unicodedata

from app.services.airport_lookup_service import (
    CITY_IATA_MAP_PATH,
    normalize_city_lookup_key,
    resolve_local_iata_codes,
    resolve_local_location_id,
)


def test_city_iata_map_dataset_entries_are_normalized_and_valid() -> None:
    raw = json.loads(CITY_IATA_MAP_PATH.read_text(encoding="utf-8"))
    assert isinstance(raw, dict)
    assert len(raw) >= 200

    iata_re = re.compile(r"^[A-Z]{3}$")
    for city_key, codes in raw.items():
        assert city_key == " ".join(city_key.strip().lower().split())
        if city_key.isascii():
            decomposed = unicodedata.normalize("NFKD", city_key)
            assert not any(unicodedata.combining(ch) for ch in decomposed)
            assert "ł" not in city_key
        assert isinstance(codes, list) and len(codes) >= 1
        for code in codes:
            assert iata_re.fullmatch(code)


def test_resolve_local_iata_passthrough_parenthetical_and_qualifiers() -> None:
    assert resolve_local_iata_codes("WAW") == ["WAW"]
    assert resolve_local_iata_codes("MIA -> JFK") == ["MIA"]
    assert resolve_local_iata_codes("Warsaw (WAW)") == ["WAW"]
    assert resolve_local_iata_codes("Warsaw (Poland)") == ["WAW"]
    assert resolve_local_iata_codes("Lisbon, Portugal") == ["LIS"]
    assert resolve_local_iata_codes("Miami, FL") == ["MIA"]


def test_resolve_local_iata_diacritics_multilingual_and_metro_hubs() -> None:
    assert resolve_local_iata_codes("Kraków") == ["KRK"]
    assert resolve_local_iata_codes("Łódź") == ["LCJ"]
    assert resolve_local_iata_codes("São Paulo") == ["GRU", "CGH"]
    assert resolve_local_iata_codes("Zürich") == ["ZRH"]
    assert resolve_local_iata_codes("München") == ["MUC"]
    assert resolve_local_iata_codes("Warszawa") == ["WAW"]
    assert resolve_local_iata_codes("東京") == ["HND", "NRT"]
    assert resolve_local_iata_codes("北京") == ["PEK", "PKX"]

    assert resolve_local_location_id("New York", allow_multi=True) == "JFK,EWR,LGA"
    assert resolve_local_location_id("New York", allow_multi=False) == "JFK"
    assert resolve_local_location_id("Beijing", allow_multi=True) == "PEK,PKX"
    assert resolve_local_location_id("Beijing", allow_multi=False) == "PEK"

    assert normalize_city_lookup_key("  Łódź, Poland → Warsaw  ") == "lodz"
    assert resolve_local_iata_codes("Ouarzazate") == []
    assert resolve_local_location_id("Timbuktu") is None
