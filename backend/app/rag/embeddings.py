from __future__ import annotations

from collections import OrderedDict
from hashlib import md5
import logging
import math
import threading

from app.core.config import (
    EMBEDDING_DIMENSIONS,
    EMBEDDING_LOCATION,
    EMBEDDING_MODEL,
    GOOGLE_CLOUD_PROJECT,
    LLM_API_KEY,
    LLM_USE_VERTEXAI,
    REDIS_RAG_TTL_SECONDS,
    resolve_vertex_credentials,
)
from app.services.cache_service import get_cached_json, set_cached_json


logger = logging.getLogger(__name__)

_emb_lock = threading.Lock()
_emb_client = None
_emb_init_failed = False

_query_cache_lock = threading.Lock()
_query_cache: OrderedDict[str, list[float]] = OrderedDict()
_MAX_QUERY_CACHE = 256
_BATCH_SIZE = 32


def _get_embeddings_client():
    """Lazy-load GoogleGenerativeAIEmbeddings using Vertex AI or Gemini API key."""
    global _emb_client
    global _emb_init_failed

    if _emb_client is not None:
        return _emb_client
    if _emb_init_failed:
        return None

    with _emb_lock:
        if _emb_client is not None:
            return _emb_client
        if _emb_init_failed:
            return None

        try:
            from langchain_google_genai import GoogleGenerativeAIEmbeddings
        except ImportError:
            logger.warning("langchain-google-genai is unavailable; semantic embeddings disabled.")
            _emb_init_failed = True
            return None

        if LLM_USE_VERTEXAI and GOOGLE_CLOUD_PROJECT and resolve_vertex_credentials():
            try:
                _emb_client = GoogleGenerativeAIEmbeddings(
                    model=EMBEDDING_MODEL,
                    vertexai=True,
                    project=GOOGLE_CLOUD_PROJECT,
                    location=EMBEDDING_LOCATION,
                )
                return _emb_client
            except Exception as exc:
                logger.warning("Vertex AI embeddings init failed: %s", exc)

        if LLM_API_KEY:
            try:
                _emb_client = GoogleGenerativeAIEmbeddings(
                    model=EMBEDDING_MODEL,
                    google_api_key=LLM_API_KEY,
                )
                return _emb_client
            except Exception as exc:
                logger.warning("Gemini API key embeddings init failed: %s", exc)

        _emb_init_failed = True
        return None


def _truncate_and_normalize(vector: list[float]) -> list[float]:
    """Apply Matryoshka dimension truncation (768d) and L2 normalization for fast cosine similarity."""
    if EMBEDDING_DIMENSIONS > 0 and len(vector) > EMBEDDING_DIMENSIONS:
        vector = vector[:EMBEDDING_DIMENSIONS]
    norm = math.sqrt(sum(x * x for x in vector))
    if norm <= 1e-12:
        return [float(x) for x in vector]
    return [round(float(x) / norm, 6) for x in vector]


def cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
    """Compute pure-Python cosine similarity in [-1.0, 1.0]."""
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a <= 1e-12 or norm_b <= 1e-12:
        return 0.0
    return dot / (norm_a * norm_b)


def _normalize_text(text: str) -> str:
    return " ".join(text.strip().split())


def embed_query_text(text: str) -> list[float] | None:
    """Embed a single search query or memory string with L1 memory + L2 Redis caching."""
    normalized = _normalize_text(text)
    if not normalized:
        return None

    digest = md5(
        f"{EMBEDDING_MODEL}|{EMBEDDING_DIMENSIONS}|{normalized.lower()}".encode("utf-8")
    ).hexdigest()

    with _query_cache_lock:
        if digest in _query_cache:
            _query_cache.move_to_end(digest)
            return _query_cache[digest]

    redis_key = f"rag:emb:{digest}"
    cached = get_cached_json(redis_key)
    if isinstance(cached, list) and cached:
        vec = [float(x) for x in cached]
        with _query_cache_lock:
            _query_cache[digest] = vec
            while len(_query_cache) > _MAX_QUERY_CACHE:
                _query_cache.popitem(last=False)
        return vec

    client = _get_embeddings_client()
    if client is None:
        return None

    try:
        raw_vector = client.embed_query(normalized)
        vec = _truncate_and_normalize([float(x) for x in raw_vector])
    except Exception as exc:
        logger.warning("Query embedding failed, falling back to lexical search: %s", exc)
        return None

    set_cached_json(redis_key, vec, expire_seconds=REDIS_RAG_TTL_SECONDS)
    with _query_cache_lock:
        _query_cache[digest] = vec
        _query_cache.move_to_end(digest)
        while len(_query_cache) > _MAX_QUERY_CACHE:
            _query_cache.popitem(last=False)
    return vec


def embed_documents_batch(texts: list[str]) -> list[list[float] | None]:
    """Embed a list of document chunks in batches; returns None slots if embeddings are unavailable."""
    if not texts:
        return []

    client = _get_embeddings_client()
    if client is None:
        return [None] * len(texts)

    results: list[list[float] | None] = []
    for start in range(0, len(texts), _BATCH_SIZE):
        batch = [_normalize_text(t) or " " for t in texts[start : start + _BATCH_SIZE]]
        try:
            raw_vectors = client.embed_documents(batch)
            for raw_vec in raw_vectors:
                results.append(_truncate_and_normalize([float(x) for x in raw_vec]))
        except Exception as exc:
            logger.warning("Batch document embedding failed at offset %d: %s", start, exc)
            results.extend([None] * len(batch))
    return results