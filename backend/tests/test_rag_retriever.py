import app.rag.retriever as retriever


def test_retrieve_travel_guide_formats_chunks_as_text(monkeypatch) -> None:
    def fake_search_guide_chunks(query: str, top_k: int = 3) -> list[dict[str, str]]:
        assert query == "Krakow OldTown food"
        assert top_k == 6  # candidate_k = max(top_k * 2, 6) for reranking
        return [
            {
                "source": "krakow_guide.md",
                "title": "Krakow Old Town",
                "text": "Krakow Old Town is great for slow wandering and photography.",
            }
        ]

    monkeypatch.setattr(retriever, "search_guide_chunks", fake_search_guide_chunks)

    results = retriever.retrieve_travel_guide("Krakow OldTown food", top_k=2, destination="Krakow")

    assert results == [
        "[Source: krakow_guide.md | Title: Krakow Old Town]\n"
        "Krakow Old Town is great for slow wandering and photography."
    ]


def test_retrieve_travel_guide_returns_empty_when_no_chunks(monkeypatch) -> None:
    def fake_search_guide_chunks(query: str, top_k: int = 3) -> list[dict[str, str]]:
        assert query == "Mars desert polar expedition"
        assert top_k == 6
        return []

    monkeypatch.setattr(retriever, "search_guide_chunks", fake_search_guide_chunks)

    results = retriever.retrieve_travel_guide("Mars desert polar expedition", top_k=2)

    assert results == []