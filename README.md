# AI Travel Assistant Backend

A FastAPI + LangChain + Gemini/Vertex AI backend for intelligent European travel planning.  
It provides both a **classic single-shot workflow** (`/trip/generate`) and a **true multi-step, tool-calling AI Travel Agent** (`/trip/agent/*`) featuring real-time tools, hybrid semantic RAG, live Wikivoyage fallback, long-term user memory, a siloed rubric Critic with automatic revision, Server-Sent Events (SSE) streaming, and token/latency/cost observability.

---

## Architecture Overview

```text
React Frontend / Swagger UI
        │
        ▼
FastAPI (app/main.py)  ── exposed at both `/` and `/api/v1`
  ├── Classic Workflow:   /trip/generate, /trip/edit
  ├── AI Travel Agent:    /trip/agent/generate (+ /stream)
  ├── Conversational AI:  /trip/agent/chat     (+ /stream, /{session_id})
  ├── Long-Term Memory:   /user/{user_id}/memories
  ├── Observability:      /trip/agent/metrics
  ├── Weather & Maps:     /weather/forecast, map_service enrichment
  └── Storage & Export:   /trip (CRUD), /export/{trip_id}/markdown, /pdf
        │
        ├── Agents (app/agents/)
        │     ├── travel_agent.py       (4 Tools + Siloed Critic + 1-pass Revision + SSE)
        │     ├── chat_intake_agent.py  (NLU slot/date extraction & intent routing)
        │     ├── trip_planner_agent.py (Single-shot workflow & day editor)
        │     └── tools/
        │           ├── weather_tool.py      (Tool 1: Live 7-day weather)
        │           ├── local_guide_tool.py  (Tool 2: City-isolated Hybrid Semantic RAG)
        │           ├── wikivoyage_tool.py   (Tool 3: Live Wikivoyage API + cache)
        │           └── places_tool.py       (Tool 4: Google Places + OSM Nominatim)
        │
        └── Persistence & Caching
              ├── db/app.db          (SQLite WAL: `trip_records`, `user_memories`)
              ├── db/rag.sqlite3     (SQLite WAL: FTS5 chunks, `guide_chunk_embeddings`, `wikivoyage_cache`)
              └── Redis + In-Memory  (2h TTL temporary chat sessions, weather/map/RAG caches, 100-run metrics buffer)

Features Summary
1. Autonomous 4-Tool Travel Agent (travel_agent.py)
Tool 1 — fetch_weather_forecast(city): Fetches live 7-day forecasts (Google Weather API with free Open-Meteo fallback & full WMO weather codes including freezing rain/snow). The agent schedules indoor museums/cafés on snowy/rainy days and viewpoints/walks on clear days.
Tool 2 — search_local_guide(city, topic): Searches curated Markdown guides in backend/data/*.md with strict city isolation (diacritic/Polish ł folding, zero cross-city leakage) and Hybrid Semantic Vector RAG (70% cosine similarity via gemini-embedding-001 + 30% lexical match, incrementally cached in SQLite).
Tool 3 — fetch_wikivoyage_guide(city, focus): Automatically fetches live, community-maintained travel guides from the free Wikivoyage API whenever local Markdown has no guide for a city (e.g., Vienna, Gdańsk, Lisbon), cached in Redis (L1) + SQLite (L2, 7-day TTL).
Tool 4 — search_places(query, city): Verifies real venues, restaurants, hotels, addresses, and GPS coordinates via Google Places API (when GOOGLE_MAPS_API_KEY is configured) or free OpenStreetMap Nominatim fallback.
2. Siloed Critic / Verifier & Automatic Revision Loop
After drafting a structured PlannerDraft, Python computes the exact group total (tickets/meals/transport × travelers + hotel × rooms).
An isolated Critic LLM evaluates the draft on a 1–5 rubric across 4 dimensions: weather_score, budget_score, notes_score, and grounding_score.
If any score is < 4 or passed = False, the agent automatically runs a targeted revision pass (capped at 1 round to prevent cost spirals) before returning the final itinerary.
3. Multi-Turn Conversational Chat Agent (POST /trip/agent/chat)
Users type natural-language requests (including relative dates like "next Friday to Sunday" or "3 days starting Dec 5").
Mandatory check: Enforces destination and dates; clearly notifies the user if either is missing.
One-time preference prompt: If mandatory fields exist but optional details (budget, spot views, restaurants/food, travelers, pace) are missing, asks once before generating—or generates immediately if the user declines ("no preferences / go ahead").
Automatic handoff: Calls the 4-tool + Critic Agent to generate, calls the Day Editor (edit_trip_itinerary) on follow-up edit requests ("Make Day 2 more relaxed"), and answers questions about the active itinerary.
Zero DB clutter: Temporary chat sessions are stored in Redis (if enabled) + a bounded thread-safe in-memory TTL store (2-hour expiry, max 500 sessions, latest 20 messages).
4. Hybrid Budget & Logistics Accounting
The LLM supplies realistic city-specific USD unit prices ($0 for free landmarks/squares), real hotel names, and sensible local transport modes (walking, tram, metro, bus, taxi).
Deterministic Python code scales by travelers and rooms = ceil(travelers / 2), guarantees exact category totals (tickets + hotel + meals + transport == total, other = 0.0), appends transparent budget-overrun warnings if realistic costs exceed target budget, and falls back gracefully if the LLM is offline.
5. Long-Term Semantic & Episodic User Memory (/user/{user_id}/memories)
Stores compact, durable facts (dietary, style, preference, budget, episodic) in SQLite (user_memories) with vector embeddings and semantic deduplication (>= 0.92 cosine similarity).
Automatically recalls relevant memories (always preserving critical dietary memories) before planning and distills new durable facts after trip generation.
6. Real-Time SSE Streaming & Agent Observability
SSE endpoints (/trip/agent/generate/stream, /trip/agent/chat/stream) push live progress, metrics, result, and done events with 15s keep-alive heartbeats.
Observability (GET /trip/agent/metrics) tracks per-call prompt/completion/total tokens, latency (ms), estimated USD cost, tool timings/counts, and Critic pass/revision rates in a bounded 100-run ring buffer.
7. Hardening, Maps, & Export
SQLite WAL mode + 30s busy timeout + atomic ON CONFLICT DO UPDATE upserts.
Export: Markdown and styled ReportLab PDF with European Unicode TrueType font discovery (supports Polish/European diacritics like Kraków, Łódź, Zürich), USD currency, and anti-SSRF validation on remote spot images.
Google Maps Service: Updated to real Google Maps REST endpoints (/geocode/json, /place/textsearch/json, /directions/json) with shared HTTP client pooling.

backend/
├── data/                              # Optional curated Markdown travel guides (*.md)
├── db/
│   ├── app.db                         # SQLite: saved itineraries + long-term user memories
│   └── rag.sqlite3                    # SQLite: FTS5 guide index + embeddings + Wikivoyage cache
└── app/
    ├── main.py                        # FastAPI app, CORS, lifespan (init_db, RAG ingest, Redis close)
    ├── core/config.py                 # Env config, SQLite WAL engine, LLM/Vertex/Embedding/Redis/Maps
    ├── models/
    │   ├── db_models.py               # TripRecord table
    │   └── user.py                    # UserMemoryRecord table
    ├── schemas/
    │   ├── trip.py                    # TripRequest, TripEditRequest, TripSaveRequest, Itinerary, etc.
    │   ├── chat.py                    # AgentChatRequest, AgentChatResponse, TripSlots, ChatMessageItem
    │   └── user.py                    # UserMemoryCreateRequest, UserMemoryItem, UserMemoryListResponse
    ├── rag/
    │   ├── embeddings.py              # gemini-embedding-001 client, cosine similarity, caching
    │   ├── sqlite_store.py            # FTS5 + incremental vector index + city-isolated hybrid search
    │   └── retriever.py               # Legacy retriever + heuristic reranker for workflow
    ├── agents/
    │   ├── travel_agent.py            # Real 4-tool + Siloed Critic + Revision + SSE/Observability agent
    │   ├── chat_intake_agent.py       # NLU slot/relative-date extractor & intent router
    │   ├── trip_planner_agent.py      # Classic single-shot workflow & day editor
    │   └── tools/
    │       ├── weather_tool.py        # Tool 1
    │       ├── local_guide_tool.py    # Tool 2
    │       ├── wikivoyage_tool.py     # Tool 3
    │       ├── places_tool.py         # Tool 4
    │       └── rag_tool.py            # Legacy query builder for workflow
    ├── services/
    │   ├── trip_service.py            # Itinerary assembly, Hybrid Budget accounting, memory hook
    │   ├── chat_service.py            # Multi-turn chat state machine & handoffs
    │   ├── chat_storage_service.py    # Redis + bounded in-memory TTL chat sessions
    │   ├── memory_service.py          # Long-term user memory CRUD, semantic recall, deduplication
    │   ├── observability_service.py   # Token/latency/cost tracker + 100-run ring buffer
    │   ├── weather_service.py         # Google Weather + Open-Meteo fallback
    │   ├── wikivoyage_service.py      # Live Wikivoyage fetcher + section parser + L1/L2 cache
    │   ├── map_service.py             # Google Maps Geocoding, Places, Directions
    │   ├── storage_service.py         # Saved trip SQLite CRUD
    │   ├── cache_service.py           # Thread-safe Redis cache with backoff
    │   └── export_service.py          # Markdown & Unicode PDF export (anti-SSRF)
    └── api/
        ├── v1/endpoints.py            # Combines trip, export, weather, user routers
        └── routes/
            ├── trip.py
            ├── user.py
            ├── weather.py
            └── export.py


Complete API Reference
Note: All API routes below are accessible both directly (e.g., /trip/agent/chat) and under /api/v1 (e.g., /api/v1/trip/agent/chat).
1. Health & System
GET / & GET /health
Purpose: Verify backend availability.
Input: None.
Output (200 OK):
JSON
GET / -> { "message": "Trip Planner Demo backend is running." }
GET /health -> { "status": "ok" }
2. AI Travel Agent Endpoints
POST /trip/agent/generate
Purpose: Generate a structured itinerary using the 4-Tool + Siloed Critic + Long-Term Memory AI Agent.
Input (TripRequest JSON):
JSON
{
  "destination": "Krakow",
  "start_date": "2026-11-25",
  "end_date": "2026-11-27",
  "travelers": 2,
  "budget": 1200,
  "preferences": ["Scenic Spot", "Photo", "Food"],
  "pace": "relaxed",
  "dietary_preferences": ["Less Spicy"],
  "hotel_level": "Comfortable",
  "special_notes": "Don't want to wake up too early, arrange a sunset spot.",
  "user_id": "alex"
}
Validation: destination non-blank; end_date >= start_date; duration <= 30 days; travelers >= 1; budget >= 0. Optional: preferences, pace, dietary_preferences, hotel_level, special_notes, user_id.
Output (Itinerary JSON):
JSON
{
  "trip_id": "trip_krakow_2026-11-25_2cf6ad87",
  "destination": "Krakow",
  "summary": "A relaxed 3-day late-autumn itinerary...",
  "days": [
    {
      "day_index": 1,
      "date": "2026-11-25",
      "theme": "Old Town Arrival & Sunset View",
      "spots": [
        {
          "name": "Main Market Square & St. Mary's Basilica",
          "start_time": "10:00",
          "end_time": "12:00",
          "description": "...",
          "estimated_cost": 14.0,
          "location": "Krakow",
          "image_url": null,
          "address": null,
          "latitude": null,
          "longitude": null,
          "poi_id": null
        }
      ],
      "meals": [
        {
          "name": "Wierzynek",
          "meal_type": "lunch",
          "estimated_cost": 90.0,
          "notes": "Classic Polish cuisine..."
        }
      ],
      "hotel": {
        "name": "Hotel Polski Pod Białym Orłem",
        "level": "Comfortable",
        "estimated_cost": 160.0,
        "location": "Krakow downtown",
        "address": null,
        "latitude": null,
        "longitude": null
      },
      "transport": [
        {
          "mode": "walking",
          "from_place": "Hotel Polski Pod Białym Orłem",
          "to_place": "Main Market Square & St. Mary's Basilica",
          "estimated_cost": 0.0,
          "duration": "20 minutes",
          "distance_km": null,
          "estimated_minutes": null
        }
      ],
      "notes": [
        "Current travel pace: relaxed",
        "Start after 10:00 AM and enjoy illuminated twilight views."
      ]
    }
  ],
  "estimated_budget": 824.0,
  "budget_breakdown": {
    "transport": 10.0,
    "hotel": 480.0,
    "meals": 270.0,
    "tickets": 64.0,
    "other": 0.0,
    "total": 824.0
  },
  "tips": ["..."],
  "source_notes": [
    "Itinerary is assembled by trip_service.py.",
    "[Agent] Generated by tool-calling AI agent (weather + guide + places + critic).",
    "[Agent Tool] fetch_weather_forecast({\"city\": \"Krakow\"})",
    "[Agent Tool] search_local_guide({\"city\": \"Krakow\", \"topic\": \"food sunset\"})",
    "[Agent Critic] PASSED (weather=5/5, budget=5/5, notes=5/5, grounding=5/5).",
    "[Agent Metrics] run=run_a84f21c0, duration=6210ms, llm_calls=4, tools=3, tokens=3150, est_cost=$0.00051"
  ]
}
POST /trip/agent/generate/stream
Purpose: Same as /trip/agent/generate, but streams real-time SSE progress events while tools & Critic run.
Input: Same TripRequest JSON.
Output (text/event-stream):
Text
event: progress
data: {"stage":"memory_recall","count":3,"message":"Recalled 3 saved preference(s)...","elapsed_ms":90}

event: progress
data: {"stage":"tool_start","tool":"fetch_weather_forecast","args":{"city":"Krakow"},"message":"Checking live weather forecast...","elapsed_ms":420}

event: progress
data: {"stage":"critic_result","passed":true,"scores":{"weather":5,"budget":5,"notes":5,"grounding":5},"message":"Quality Critic passed...","elapsed_ms":5900}

event: metrics
data: {"run_id":"run_a84f21c0","total_duration_ms":6210,"total_tokens":3150,"estimated_cost_usd":0.00051,...}

event: result
data: { ...full Itinerary JSON... }

event: done
data: {"status":"completed"}
POST /trip/agent/chat
Purpose: Multi-turn conversational travel planner. Extracts destination, relative/exact dates, budget, and preferences; enforces mandatory destination + dates; asks once for optional preferences if missing; generates via the 4-tool Agent; handles follow-up day edits & Q&A.
Input (AgentChatRequest JSON):
JSON
{
  "message": "Plan 3 days in Gdansk from 2026-11-27 to 2026-11-29 for 2 people, budget $900, love old town views and Polish seafood",
  "session_id": null,
  "current_itinerary": null,
  "user_id": "alex"
}
Pass the returned session_id on follow-up turns.
Output (AgentChatResponse JSON):
JSON
{
  "session_id": "chat_8f3a12bc91de",
  "status": "itinerary_ready",
  "assistant_message": "Your 3-day **Gdansk** itinerary (2026-11-27 to 2026-11-29) is ready! ...",
  "missing_mandatory": [],
  "awaiting_optional_preferences": false,
  "extracted_slots": {
    "destination": "Gdansk",
    "start_date": "2026-11-27",
    "end_date": "2026-11-29",
    "duration_days": 3,
    "travelers": 2,
    "budget": 900.0,
    "preferences": ["old town views", "Polish seafood"],
    "pace": "moderate",
    "dietary_preferences": [],
    "hotel_level": "Comfortable",
    "special_notes": null
  },
  "itinerary": { "...full Itinerary object or null if needs_clarification..." },
  "history": [
    { "role": "user", "content": "...", "created_at": "2026-11-25T10:00:00+00:00" },
    { "role": "assistant", "content": "...", "created_at": "2026-11-25T10:00:07+00:00" }
  ]
}
status values:
"needs_clarification" — missing mandatory destination/dates OR asking once for optional preferences (itinerary: null).
"itinerary_ready" — newly generated Itinerary ready.
"itinerary_updated" — existing Itinerary updated via follow-up edit instruction.
"answered" — answered a user question about the existing Itinerary.
POST /trip/agent/chat/stream
Purpose: SSE streaming version of POST /trip/agent/chat.
Input: Same AgentChatRequest JSON.
Output (text/event-stream): Emits progress (intake, memory_recall, tool_start, tool_end, drafting, critic_start, critic_result, revision, assembling, editing), metrics, result (AgentChatResponse), and done.
GET /trip/agent/chat/{session_id}
Purpose: Reload an active temporary chat session (history, extracted slots, latest itinerary).
Input: Path param session_id.
Output: AgentChatResponse JSON (or 404 if not found / expired after 2 hours).
GET /trip/agent/metrics
Purpose: Agent Observability dashboard data (aggregate stats + recent runs).
Input: Query param limit (optional, default 20, range 1..100).
Output (200 OK):
JSON
{
  "total_runs_recorded": 14,
  "avg_latency_ms": 6420,
  "total_tokens": 42810,
  "total_estimated_cost_usd": 0.00682,
  "tool_usage_counts": {
    "fetch_weather_forecast": 14,
    "search_local_guide": 13,
    "search_places": 11,
    "fetch_wikivoyage_guide": 7
  },
  "recent_runs": [
    {
      "run_id": "run_a84f21c0",
      "endpoint": "agent_generate",
      "destination": "Krakow",
      "model": "gemini-3.5-flash-lite",
      "started_at": "2026-11-25T10:12:00+00:00",
      "total_duration_ms": 6210,
      "llm_call_count": 4,
      "tool_call_count": 3,
      "prompt_tokens": 2310,
      "completion_tokens": 840,
      "total_tokens": 3150,
      "estimated_cost_usd": 0.00051,
      "critic_passed": true,
      "revision_triggered": false,
      "llm_calls": [],
      "tool_calls": []
    }
  ]
}
3. Classic Trip Workflow & Persistence CRUD
POST /trip/generate
Purpose: Standard single-shot workflow (trip_planner_agent.py + static local RAG + Hybrid Budget).
Input: TripRequest JSON.
Output: Itinerary JSON.
POST /trip/edit
Purpose: Intelligently edit a target day in an existing itinerary (LLM day edit with rule-based fallback, clearing stale geo/image fields and recalculating exact totals).
Input (TripEditRequest JSON):
JSON
{
  "trip_id": "trip_krakow_2026-11-25_2cf6ad87",
  "current_itinerary": { "...full Itinerary JSON..." },
  "user_instruction": "Make this day more relaxed and add a sunset spot.",
  "edit_scope": "day_2",
  "preserve_constraints": ["keep hotel", "stay under budget"]
}
Output: Updated Itinerary JSON.
POST /trip/save
Purpose: Atomically save or update an itinerary in SQLite (trip_records).
Input (TripSaveRequest JSON):
JSON
{
  "trip_id": "trip_krakow_2026-11-25_2cf6ad87",
  "itinerary": { "...full Itinerary JSON..." },
  "user_id": "alex"
}
Output:
JSON
{
  "message": "Trip itinerary saved successfully.",
  "trip_id": "trip_krakow_2026-11-25_2cf6ad87"
}
GET /trip
Purpose: List all saved itinerary summaries (ordered by most recently updated, optionally filtered by user_id).
Input: Query param user_id (optional).
Output (TripListResponse JSON):
JSON
{
  "total": 1,
  "items": [
    {
      "trip_id": "trip_krakow_2026-11-25_2cf6ad87",
      "user_id": "alex",
      "destination": "Krakow",
      "summary": "...",
      "created_at": "2026-11-25T10:15:00+00:00",
      "updated_at": "2026-11-25T10:15:00+00:00"
    }
  ]
}
GET /trip/{trip_id}
Purpose: Retrieve a full saved itinerary by trip_id.
Input: Path param trip_id.
Output (TripDetailResponse JSON, or 404):
JSON
{
  "trip_id": "trip_krakow_2026-11-25_2cf6ad87",
  "user_id": "alex",
  "itinerary": { "...full Itinerary JSON..." },
  "created_at": "2026-11-25T10:15:00+00:00",
  "updated_at": "2026-11-25T10:15:00+00:00"
}
DELETE /trip/{trip_id}
Purpose: Delete a saved itinerary from SQLite.
Input: Path param trip_id.
Output (200 OK or 404):
JSON
{
  "message": "Trip itinerary deleted successfully.",
  "trip_id": "trip_krakow_2026-11-25_2cf6ad87"
}
4. Long-Term User Memory Endpoints
GET /user/{user_id}/memories
Purpose: List all stored long-term memories for a user.
Input: Path param user_id.
Output (UserMemoryListResponse JSON):
JSON
{
  "user_id": "alex",
  "total": 2,
  "items": [
    {
      "memory_id": "mem_4a9f01b2c3d4",
      "user_id": "alex",
      "category": "dietary",
      "content": "Vegetarian; loves cozy specialty coffee shops",
      "created_at": "2026-11-25T09:00:00+00:00",
      "updated_at": "2026-11-25T09:00:00+00:00"
    }
  ]
}
POST /user/{user_id}/memories
Purpose: Manually add a durable user preference/fact (embedded & deduplicated automatically).
Input (UserMemoryCreateRequest JSON):
JSON
{
  "category": "dietary",
  "content": "Vegetarian; no shellfish"
}
Valid category values: "dietary", "style", "preference", "budget", "episodic".
Output: Created/updated UserMemoryItem JSON.
DELETE /user/{user_id}/memories/{memory_id}
Purpose: Delete a single user memory.
Input: Path params user_id, memory_id.
Output (200 OK or 404):
JSON
{ "message": "Memory deleted successfully.", "memory_id": "mem_4a9f01b2c3d4" }
DELETE /user/{user_id}/memories
Purpose: Clear all stored memories for a user.
Input: Path param user_id.
Output (200 OK):
JSON
{ "message": "All user memories cleared.", "deleted_count": 5 }
5. Weather Endpoint
GET /weather/forecast
Purpose: Retrieve a 7-day daily weather forecast (uses Google Weather API when GOOGLE_MAPS_API_KEY is configured, automatically falls back to free Open-Meteo).
Input: Query param city (required, e.g., ?city=Krakow).
Output (WeatherForecastResponse JSON, or 502 on upstream failure):
JSON
{
  "city": "Krakow",
  "province": "Lesser Poland",
  "adcode": null,
  "report_time": "2026-11-25T10:30:00+00:00",
  "days": [
    {
      "date": "2026-11-25",
      "week": "Wednesday",
      "day_weather": "Light drizzle",
      "night_weather": "Light drizzle",
      "day_temp": "2",
      "night_temp": "-1",
      "day_wind": "W",
      "night_wind": "W"
    }
  ]
}
6. Export Endpoints
GET /export/{trip_id}/markdown
Purpose: Export a saved itinerary as formatted Markdown text.
Input: Path param trip_id.
Output: 200 OK with Content-Type: text/markdown; charset=utf-8 (or 404 if trip not saved).
GET /export/{trip_id}/pdf
Purpose: Export a saved itinerary as a styled A4 PDF (Unicode European font support, USD budget breakdown table, page footers, SSRF-safe image downloads).
Input: Path param trip_id.
Output: 200 OK with Content-Type: application/pdf (404 if trip not found, 503 if reportlab is not installed).