from __future__ import annotations

import json

from langchain_core.tools import tool

from app.core.config import RAG_DYNAMIC_INGESTION_ENABLED
from app.rag.sqlite_store import search_guide_chunks_for_city


@tool
def search_local_guide(city: str, topic: str = "") -> str:
    """
    Search curated local travel guides stored in SQLite for a specific city and optional topic
    (e.g., 'food museums sunset old town').
    Always call this first for local insider recommendations.
    Only returns guides that strictly match the requested city. If `found` is false,
    call `fetch_wikivoyage_guide` to retrieve a live community travel guide.
    """
    try:
        chunks = search_guide_chunks_for_city(
            city=city,
            topic=topic,
            top_k=5,
            auto_ingest=RAG_DYNAMIC_INGESTION_ENABLED,
        )
        if not chunks:
            return json.dumps(
                {
                    "city": city,
                    "topic": topic,
                    "found": False,
                    "chunks": [],
                    "message": (
                        f"No curated local guide exists for '{city}'. "
                        f"Use fetch_wikivoyage_guide(city='{city}') to fetch a live travel guide."
                    ),
                },
                ensure_ascii=False,
            )

        formatted_chunks = [
            {
                "source": chunk["source"],
                "title": chunk["title"],
                "content": chunk["text"],
            }
            for chunk in chunks
        ]
        return json.dumps(
            {
                "city": city,
                "topic": topic,
                "found": True,
                "count": len(formatted_chunks),
                "chunks": formatted_chunks,
            },
            ensure_ascii=False,
        )
    except Exception as exc:
        return json.dumps(
            {
                "city": city,
                "topic": topic,
                "found": False,
                "error": f"Local guide search failed: {exc}",
            },
            ensure_ascii=False,
        )