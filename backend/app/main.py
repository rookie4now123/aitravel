import os
from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.maps import close_tile_http_client
from app.api.v1.endpoints import api_router
from app.core.config import (
    CORS_ORIGINS,
    GOOGLE_CLOUD_PROJECT,
    LLM_API_KEY,
    LLM_USE_VERTEXAI,
    resolve_vertex_credentials,
)
from app.rag.sqlite_store import ingest_guide_chunks_to_sqlite
from app.services.cache_service import close_redis_client
from app.services.storage_service import init_db


logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialize application resources on startup and clean up on shutdown."""
    init_db()
    if LLM_USE_VERTEXAI and GOOGLE_CLOUD_PROJECT:
        creds_ok = resolve_vertex_credentials()
        if not creds_ok and not LLM_API_KEY:
            logger.warning(
                "Vertex AI is enabled, but GOOGLE_APPLICATION_CREDENTIALS is missing/unreadable and LLM_API_KEY is unset."
            )
        elif creds_ok and not os.getenv("GOOGLE_APPLICATION_CREDENTIALS"):
            logger.info(
                "Vertex AI enabled without GOOGLE_APPLICATION_CREDENTIALS; relying on host ADC / metadata credentials."
            )
    try:
        chunk_count = ingest_guide_chunks_to_sqlite()
        logger.info("Indexed %d RAG guide chunks into SQLite FTS.", chunk_count)
    except Exception as exc:
        logger.warning("Failed to ingest RAG guide chunks on startup: %s", exc)
    try:
        yield
    finally:
        await close_tile_http_client()
        close_redis_client()


def create_app() -> FastAPI:
    app = FastAPI(
        title="Trip Planner Demo Backend",
        description="MVP backend for the intelligent travel assistant.",
        version="0.1.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/")
    def read_root() -> dict[str, str]:
        """Root endpoint used to confirm the backend is running."""
        return {"message": "Trip Planner Demo backend is running."}

    @app.get("/health")
    def health_check() -> dict[str, str]:
        """Health check endpoint."""
        return {"status": "ok"}

    # Preserve existing frontend/script URLs while also exposing versioned APIs.
    app.include_router(api_router)
    app.include_router(api_router, prefix="/api/v1")

    return app


app = create_app()