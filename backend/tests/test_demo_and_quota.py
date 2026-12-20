from __future__ import annotations

import json

from fastapi.testclient import TestClient

from app.services import observability_service, quota_service
from app.services.observability_service import AgentRunMetrics


def _parse_sse_events(body: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in body.strip().split("\n\n"):
        if not block.strip() or block.startswith(":"):
            continue
        event_name = ""
        data_line = ""
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_line = line.split(":", 1)[1].strip()
        if event_name and data_line:
            events.append((event_name, json.loads(data_line)))
    return events


def test_instant_demos_list_and_detail_consume_zero_quota(client: TestClient) -> None:
    initial_quota = client.get("/trip/quota").json()
    assert initial_quota["plans_used_today"] == 0
    assert initial_quota["chat_used_this_hour"] == 0

    list_resp = client.get("/trip/demos")
    assert list_resp.status_code == 200
    list_data = list_resp.json()
    assert list_data["total"] == 3
    demo_ids = [item["demo_id"] for item in list_data["items"]]
    assert demo_ids == [
        "demo_warsaw_miami_la",
        "demo_krakow_winter",
        "demo_warsaw_krakow_vienna_train",
    ]

    for demo_id in demo_ids:
        detail_resp = client.get(f"/trip/demos/{demo_id}")
        assert detail_resp.status_code == 200
        itinerary = detail_resp.json()
        assert itinerary["trip_id"] == demo_id
        assert len(itinerary["days"]) >= 3
        assert itinerary["budget_breakdown"]["total"] == itinerary["estimated_budget"]
        for leg in itinerary["intercity_legs"]:
            assert leg["from_latitude"] is not None
            assert leg["from_longitude"] is not None
            assert leg["to_latitude"] is not None
            assert leg["to_longitude"] is not None

    missing_resp = client.get("/trip/demos/does_not_exist")
    assert missing_resp.status_code == 404

    after_quota = client.get("/trip/quota").json()
    assert after_quota["plans_used_today"] == 0
    assert after_quota["chat_used_this_hour"] == 0


def test_per_ip_daily_plan_quota_and_proxy_ip_isolation(
    client: TestClient, monkeypatch
) -> None:
    monkeypatch.setattr(quota_service, "QUOTA_ENFORCEMENT_ENABLED", True)
    monkeypatch.setattr(quota_service, "DAILY_FREE_PLANS_PER_IP", 2)
    monkeypatch.setattr(quota_service, "TRUST_PROXY_HEADERS", True)

    payload = {
        "destination": "Krakow",
        "start_date": "2026-12-10",
        "end_date": "2026-12-11",
        "travelers": 2,
        "budget": 800,
    }

    ip_a_headers = {"cf-connecting-ip": "203.0.113.10"}
    ip_b_headers = {"x-forwarded-for": "198.51.100.77, 10.0.0.1"}

    # IP A consumes 2 plans via /trip/generate and /trip/agent/generate/stream
    r1 = client.post("/trip/generate", json=payload, headers=ip_a_headers)
    assert r1.status_code == 200

    r2 = client.post("/trip/agent/generate/stream", json=payload, headers=ip_a_headers)
    assert r2.status_code == 200

    q_a = client.get("/trip/quota", headers=ip_a_headers).json()
    assert q_a["plans_used_today"] == 2
    assert q_a["plans_remaining_today"] == 0

    # 3rd plan from IP A gets pre-flight HTTP 429
    r3 = client.post("/trip/agent/generate/stream", json=payload, headers=ip_a_headers)
    assert r3.status_code == 429
    assert r3.json()["detail"]["code"] == "ip_daily_plan_limit_reached"

    # Mid-stream chat->plan generation from IP A emits structured SSE error event
    chat_stream_resp = client.post(
        "/trip/agent/chat/stream",
        json={
            "message": "Visit Krakow from 2026-12-10 to 2026-12-11, 2 people, budget $800, no preferences"
        },
        headers=ip_a_headers,
    )
    assert chat_stream_resp.status_code == 200
    events = _parse_sse_events(chat_stream_resp.text)
    error_events = [p for name, p in events if name == "error"]
    assert len(error_events) == 1
    assert error_events[0]["status_code"] == 429
    assert error_events[0]["detail"]["code"] == "ip_daily_plan_limit_reached"

    # IP B still has full independent quota
    q_b = client.get("/trip/quota", headers=ip_b_headers).json()
    assert q_b["plans_remaining_today"] == 2
    r_b = client.post("/trip/generate", json=payload, headers=ip_b_headers)
    assert r_b.status_code == 200


def test_per_ip_hourly_chat_quota_enforced_across_chat_edit_and_memory(
    client: TestClient, monkeypatch
) -> None:
    monkeypatch.setattr(quota_service, "QUOTA_ENFORCEMENT_ENABLED", True)
    monkeypatch.setattr(quota_service, "HOURLY_CHAT_MESSAGES_PER_IP", 2)
    headers = {"cf-connecting-ip": "203.0.113.55"}

    # 1. Chat message consumes 1 chat quota
    c1 = client.post("/trip/agent/chat", json={"message": "Hello"}, headers=headers)
    assert c1.status_code == 200

    # 2. Adding user memory consumes 1 chat quota
    m1 = client.post(
        "/user/u_quota/memories",
        json={"category": "dietary", "content": "Vegetarian"},
        headers=headers,
    )
    assert m1.status_code == 200

    # 3. Subsequent chat, edit, and memory POST all return 429
    c2 = client.post("/trip/agent/chat", json={"message": "Again"}, headers=headers)
    assert c2.status_code == 429
    assert c2.json()["detail"]["code"] == "ip_hourly_chat_limit_reached"

    m2 = client.post(
        "/user/u_quota/memories",
        json={"category": "style", "content": "Museums"},
        headers=headers,
    )
    assert m2.status_code == 429

    q = client.get("/trip/quota", headers=headers).json()
    assert q["chat_used_this_hour"] == 2
    assert q["chat_remaining_this_hour"] == 0


def test_global_daily_kill_switch_triggers_from_observability_record_run(
    client: TestClient, monkeypatch
) -> None:
    monkeypatch.setattr(quota_service, "QUOTA_ENFORCEMENT_ENABLED", True)
    monkeypatch.setattr(quota_service, "MAX_DAILY_GLOBAL_TOKENS", 1000)
    monkeypatch.setattr(quota_service, "MAX_DAILY_GLOBAL_COST_USD", 0.50)

    observability_service.record_run(
        AgentRunMetrics(
            run_id="run_test_kill",
            endpoint="agent_generate",
            destination="Krakow",
            model="gemini-3.5-flash-lite",
            started_at="2026-12-05T12:00:00+00:00",
            total_tokens=1000,
            estimated_cost_usd=0.002,
        )
    )

    quota = client.get("/trip/quota").json()
    assert quota["global_kill_switch_active"] is True
    assert quota["global_daily_tokens_used"] == 1000

    gen_resp = client.post(
        "/trip/generate",
        json={
            "destination": "Krakow",
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
            "travelers": 2,
            "budget": 800,
        },
    )
    assert gen_resp.status_code == 429
    assert gen_resp.json()["detail"]["code"] == "global_daily_quota_exceeded"

    # Instant demos remain accessible even when the kill switch is active
    demo_resp = client.get("/trip/demos/demo_krakow_winter")
    assert demo_resp.status_code == 200
    assert demo_resp.json()["trip_id"] == "demo_krakow_winter"


def test_global_daily_total_usage_limit_across_ips(
    client: TestClient, monkeypatch
) -> None:
    assert quota_service.MAX_DAILY_GLOBAL_REQUESTS == 100
    monkeypatch.setattr(quota_service, "QUOTA_ENFORCEMENT_ENABLED", True)
    monkeypatch.setattr(quota_service, "MAX_DAILY_GLOBAL_REQUESTS", 3)
    monkeypatch.setattr(quota_service, "TRUST_PROXY_HEADERS", True)

    payload = {
        "destination": "Krakow",
        "start_date": "2026-12-10",
        "end_date": "2026-12-11",
        "travelers": 2,
        "budget": 800,
    }

    # 1. Plan generation from IP 1 consumes 1 global use
    r1 = client.post(
        "/trip/generate", json=payload, headers={"cf-connecting-ip": "203.0.113.1"}
    )
    assert r1.status_code == 200

    # 2. Chat-to-plan from IP 2 consumes 1 global use (not double-counted)
    r2 = client.post(
        "/trip/agent/chat",
        json={
            "message": "Visit Krakow from 2026-12-10 to 2026-12-11, 2 people, budget $800, no preferences"
        },
        headers={"cf-connecting-ip": "203.0.113.2"},
    )
    assert r2.status_code == 200

    # 3. Chat from IP 3 consumes the 3rd global use
    r3 = client.post(
        "/trip/agent/chat",
        json={"message": "Hello"},
        headers={"cf-connecting-ip": "203.0.113.3"},
    )
    assert r3.status_code == 200

    quota = client.get("/trip/quota", headers={"cf-connecting-ip": "203.0.113.4"}).json()
    assert quota["global_kill_switch_active"] is True
    assert quota["global_daily_limit_reason"] == "daily_usage_limit"
    assert quota["global_daily_requests_used"] == 3
    assert quota["global_daily_requests_limit"] == 3
    assert quota["global_daily_requests_remaining"] == 0

    # 4. Brand-new IP 4 is blocked with "Hit total daily limit for today"
    blocked_plan = client.post(
        "/trip/generate", json=payload, headers={"cf-connecting-ip": "203.0.113.4"}
    )
    assert blocked_plan.status_code == 429
    detail = blocked_plan.json()["detail"]
    assert detail["code"] == "global_daily_quota_exceeded"
    assert detail["reason"] == "daily_usage_limit"
    assert "Hit total daily limit for today" in detail["message"]

    blocked_chat = client.post(
        "/trip/agent/chat",
        json={"message": "Hi"},
        headers={"cf-connecting-ip": "203.0.113.4"},
    )
    assert blocked_chat.status_code == 429
    assert "Hit total daily limit for today" in blocked_chat.json()["detail"]["message"]

    # Instant demos still work at zero quota
    demo_resp = client.get("/trip/demos/demo_krakow_winter")
    assert demo_resp.status_code == 200
