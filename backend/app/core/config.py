import json
import logging
import os
from pathlib import Path

from dotenv import load_dotenv

logger = logging.getLogger(__name__)

try:
    from sqlalchemy import create_engine, event
    from sqlalchemy.orm import declarative_base, sessionmaker
except ImportError:
    create_engine = None
    event = None
    declarative_base = None
    sessionmaker = None


BACKEND_DIR = Path(__file__).resolve().parents[2]
load_dotenv(BACKEND_DIR / ".env")


# Database configuration
DB_DIR = BACKEND_DIR / "db"
DB_DIR.mkdir(parents=True, exist_ok=True)

def _normalize_database_url(raw_url: str) -> str:
    cleaned = raw_url.strip()
    if not cleaned:
        return f"sqlite:///{SQLITE_DB_PATH.as_posix()}"
    if cleaned.startswith("postgres://"):
        return f"postgresql+psycopg://{cleaned[len('postgres://'):]}"
    if cleaned.startswith("postgresql://"):
        return f"postgresql+psycopg://{cleaned[len('postgresql://'):]}"
    return cleaned


SQLITE_DB_PATH = DB_DIR / "app.db"
DATABASE_URL = _normalize_database_url(os.getenv("DATABASE_URL", ""))
IS_SQLITE_DATABASE = DATABASE_URL.lower().startswith("sqlite")

if (
    create_engine is not None
    and event is not None
    and sessionmaker is not None
    and declarative_base is not None
):
    if IS_SQLITE_DATABASE:
        engine = create_engine(
            DATABASE_URL,
            connect_args={"check_same_thread": False, "timeout": 30},
        )

        @event.listens_for(engine, "connect")
        def _configure_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.execute("PRAGMA busy_timeout=30000;")
            cursor.close()
    else:
        engine = create_engine(DATABASE_URL, pool_pre_ping=True)

    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base = declarative_base()
else:
    engine = None
    SessionLocal = None
    Base = None


# LLM / GCP Vertex AI configuration
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "vertexai")
LLM_USE_VERTEXAI = os.getenv("GOOGLE_GENAI_USE_VERTEXAI", "true").lower() == "true"
GOOGLE_CLOUD_PROJECT = os.getenv("GOOGLE_CLOUD_PROJECT", "")
GOOGLE_CLOUD_LOCATION = os.getenv("GOOGLE_CLOUD_LOCATION", "global")
LLM_API_KEY = os.getenv("LLM_API_KEY", "")
LLM_MODEL = os.getenv("LLM_MODEL", "gemini-3.5-flash-lite")
LLM_BASE_URL = os.getenv("LLM_BASE_URL", "")
LLM_TIMEOUT_SECONDS = int(os.getenv("LLM_TIMEOUT_SECONDS", "60"))
LLM_MAX_RETRIES = int(os.getenv("LLM_MAX_RETRIES", "1"))


def resolve_vertex_credentials() -> bool:
    """
    Validate GOOGLE_APPLICATION_CREDENTIALS if set, resolving paths relative to BACKEND_DIR.
    If unset, auto-discover a GCP credentials JSON inside BACKEND_DIR / "secrets" (Docker mount).
    Returns False only when GOOGLE_APPLICATION_CREDENTIALS is explicitly set to a missing file.
    """
    raw_path = os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    if not raw_path:
        secrets_dir = BACKEND_DIR / "secrets"
        if secrets_dir.is_dir():
            for json_file in sorted(secrets_dir.glob("*.json")):
                try:
                    data = json.loads(json_file.read_text(encoding="utf-8"))
                except Exception:
                    continue
                if isinstance(data, dict) and data.get("type") in {
                    "service_account",
                    "authorized_user",
                    "external_account",
                }:
                    os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = str(json_file)
                    logger.info("Auto-detected GCP credentials file at %s", json_file)
                    return True
        return True

    candidate = Path(raw_path)
    if candidate.is_file():
        return True

    backend_relative = BACKEND_DIR / raw_path
    if backend_relative.is_file():
        os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = str(backend_relative)
        return True

    logger.error(
        "GOOGLE_APPLICATION_CREDENTIALS points to a missing file: %s (checked %s)",
        raw_path,
        backend_relative,
    )
    return False


# RAG / local guide search configuration
_rag_sqlite_db_path_raw = Path(os.getenv("RAG_SQLITE_DB_PATH", "db/rag.sqlite3"))
RAG_SQLITE_DB_PATH = (
    _rag_sqlite_db_path_raw
    if _rag_sqlite_db_path_raw.is_absolute()
    else BACKEND_DIR / _rag_sqlite_db_path_raw
)
RAG_DYNAMIC_INGESTION_ENABLED = os.getenv("RAG_DYNAMIC_INGESTION_ENABLED", "true").lower() == "true"
RAG_DYNAMIC_TTL_SECONDS = int(os.getenv("RAG_DYNAMIC_TTL_SECONDS", str(30 * 24 * 3600)))

# Agent parallel tool execution
AGENT_TOOL_TIMEOUT_SECONDS = float(os.getenv("AGENT_TOOL_TIMEOUT_SECONDS", "25"))
AGENT_TOOL_MAX_WORKERS = int(os.getenv("AGENT_TOOL_MAX_WORKERS", "5"))


# Redis / cache configuration
REDIS_ENABLED = os.getenv("REDIS_ENABLED", "false").lower() == "true"
REDIS_URL = os.getenv("REDIS_URL", "redis://127.0.0.1:6379/0")
REDIS_KEY_PREFIX = os.getenv("REDIS_KEY_PREFIX", "trip_planner")
REDIS_DEFAULT_TTL_SECONDS = int(os.getenv("REDIS_DEFAULT_TTL_SECONDS", "1800"))
REDIS_WEATHER_TTL_SECONDS = int(os.getenv("REDIS_WEATHER_TTL_SECONDS", "10800"))
REDIS_MAP_TTL_SECONDS = int(os.getenv("REDIS_MAP_TTL_SECONDS", "604800"))
REDIS_RAG_TTL_SECONDS = int(os.getenv("REDIS_RAG_TTL_SECONDS", "604800"))
REDIS_FLIGHT_TTL_SECONDS = int(os.getenv("REDIS_FLIGHT_TTL_SECONDS", "28800"))


# Google Maps & Weather configuration
GOOGLE_MAPS_API_KEY = os.getenv("GOOGLE_MAPS_API_KEY", "").strip()
GOOGLE_MAPS_BASE_URL = os.getenv("GOOGLE_MAPS_BASE_URL", "https://maps.googleapis.com/maps/api")
GOOGLE_WEATHER_BASE_URL = os.getenv("GOOGLE_WEATHER_BASE_URL", "https://weather.googleapis.com/v1")
OPEN_METEO_GEOCODING_URL = os.getenv(
    "OPEN_METEO_GEOCODING_URL",
    "https://geocoding-api.open-meteo.com/v1/search",
)
OPEN_METEO_FORECAST_URL = os.getenv(
    "OPEN_METEO_FORECAST_URL",
    "https://api.open-meteo.com/v1/forecast",
)
NOMINATIM_SEARCH_URL = os.getenv(
    "NOMINATIM_SEARCH_URL",
    "https://nominatim.openstreetmap.org/search",
)
GOOGLE_MAPS_DEFAULT_CITY = os.getenv("GOOGLE_MAPS_DEFAULT_CITY", "Krakow").strip()
GOOGLE_MAPS_TIMEOUT_SECONDS = int(os.getenv("GOOGLE_MAPS_TIMEOUT_SECONDS", "20"))
ENABLE_GOOGLE_MAPS_ENRICHMENT = os.getenv("ENABLE_GOOGLE_MAPS_ENRICHMENT", "false").lower() == "true"
ENABLE_FREE_MAP_ENRICHMENT = os.getenv("ENABLE_FREE_MAP_ENRICHMENT", "true").lower() == "true"
ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT = (
    os.getenv("ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT", "true").lower() == "true"
)

# Live inter-city flight schedule configuration (optional SerpApi Google Flights)
SERPAPI_API_KEY = os.getenv("SERPAPI_API_KEY", "").strip()
SERPAPI_BASE_URL = os.getenv("SERPAPI_BASE_URL", "https://serpapi.com/search.json").strip()
SERPAPI_TIMEOUT_SECONDS = float(os.getenv("SERPAPI_TIMEOUT_SECONDS", "15"))
FLIGHT_LOCAL_CACHE_ENABLED = os.getenv("FLIGHT_LOCAL_CACHE_ENABLED", "true").lower() == "true"
CARTO_API_KEY = os.getenv("CARTO_API_KEY", "").strip()
CARTO_TILE_BASE_URL = os.getenv(
    "CARTO_TILE_BASE_URL",
    "https://{s}.basemaps.cartocdn.com",
).strip().rstrip("/")
CARTO_TILE_TIMEOUT_SECONDS = int(os.getenv("CARTO_TILE_TIMEOUT_SECONDS", "15"))
EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "gemini-embedding-001")
EMBEDDING_LOCATION = os.getenv(
    "EMBEDDING_LOCATION",
    GOOGLE_CLOUD_LOCATION
    if (GOOGLE_CLOUD_LOCATION and GOOGLE_CLOUD_LOCATION != "global")
    else "us-central1",
)
EMBEDDING_DIMENSIONS = int(os.getenv("EMBEDDING_DIMENSIONS", "768"))

# CORS configuration
_DEFAULT_CORS_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "https://www.iebbei.com",
    "https://iebbei.com",
    "http://www.iebbei.com",
    "http://iebbei.com",
    "http://107.173.51.108:3000",
]


def _parse_cors_origins(raw: str) -> list[str]:
    origins = [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]
    return origins or list(_DEFAULT_CORS_ORIGINS)


CORS_ORIGINS = _parse_cors_origins(os.getenv("CORS_ORIGINS", ""))

QUOTA_ENFORCEMENT_ENABLED = os.getenv("QUOTA_ENFORCEMENT_ENABLED", "true").lower() == "true"
DAILY_FREE_PLANS_PER_IP = int(os.getenv("DAILY_FREE_PLANS_PER_IP", "3"))
HOURLY_CHAT_MESSAGES_PER_IP = int(os.getenv("HOURLY_CHAT_MESSAGES_PER_IP", "15"))
MAX_DAILY_GLOBAL_REQUESTS = int(os.getenv("MAX_DAILY_GLOBAL_REQUESTS", "100"))
MAX_DAILY_GLOBAL_TOKENS = int(os.getenv("MAX_DAILY_GLOBAL_TOKENS", "200000"))
MAX_DAILY_GLOBAL_COST_USD = float(os.getenv("MAX_DAILY_GLOBAL_COST_USD", "0.50"))
TRUST_PROXY_HEADERS = os.getenv("TRUST_PROXY_HEADERS", "true").lower() == "true"

# Authentication (Google OAuth 2.0 + JWT)
AUTH_REQUIRED = os.getenv("AUTH_REQUIRED", "false").lower() == "true"
GOOGLE_OAUTH_CLIENT_ID = os.getenv("GOOGLE_OAUTH_CLIENT_ID", "").strip()
GOOGLE_OAUTH_CERTS_URL = os.getenv("GOOGLE_OAUTH_CERTS_URL", "").strip() or None
JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "").strip() or "dev-insecure-change-me-in-production"
JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
JWT_ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("JWT_ACCESS_TOKEN_EXPIRE_MINUTES", "60"))
JWT_REFRESH_TOKEN_EXPIRE_DAYS = int(os.getenv("JWT_REFRESH_TOKEN_EXPIRE_DAYS", "14"))