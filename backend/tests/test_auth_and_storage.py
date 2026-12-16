from __future__ import annotations

from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient
import jwt
import pytest

from app.schemas.trip import (
    BudgetBreakdown,
    DayPlan,
    Itinerary,
    SpotItem,
)
from app.services import auth as auth_service
from app.services import quota_service, storage_service


def _generate_rsa_cert_and_key() -> tuple[rsa.RSAPrivateKey, str]:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name(
        [x509.NameAttribute(NameOID.COMMON_NAME, "local-google-oauth-test")]
    )
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(private_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=1))
        .sign(private_key, hashes.SHA256())
    )
    cert_pem = cert.public_bytes(serialization.Encoding.PEM).decode("utf-8")
    return private_key, cert_pem


def _sign_google_id_token(
    private_key: rsa.RSAPrivateKey,
    *,
    audience: str,
    sub: str,
    email: str,
    name: str,
) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "iss": "https://accounts.google.com",
        "aud": audience,
        "sub": sub,
        "email": email,
        "email_verified": True,
        "name": name,
        "picture": "https://example.com/avatar.png",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=15)).timestamp()),
    }
    return str(
        jwt.encode(
            payload,
            private_key,
            algorithm="RS256",
            headers={"kid": "kid-test-1"},
        )
    )


def _sample_itinerary(trip_id: str, destination: str = "Krakow") -> Itinerary:
    return Itinerary(
        trip_id=trip_id,
        destination=destination,
        destinations=[destination],
        summary=f"Trip to {destination}",
        intercity_legs=[],
        days=[
            DayPlan(
                day_index=1,
                date="2026-12-20",
                city=destination,
                theme="Old Town Walk",
                spots=[
                    SpotItem(
                        name="Main Square",
                        start_time="10:00",
                        end_time="12:00",
                        description="Historic walk",
                        estimated_cost=0.0,
                    )
                ],
                meals=[],
                transport=[],
                notes=[],
            )
        ],
        estimated_budget=100.0,
        budget_breakdown=BudgetBreakdown(total=100.0),
        tips=[],
        packing_tips=[],
        source_notes=[],
    )


def test_google_oauth_jwt_lifecycle_guest_mode_and_user_isolation(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    private_key, cert_pem = _generate_rsa_cert_and_key()
    certs_payload = json.dumps({"kid-test-1": cert_pem}).encode("utf-8")

    class LocalCertsHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:  # noqa: N802
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "public, max-age=300")
            self.end_headers()
            self.wfile.write(certs_payload)

    server = ThreadingHTTPServer(("127.0.0.1", 0), LocalCertsHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    client_id = "test-google-client-id.apps.googleusercontent.com"
    monkeypatch.setattr(auth_service, "AUTH_REQUIRED", False)
    monkeypatch.setattr(auth_service, "GOOGLE_OAUTH_CLIENT_ID", client_id)
    monkeypatch.setattr(
        auth_service, "GOOGLE_OAUTH_CERTS_URL", f"http://127.0.0.1:{port}/certs"
    )
    monkeypatch.setattr(auth_service, "JWT_SECRET_KEY", "test-jwt-secret-key-at-least-32-bytes")

    try:
        # 1. Guest mode works when AUTH_REQUIRED=false
        status_resp = client.get("/auth/status")
        assert status_resp.status_code == 200
        assert status_resp.json() == {
            "auth_required": False,
            "google_oauth_enabled": True,
            "guest_mode_enabled": True,
            "google_client_id": client_id,
        }
        assert client.get("/trip/demos").status_code == 200

        guest_gen = client.post(
            "/trip/generate",
            json={
                "destination": "Krakow",
                "start_date": "2026-12-20",
                "end_date": "2026-12-21",
                "travelers": 2,
                "budget": 800,
            },
        )
        assert guest_gen.status_code == 200

        guest_mem = client.post(
            "/user/guest1/memories",
            json={"category": "preference", "content": "Window seats"},
        )
        assert guest_mem.status_code == 200

        # 2. Authenticate Alice & Bob via real Google RS256 ID token + X.509 cert server
        alice_google_token = _sign_google_id_token(
            private_key,
            audience=client_id,
            sub="alice-sub-123",
            email="alice@example.com",
            name="Alice Traveler",
        )
        alice_auth = client.post("/auth/google", json={"id_token": alice_google_token})
        assert alice_auth.status_code == 200
        alice_tokens = alice_auth.json()
        assert alice_tokens["token_type"] == "bearer"
        assert alice_tokens["user"]["user_id"] == "google:alice-sub-123"
        assert alice_tokens["user"]["email"] == "alice@example.com"

        alice_headers = {"Authorization": f"Bearer {alice_tokens['access_token']}"}
        me_resp = client.get("/auth/me", headers=alice_headers)
        assert me_resp.status_code == 200
        assert me_resp.json()["user_id"] == "google:alice-sub-123"

        # Unauthenticated or bad token on /auth/me -> 401
        assert client.get("/auth/me").status_code == 401
        assert (
            client.get(
                "/auth/me", headers={"Authorization": "Bearer invalid.jwt.token"}
            ).status_code
            == 401
        )

        # Refresh token exchanges cleanly; access token rejected at /auth/refresh
        refresh_resp = client.post(
            "/auth/refresh", json={"refresh_token": alice_tokens["refresh_token"]}
        )
        assert refresh_resp.status_code == 200
        assert refresh_resp.json()["user"]["user_id"] == "google:alice-sub-123"
        assert (
            client.post(
                "/auth/refresh", json={"refresh_token": alice_tokens["access_token"]}
            ).status_code
            == 401
        )

        bob_google_token = _sign_google_id_token(
            private_key,
            audience=client_id,
            sub="bob-sub-456",
            email="bob@example.com",
            name="Bob Explorer",
        )
        bob_tokens = client.post("/auth/google", json={"id_token": bob_google_token}).json()
        bob_headers = {"Authorization": f"Bearer {bob_tokens['access_token']}"}

        # 3. Authenticated user isolation on trips & memories
        save_alice = client.post(
            "/trip/save",
            headers=alice_headers,
            json={
                "trip_id": "trip_alice_1",
                "user_id": "google:bob-sub-456",  # spoofed user_id must be ignored
                "itinerary": _sample_itinerary("trip_alice_1", "Paris").model_dump(mode="json"),
            },
        )
        assert save_alice.status_code == 200

        save_bob = client.post(
            "/trip/save",
            headers=bob_headers,
            json={
                "trip_id": "trip_bob_1",
                "itinerary": _sample_itinerary("trip_bob_1", "Rome").model_dump(mode="json"),
            },
        )
        assert save_bob.status_code == 200

        alice_trips = client.get("/trip", headers=alice_headers, params={"user_id": "google:bob-sub-456"})
        assert alice_trips.status_code == 200
        assert [item["trip_id"] for item in alice_trips.json()["items"]] == ["trip_alice_1"]

        # Alice cannot read or delete Bob's trip, nor access Bob's memories
        assert client.get("/trip/trip_bob_1", headers=alice_headers).status_code == 403
        assert client.delete("/trip/trip_bob_1", headers=alice_headers).status_code == 403
        assert (
            client.get("/user/google:bob-sub-456/memories", headers=alice_headers).status_code
            == 403
        )
        assert (
            client.post(
                "/user/google:bob-sub-456/memories",
                headers=alice_headers,
                json={"category": "style", "content": "Attempted cross-user write"},
            ).status_code
            == 403
        )

        # Alice can manage her own memories
        alice_mem = client.post(
            "/user/google:alice-sub-123/memories",
            headers=alice_headers,
            json={"category": "dietary", "content": "Pescatarian"},
        )
        assert alice_mem.status_code == 200
        assert (
            client.get("/user/google:alice-sub-123/memories", headers=alice_headers).json()["total"]
            == 1
        )

        # 4. Authenticated quota is scoped to user:<user_id> independently of IP quota
        monkeypatch.setattr(quota_service, "QUOTA_ENFORCEMENT_ENABLED", True)
        monkeypatch.setattr(quota_service, "DAILY_FREE_PLANS_PER_IP", 2)
        q_alice_before = client.get("/trip/quota", headers=alice_headers).json()
        q_bob_before = client.get("/trip/quota", headers=bob_headers).json()
        assert q_alice_before["plans_used_today"] == 0
        assert q_bob_before["plans_used_today"] == 0

        client.post(
            "/trip/generate",
            headers=alice_headers,
            json={
                "destination": "Paris",
                "start_date": "2026-12-20",
                "end_date": "2026-12-21",
                "travelers": 1,
                "budget": 500,
            },
        )
        assert client.get("/trip/quota", headers=alice_headers).json()["plans_used_today"] == 1
        assert client.get("/trip/quota", headers=bob_headers).json()["plans_used_today"] == 0

        # 5. AUTH_REQUIRED=true rejects unauthenticated protected requests
        monkeypatch.setattr(auth_service, "AUTH_REQUIRED", True)
        assert client.get("/trip").status_code == 401
        assert client.get("/user/guest1/memories").status_code == 401
        assert client.get("/trip", headers=alice_headers).status_code == 200
    finally:
        server.shutdown()
        server.server_close()


def test_storage_service_save_itinerary_upsert_updates_existing_record() -> None:
    initial = _sample_itinerary("trip_upsert_1", "Vienna")
    storage_service.save_itinerary(initial, user_id="u_test")

    updated = _sample_itinerary("trip_upsert_1", "Vienna")
    updated.summary = "Updated Vienna summary"
    storage_service.save_itinerary(updated, user_id="u_test")

    detail = storage_service.get_itinerary_by_trip_id("trip_upsert_1")
    assert detail is not None
    assert detail.user_id == "u_test"
    assert detail.itinerary.summary == "Updated Vienna summary"


def test_normalize_database_url_maps_postgres_schemes_to_psycopg() -> None:
    from app.core import config

    assert config._normalize_database_url("") == f"sqlite:///{config.SQLITE_DB_PATH.as_posix()}"
    assert (
        config._normalize_database_url("postgres://user:pass@db:5432/aitravel")
        == "postgresql+psycopg://user:pass@db:5432/aitravel"
    )
    assert (
        config._normalize_database_url("postgresql://user:pass@db:5432/aitravel")
        == "postgresql+psycopg://user:pass@db:5432/aitravel"
    )
    assert (
        config._normalize_database_url("postgresql+psycopg://user:pass@db:5432/aitravel")
        == "postgresql+psycopg://user:pass@db:5432/aitravel"
    )
