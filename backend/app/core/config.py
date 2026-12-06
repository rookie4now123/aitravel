import os
from pathlib import Path

from dotenv import load_dotenv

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

SQLITE_DB_PATH = DB_DIR / "app.db"
DATABASE_URL = f"sqlite:///{SQLITE_DB_PATH.as_posix()}"

if (
    create_engine is not None
    and event is not None
    and sessionmaker is not None
    and declarative_base is not None
):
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


# RAG / local guide search configuration
_rag_sqlite_db_path_raw = Path(os.getenv("RAG_SQLITE_DB_PATH", "db/rag.sqlite3"))
RAG_SQLITE_DB_PATH = (
    _rag_sqlite_db_path_raw
    if _rag_sqlite_db_path_raw.is_absolute()
    else BACKEND_DIR / _rag_sqlite_db_path_raw
)


# Redis / cache configuration
REDIS_ENABLED = os.getenv("REDIS_ENABLED", "false").lower() == "true"
REDIS_URL = os.getenv("REDIS_URL", "redis://127.0.0.1:6379/0")
REDIS_KEY_PREFIX = os.getenv("REDIS_KEY_PREFIX", "trip_planner")
REDIS_DEFAULT_TTL_SECONDS = int(os.getenv("REDIS_DEFAULT_TTL_SECONDS", "1800"))
REDIS_WEATHER_TTL_SECONDS = int(os.getenv("REDIS_WEATHER_TTL_SECONDS", "1800"))
REDIS_MAP_TTL_SECONDS = int(os.getenv("REDIS_MAP_TTL_SECONDS", "86400"))
REDIS_RAG_TTL_SECONDS = int(os.getenv("REDIS_RAG_TTL_SECONDS", "21600"))


# Google Maps & Weather configuration
GOOGLE_MAPS_API_KEY = os.getenv("GOOGLE_MAPS_API_KEY", "").strip()
GOOGLE_MAPS_BASE_URL = os.getenv("GOOGLE_MAPS_BASE_URL", "https://maps.googleapis.com/maps/api")
GOOGLE_WEATHER_BASE_URL = os.getenv("GOOGLE_WEATHER_BASE_URL", "https://weather.googleapis.com/v1")
GOOGLE_MAPS_DEFAULT_CITY = os.getenv("GOOGLE_MAPS_DEFAULT_CITY", "Krakow").strip()
GOOGLE_MAPS_TIMEOUT_SECONDS = int(os.getenv("GOOGLE_MAPS_TIMEOUT_SECONDS", "20"))
ENABLE_GOOGLE_MAPS_ENRICHMENT = os.getenv("ENABLE_GOOGLE_MAPS_ENRICHMENT", "false").lower() == "true"
ENABLE_FREE_MAP_ENRICHMENT = os.getenv("ENABLE_FREE_MAP_ENRICHMENT", "true").lower() == "true"
ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT = (
    os.getenv("ENABLE_FREE_MEDIA_AND_PIN_ENRICHMENT", "true").lower() == "true"
)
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