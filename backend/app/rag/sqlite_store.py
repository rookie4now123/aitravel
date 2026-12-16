from __future__ import annotations

from contextlib import closing
from hashlib import md5
import json
import logging
import re
import sqlite3
import threading
import time
import unicodedata

from app.core.config import (
    BACKEND_DIR,
    EMBEDDING_MODEL,
    RAG_DYNAMIC_INGESTION_ENABLED,
    RAG_DYNAMIC_TTL_SECONDS,
    RAG_SQLITE_DB_PATH,
)
from app.rag.embeddings import cosine_similarity, embed_documents_batch, embed_query_text


logger = logging.getLogger(__name__)
DATA_DIR = BACKEND_DIR / "data"

_city_ingest_locks_guard = threading.Lock()
_city_ingest_locks: dict[str, threading.Lock] = {}


def _get_city_ingest_lock(city_key: str) -> threading.Lock:
    with _city_ingest_locks_guard:
        lock = _city_ingest_locks.get(city_key)
        if lock is None:
            lock = threading.Lock()
            _city_ingest_locks[city_key] = lock
        return lock


def _split_markdown_into_chunks(markdown_text: str, source_name: str) -> list[dict[str, str]]:
    """Split Markdown by H2/H3 headers into retrievable chunks."""
    chunks: list[dict[str, str]] = []
    current_title = "Document Start"
    current_lines: list[str] = []

    for line in markdown_text.splitlines():
        stripped = line.strip()
        if stripped.startswith("## ") or stripped.startswith("### "):
            if current_lines:
                chunks.append(
                    {
                        "title": current_title,
                        "text": "\n".join(current_lines).strip(),
                        "source": source_name,
                    }
                )
                current_lines = []
            current_title = stripped.lstrip("#").strip()
        elif stripped:
            current_lines.append(stripped)

    if current_lines:
        chunks.append(
            {
                "title": current_title,
                "text": "\n".join(current_lines).strip(),
                "source": source_name,
            }
        )

    return chunks


def _build_chunk_id(source: str, title: str, text: str) -> str:
    """Generate a stable chunk ID based on source, title, and text."""
    digest = md5(f"{source}|{title}|{text}".encode("utf-8")).hexdigest()
    return f"{source}_{digest}"


def _build_document_text(chunk: dict[str, str]) -> str:
    """Compose title and text into a single string for retrieval."""
    return f"{chunk['title']}\n{chunk['text']}"


def load_guide_chunks() -> list[dict[str, str]]:
    """Read the guide files under backend/data and split them into retrievable chunks."""
    if not DATA_DIR.exists():
        return []

    chunks: list[dict[str, str]] = []
    for guide_file in sorted(DATA_DIR.glob("*.md*")):
        text = guide_file.read_text(encoding="utf-8")
        raw_chunks = _split_markdown_into_chunks(text, guide_file.name)
        for chunk in raw_chunks:
            chunks.append(
                {
                    "id": _build_chunk_id(chunk["source"], chunk["title"], chunk["text"]),
                    "title": chunk["title"],
                    "text": chunk["text"],
                    "source": chunk["source"],
                }
            )
    return chunks


def _extract_keywords(query: str) -> list[str]:
    """Split the query into simple keywords for SQLite FTS and fallback matching."""
    raw_keywords = re.split(r"[\s,，。；;、]+", query)
    return [keyword.strip() for keyword in raw_keywords if keyword.strip()]


def _score_chunk(query: str, chunk_text: str) -> int:
    """Score a chunk based on case-insensitive keyword occurrences."""
    keywords = _extract_keywords(query)
    chunk_lower = chunk_text.lower()
    return sum(1 for keyword in keywords if keyword.lower() in chunk_lower)


def _search_guide_chunks_by_keywords(query: str, top_k: int = 3) -> list[dict[str, str]]:
    """Fallback method: Use keyword matching to search local guide chunks."""
    scored_chunks: list[tuple[int, dict[str, str]]] = []
    for chunk in load_guide_chunks():
        score = _score_chunk(query, _build_document_text(chunk))
        if score > 0:
            scored_chunks.append((score, chunk))

    scored_chunks.sort(key=lambda item: item[0], reverse=True)
    return [chunk for _, chunk in scored_chunks[:top_k]]


def _connect() -> sqlite3.Connection:
    RAG_SQLITE_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(RAG_SQLITE_DB_PATH, timeout=30.0)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL;")
    connection.execute("PRAGMA busy_timeout=30000;")
    return connection


def _ensure_schema(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS guide_chunks (
            id TEXT PRIMARY KEY,
            source TEXT NOT NULL,
            title TEXT NOT NULL,
            text TEXT NOT NULL,
            document_text TEXT NOT NULL,
            origin TEXT NOT NULL DEFAULT 'static',
            city_key TEXT NOT NULL DEFAULT '',
            ingested_at REAL NOT NULL DEFAULT 0
        )
        """
    )
    existing_cols = {
        str(row["name"])
        for row in connection.execute("PRAGMA table_info(guide_chunks)").fetchall()
    }
    if "origin" not in existing_cols:
        connection.execute("ALTER TABLE guide_chunks ADD COLUMN origin TEXT NOT NULL DEFAULT 'static'")
    if "city_key" not in existing_cols:
        connection.execute("ALTER TABLE guide_chunks ADD COLUMN city_key TEXT NOT NULL DEFAULT ''")
    if "ingested_at" not in existing_cols:
        connection.execute("ALTER TABLE guide_chunks ADD COLUMN ingested_at REAL NOT NULL DEFAULT 0")

    connection.execute(
        """
        CREATE VIRTUAL TABLE IF NOT EXISTS guide_chunks_fts
        USING fts5(
            id UNINDEXED,
            source UNINDEXED,
            title,
            text,
            tokenize = 'unicode61'
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS guide_chunk_embeddings (
            chunk_id TEXT PRIMARY KEY,
            model TEXT NOT NULL,
            vector_json TEXT NOT NULL
        )
        """
    )
    connection.commit()


def _prune_expired_dynamic_chunks(connection: sqlite3.Connection, cutoff_ts: float) -> None:
    connection.execute(
        """
        DELETE FROM guide_chunks_fts
        WHERE id IN (
            SELECT id FROM guide_chunks
            WHERE origin != 'static' AND ingested_at < ?
        )
        """,
        (cutoff_ts,),
    )
    connection.execute(
        "DELETE FROM guide_chunks WHERE origin != 'static' AND ingested_at < ?",
        (cutoff_ts,),
    )


def ingest_guide_chunks_to_sqlite() -> int:
    """
    Write local static guide chunks into SQLite FTS index and incrementally compute/cache
    semantic embeddings while preserving fresh dynamically ingested city chunks.
    """
    chunks = load_guide_chunks()
    now_ts = time.time()
    cutoff_ts = now_ts - RAG_DYNAMIC_TTL_SECONDS

    with closing(_connect()) as connection:
        _ensure_schema(connection)

        existing_rows = connection.execute(
            "SELECT chunk_id FROM guide_chunk_embeddings WHERE model = ?",
            (EMBEDDING_MODEL,),
        ).fetchall()
        cached_ids = {str(row["chunk_id"]) for row in existing_rows}

        chunks_to_embed = [c for c in chunks if c["id"] not in cached_ids]
        new_embeddings: list[tuple[str, str]] = []
        if chunks_to_embed:
            texts = [_build_document_text(c) for c in chunks_to_embed]
            vectors = embed_documents_batch(texts)
            for chunk, vec in zip(chunks_to_embed, vectors):
                if vec is not None:
                    new_embeddings.append((chunk["id"], json.dumps(vec)))
            logger.info(
                "Embedded %d/%d new RAG chunks using %s.",
                len(new_embeddings),
                len(chunks_to_embed),
                EMBEDDING_MODEL,
            )

        with connection:
            _prune_expired_dynamic_chunks(connection, cutoff_ts)
            connection.execute(
                "DELETE FROM guide_chunks_fts WHERE id IN (SELECT id FROM guide_chunks WHERE origin = 'static')"
            )
            connection.execute("DELETE FROM guide_chunks WHERE origin = 'static'")

            for chunk in chunks:
                document_text = _build_document_text(chunk)
                connection.execute(
                    """
                    INSERT INTO guide_chunks (id, source, title, text, document_text, origin, city_key, ingested_at)
                    VALUES (?, ?, ?, ?, ?, 'static', '', ?)
                    """,
                    (
                        chunk["id"],
                        chunk["source"],
                        chunk["title"],
                        chunk["text"],
                        document_text,
                        now_ts,
                    ),
                )
                connection.execute(
                    """
                    INSERT INTO guide_chunks_fts (id, source, title, text)
                    VALUES (?, ?, ?, ?)
                    """,
                    (chunk["id"], chunk["source"], chunk["title"], chunk["text"]),
                )

            for chunk_id, vec_json in new_embeddings:
                connection.execute(
                    """
                    INSERT INTO guide_chunk_embeddings (chunk_id, model, vector_json)
                    VALUES (?, ?, ?)
                    ON CONFLICT(chunk_id) DO UPDATE SET
                        model = excluded.model,
                        vector_json = excluded.vector_json
                    """,
                    (chunk_id, EMBEDDING_MODEL, vec_json),
                )

            connection.execute(
                "DELETE FROM guide_chunk_embeddings WHERE chunk_id NOT IN (SELECT id FROM guide_chunks)"
            )

    return len(chunks)


def _split_wikivoyage_section_chunks(
    page_title: str,
    section_name: str,
    body: str,
    max_chars: int = 1200,
) -> list[tuple[str, str]]:
    """Split a long Wikivoyage section into retrieval-sized chunks along line/sentence bounds."""
    clean_body = body.strip()
    if not clean_body:
        return []

    base_title = f"{page_title} - {section_name}"
    if len(clean_body) <= max_chars:
        return [(base_title, clean_body)]

    paragraphs = [p.strip() for p in clean_body.splitlines() if p.strip()]
    parts: list[str] = []
    buf: list[str] = []
    buf_len = 0

    for para in paragraphs:
        if buf and buf_len + len(para) + 1 > max_chars:
            parts.append("\n".join(buf))
            buf = [para]
            buf_len = len(para)
        else:
            buf.append(para)
            buf_len += len(para) + (1 if buf_len > 0 else 0)
    if buf:
        parts.append("\n".join(buf))

    results: list[tuple[str, str]] = []
    for idx, part in enumerate(parts):
        title = base_title if len(parts) == 1 else f"{base_title} ({idx + 1})"
        results.append((title, part))
    return results


def _fold_text(value: str) -> str:
    """Fold Unicode diacritics (including Polish ł/Ł) and apostrophes to lowercase ASCII for reliable city matching."""
    replaced = value.replace("ł", "l").replace("Ł", "L").replace("'", "").replace("’", "")
    return (
        unicodedata.normalize("NFKD", replaced)
        .encode("ascii", "ignore")
        .decode("ascii")
        .lower()
        .strip()
    )


def _load_all_indexed_chunks_with_vectors(ttl_seconds: int | None = None) -> list[dict]:
    """Load fresh guide chunks along with their cached semantic embedding vectors."""
    effective_ttl = RAG_DYNAMIC_TTL_SECONDS if ttl_seconds is None else ttl_seconds
    cutoff_ts = time.time() - effective_ttl

    if RAG_SQLITE_DB_PATH.exists():
        try:
            with closing(_connect()) as connection:
                _ensure_schema(connection)
                rows = connection.execute(
                    """
                    SELECT
                        c.id,
                        c.source,
                        c.title,
                        c.text,
                        c.origin,
                        c.city_key,
                        c.ingested_at,
                        e.vector_json
                    FROM guide_chunks AS c
                    LEFT JOIN guide_chunk_embeddings AS e
                        ON e.chunk_id = c.id AND e.model = ?
                    WHERE c.origin = 'static' OR c.ingested_at >= ?
                    """,
                    (EMBEDDING_MODEL, cutoff_ts),
                ).fetchall()
                if rows:
                    results: list[dict] = []
                    for row in rows:
                        vec = (
                            json.loads(str(row["vector_json"]))
                            if row["vector_json"]
                            else None
                        )
                        results.append(
                            {
                                "id": str(row["id"]),
                                "source": str(row["source"]),
                                "title": str(row["title"]),
                                "text": str(row["text"]),
                                "origin": str(row["origin"] or "static"),
                                "city_key": str(row["city_key"] or ""),
                                "ingested_at": float(row["ingested_at"] or 0.0),
                                "vector": vec,
                            }
                        )
                    return results
        except sqlite3.Error:
            pass

    return [
        {
            "id": c["id"],
            "source": c["source"],
            "title": c["title"],
            "text": c["text"],
            "origin": "static",
            "city_key": "",
            "ingested_at": 0.0,
            "vector": None,
        }
        for c in load_guide_chunks()
    ]


def _filter_city_chunks(chunks: list[dict], folded_city: str) -> list[dict]:
    return [
        chunk
        for chunk in chunks
        if chunk.get("city_key") == folded_city
        or folded_city in _fold_text(chunk["source"])
        or folded_city in _fold_text(chunk["title"])
    ]


def has_fresh_city_chunks(city: str, ttl_seconds: int | None = None) -> bool:
    """Return True if static or fresh dynamic chunks exist for `city`."""
    folded_city = _fold_text(city)
    if not folded_city:
        return False
    all_chunks = _load_all_indexed_chunks_with_vectors(ttl_seconds=ttl_seconds)
    return len(_filter_city_chunks(all_chunks, folded_city)) > 0


def ingest_wikivoyage_city_to_sqlite(city: str, ttl_seconds: int | None = None) -> int:
    """Fetch Wikivoyage sections for `city`, chunk, embed, and upsert into SQLite RAG store."""
    from app.services.wikivoyage_service import fetch_full_wikivoyage_guide

    folded_city = _fold_text(city)
    if not folded_city:
        return 0

    lock = _get_city_ingest_lock(folded_city)
    with lock:
        if has_fresh_city_chunks(city, ttl_seconds=ttl_seconds):
            return len(_filter_city_chunks(_load_all_indexed_chunks_with_vectors(ttl_seconds=ttl_seconds), folded_city))

        try:
            guide = fetch_full_wikivoyage_guide(city)
        except Exception as exc:
            logger.warning("Dynamic Wikivoyage RAG ingestion failed for '%s': %s", city, exc)
            return 0

        if not guide or not guide.get("sections"):
            return 0

        page_title = str(guide.get("page_title") or city.strip())
        source_name = f"wikivoyage:{folded_city}"
        now_ts = time.time()

        raw_chunks: list[dict[str, str]] = []
        for sec_name, sec_body in guide["sections"].items():
            for chunk_title, chunk_text in _split_wikivoyage_section_chunks(
                page_title, str(sec_name), str(sec_body)
            ):
                chunk_id = _build_chunk_id(source_name, chunk_title, chunk_text)
                raw_chunks.append(
                    {
                        "id": chunk_id,
                        "source": source_name,
                        "title": chunk_title,
                        "text": chunk_text,
                    }
                )

        if not raw_chunks:
            return 0

        vectors = embed_documents_batch([_build_document_text(c) for c in raw_chunks])
        with closing(_connect()) as connection:
            _ensure_schema(connection)
            with connection:
                connection.execute(
                    """
                    DELETE FROM guide_chunks_fts
                    WHERE id IN (
                        SELECT id FROM guide_chunks
                        WHERE origin = 'wikivoyage' AND city_key = ?
                    )
                    """,
                    (folded_city,),
                )
                connection.execute(
                    "DELETE FROM guide_chunks WHERE origin = 'wikivoyage' AND city_key = ?",
                    (folded_city,),
                )

                for chunk, vec in zip(raw_chunks, vectors):
                    doc_text = _build_document_text(chunk)
                    connection.execute(
                        """
                        INSERT INTO guide_chunks (id, source, title, text, document_text, origin, city_key, ingested_at)
                        VALUES (?, ?, ?, ?, ?, 'wikivoyage', ?, ?)
                        ON CONFLICT(id) DO UPDATE SET
                            source = excluded.source,
                            title = excluded.title,
                            text = excluded.text,
                            document_text = excluded.document_text,
                            origin = 'wikivoyage',
                            city_key = excluded.city_key,
                            ingested_at = excluded.ingested_at
                        """,
                        (
                            chunk["id"],
                            chunk["source"],
                            chunk["title"],
                            chunk["text"],
                            doc_text,
                            folded_city,
                            now_ts,
                        ),
                    )
                    connection.execute(
                        """
                        INSERT INTO guide_chunks_fts (id, source, title, text)
                        VALUES (?, ?, ?, ?)
                        """,
                        (chunk["id"], chunk["source"], chunk["title"], chunk["text"]),
                    )
                    if vec is not None:
                        connection.execute(
                            """
                            INSERT INTO guide_chunk_embeddings (chunk_id, model, vector_json)
                            VALUES (?, ?, ?)
                            ON CONFLICT(chunk_id) DO UPDATE SET
                                model = excluded.model,
                                vector_json = excluded.vector_json
                            """,
                            (chunk["id"], EMBEDDING_MODEL, json.dumps(vec)),
                        )

                connection.execute(
                    "DELETE FROM guide_chunk_embeddings WHERE chunk_id NOT IN (SELECT id FROM guide_chunks)"
                )

        logger.info("Dynamically ingested %d Wikivoyage chunks for city '%s'.", len(raw_chunks), city)
        return len(raw_chunks)


def _build_fts_query(query: str) -> str:
    terms = _extract_keywords(query)
    quoted_terms = [f'"{term.replace(chr(34), chr(34) + chr(34))}"' for term in terms]
    return " OR ".join(quoted_terms)


def _search_guide_chunks_by_sqlite(query: str, top_k: int = 3) -> list[dict[str, str]]:
    """Search the ingested guide chunks using SQLite FTS first."""
    fts_query = _build_fts_query(query)
    if not fts_query or not RAG_SQLITE_DB_PATH.exists():
        return []

    cutoff_ts = time.time() - RAG_DYNAMIC_TTL_SECONDS
    try:
        with closing(_connect()) as connection:
            _ensure_schema(connection)
            row = connection.execute("SELECT COUNT(*) AS count FROM guide_chunks").fetchone()
            if row is None or row["count"] == 0:
                return []

            rows = connection.execute(
                """
                SELECT
                    c.source,
                    c.title,
                    c.text,
                    bm25(guide_chunks_fts) AS rank
                FROM guide_chunks_fts
                JOIN guide_chunks AS c ON c.id = guide_chunks_fts.id
                WHERE guide_chunks_fts MATCH ?
                  AND (c.origin = 'static' OR c.ingested_at >= ?)
                ORDER BY rank
                LIMIT ?
                """,
                (fts_query, cutoff_ts, top_k),
            ).fetchall()
    except sqlite3.Error:
        return []

    return [
        {
            "source": str(row["source"]),
            "title": str(row["title"]),
            "text": str(row["text"]),
        }
        for row in rows
    ]


def search_guide_chunks(query: str, top_k: int = 3) -> list[dict[str, str]]:
    """Legacy FTS + keyword search used by the workflow pipeline."""
    sqlite_results = _search_guide_chunks_by_sqlite(query=query, top_k=top_k)
    if sqlite_results:
        return sqlite_results
    return _search_guide_chunks_by_keywords(query=query, top_k=top_k)


def search_guide_chunks_for_city(
    city: str,
    topic: str = "",
    top_k: int = 5,
    auto_ingest: bool = False,
) -> list[dict[str, str]]:
    """
    Strictly retrieve local guide chunks that belong to `city` (zero cross-city leakage),
    optionally dynamically ingesting from Wikivoyage on cache miss, ranked via Hybrid Search
    (70% Semantic Vector Cosine Similarity + 30% Lexical Match).
    """
    folded_city = _fold_text(city)
    if not folded_city:
        return []

    all_chunks = _load_all_indexed_chunks_with_vectors()
    city_chunks = _filter_city_chunks(all_chunks, folded_city)
    if not city_chunks and auto_ingest and RAG_DYNAMIC_INGESTION_ENABLED:
        ingested = ingest_wikivoyage_city_to_sqlite(city)
        if ingested > 0:
            all_chunks = _load_all_indexed_chunks_with_vectors()
            city_chunks = _filter_city_chunks(all_chunks, folded_city)

    if not city_chunks:
        return []

    semantic_query = f"{city} {topic}".strip()
    has_vectors = any(chunk.get("vector") is not None for chunk in city_chunks)
    query_vector = embed_query_text(semantic_query) if has_vectors else None
    use_semantic = query_vector is not None

    topic_keywords = [_fold_text(kw) for kw in _extract_keywords(topic) if _fold_text(kw)]
    raw_lexical_scores: list[float] = []
    for chunk in city_chunks:
        title_folded = _fold_text(chunk["title"])
        text_folded = _fold_text(chunk["text"])
        lex = 0.0
        for kw in topic_keywords:
            if kw in title_folded:
                lex += 4.0
            if kw in text_folded:
                lex += 1.0
        if any(term in title_folded for term in ("attraction", "spot", "itinerary", "food", "eat", "highlight")):
            lex += 1.0
        raw_lexical_scores.append(lex)

    max_lex = max(raw_lexical_scores) if raw_lexical_scores else 1.0
    if max_lex <= 0:
        max_lex = 1.0

    scored: list[tuple[float, int, dict[str, str]]] = []
    for index, (chunk, lex_score) in enumerate(zip(city_chunks, raw_lexical_scores)):
        title_folded = _fold_text(chunk["title"])
        lex_norm = lex_score / max_lex
        noise_penalty = -0.35 if title_folded in ("document start", "initial chunk") else 0.0

        if use_semantic and chunk.get("vector") is not None:
            sem_score = cosine_similarity(query_vector, chunk["vector"])
            final_score = (0.70 * sem_score) + (0.30 * lex_norm) + noise_penalty
            mode = "hybrid_semantic"
        else:
            final_score = lex_norm + noise_penalty
            mode = "lexical"

        scored.append(
            (
                final_score,
                -index,
                {
                    "source": chunk["source"],
                    "title": chunk["title"],
                    "text": chunk["text"],
                    "match_mode": mode,
                },
            )
        )

    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return [chunk for _, _, chunk in scored[:top_k]]
