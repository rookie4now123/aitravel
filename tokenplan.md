First, a quick reality check that should make you feel better: with **`gemini-2.5-flash-lite`**, one full 5-tool + Critic trip only costs roughly **$0.0005 to $0.0015** (around **700–2,000 trips per $1**).

Your real enemy when deploying publicly isn't normal visitors—it's **bots, accidental loops, or one heavy user clicking 100 times**, plus the risk of an uncapped cloud billing account.

Here are the **5 best, battle-tested ways** to deploy publicly while keeping your token spend near **$0** and guaranteeing **no surprise bills**:

---

### 1. Hard Limits & a "Kill Switch" *(Must-Have Safety Net)*
Right now, your `/trip/agent/*` endpoints have zero throttling. Add three simple layers before going live:
* **Per-IP Daily Quota**: Allow e.g. **3 free AI itineraries/day** and **10 chat messages/hour** per IP address (using your existing Redis `cache_service.py` or a lightweight in-memory limiter).
* **Global Daily Token Circuit Breaker**: You *already* built `observability_service.py` tracking `total_tokens` and `estimated_cost_usd`! Add a hard daily cap (e.g., `MAX_DAILY_TOKENS=150000` or `MAX_DAILY_BUDGET_USD=0.50`). Once hit, the backend automatically returns HTTP `429` (or falls back to Demo Mode) until midnight UTC.
* **Billing-Free Provider Safety (Huge Tip!)**:
  * **Vertex AI** is tied to a GCP billing account—if your free credits run out, it can charge your card unless you set strict GCP quotas.
  * For a public demo, you can switch `LLM_USE_VERTEXAI=false` and use a **Google AI Studio (Gemini Developer API) Free Tier key** with **no billing card attached**! If it hits Google's free daily limit, Google simply returns `429`—making a surprise bill **mathematically impossible**.

---

### 2. "Instant Demo" Trips on the Landing Page *($0 Tokens!)*
About **70–80% of visitors** (recruiters, friends, curious testers) just want to see what your app looks like—they don't even need a fresh LLM call!
* Put **2–3 clickable showcase cards** right on your Plan Page:
  * *"✈️ Instant Demo: Warsaw → Miami → LA → Warsaw (10 Days)"*
  * *"❄️ Instant Demo: Krakow Winter Weekend (3 Days)"*
  * *"🚆 Instant Demo: Warsaw → Krakow → Vienna by Train (5 Days)"*
* Clicking one loads a pre-generated JSON itinerary instantly (**0 tokens**, **0 ms wait**), while still letting them explore the interactive map, budget cards, weather, PDF export, and Agent Critic badges!

---

### 3. "BYOK" — Bring Your Own Key *(Best Public AI App Pattern)*
Give every visitor **2–3 free tries** on your server key so the first impression has zero friction.
* Once their free quota is used (or via a clean `🔑 API Key` button in the header), let them paste their **own free Google AI Studio Gemini API key**.
* The React app stores it only in browser `sessionStorage` and sends it via an HTTP header (`X-User-LLM-Key`).
* Your FastAPI backend uses that key **in memory for that single request only** (never logged, never saved to DB) and bypasses your server's daily quota!
* **Result**: Unlimited usage for heavy users at **$0 cost to you**.

---

### 4. Cut Token Burn Per Trip by 50–70% *(Smart Efficiency)*
Small tweaks in your existing backend cut cost dramatically without hurting quality:
* **Result Caching**: Cache identical/normalized `TripRequest` plans (same origin, destinations, dates, pace, budget bucket, no custom notes) in Redis for 24 hours.
* **Trim Tool Context Size**: In `wikivoyage_service.py`, reducing `max_total_chars` from `6500` $\rightarrow$ `3000` cuts multi-turn input tokens nearly in half (since tool outputs get re-sent on every loop round!).
* **Lighter Pipeline for Visitors**: For unregistered guests, skip the extra LLM Critic/Revision call (keep the deterministic Python budget & route checks!) and save the full LLM Critic loop for logged-in/BYOK users—cutting LLM calls per trip from ~5 down to **2–3**.
* **Bot Protection**: Put free **Cloudflare Turnstile** (invisible, non-annoying CAPTCHA) on your generate/chat buttons, and restrict `CORSMiddleware` `allow_origins` in `app/main.py` strictly to your deployed frontend domain.

---

### 5. Optional: Invite Code / Login Gate *(If You Only Want Specific People)*
If you only want recruiters, friends, or testers to use the live AI:
* Add a simple `DEMO_ACCESS_CODE` env var (or Google/GitHub login) so public visitors can browse the **Instant Demo** trips freely, while entering the access code / signing in unlocks live AI generation.

---

### The Ideal Combo for Deploying Your Project Online
If you deploy this publicly as a portfolio project or early MVP, this combination is practically **zero-risk and zero-cost**:
1. **3 Instant Pre-Cached Demo Trips** (0 tokens, instant wow-factor)
2. **Per-IP Rate Limit (e.g., 3 free AI plans/day) + Global Daily Token Kill Switch** (hard budget ceiling)
3. **BYOK (`X-User-LLM-Key`)** for anyone who wants unlimited generations
4. **No-billing Gemini Free Tier key** (or strict GCP RPM quota + billing alert) + **Cloudflare Turnstile**