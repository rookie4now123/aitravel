from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading

from fastapi.testclient import TestClient
import pytest

from app.api.routes import maps as maps_route
from app.core import config

_DUMMY_PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"


class _TileServerState:
    def __init__(self) -> None:
        self.requests: list[str] = []
        self.status_code = 200


def _start_tile_server() -> tuple[ThreadingHTTPServer, _TileServerState, threading.Thread]:
    state = _TileServerState()

    class _Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            state.requests.append(self.path)
            if state.status_code != 200:
                self.send_response(state.status_code)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":"api key required"}')
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.end_headers()
            self.wfile.write(_DUMMY_PNG)

        def log_message(self, format: str, *args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, state, thread


def test_tile_proxy_fetches_and_caches_tiles_with_server_key(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    maps_route.clear_tile_cache()
    server, state, thread = _start_tile_server()
    try:
        base_url = f"http://127.0.0.1:{server.server_address[1]}"
        monkeypatch.setattr(config, "CARTO_TILE_BASE_URL", base_url)
        monkeypatch.setattr(config, "CARTO_API_KEY", "secret-carto-key")

        resp = client.get("/maps/tiles/voyager/3/4/2.png")
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("image/png")
        assert resp.headers["cache-control"] == "public, max-age=86400"
        assert resp.content == _DUMMY_PNG
        assert state.requests == ["/rastertiles/voyager/3/4/2.png?key=secret-carto-key"]

        # Second request via /api/v1 prefix hits in-memory cache
        cached_resp = client.get("/api/v1/maps/tiles/voyager/3/4/2.png")
        assert cached_resp.status_code == 200
        assert cached_resp.content == _DUMMY_PNG
        assert len(state.requests) == 1

        retina_resp = client.get("/api/v1/maps/tiles/dark_all/3/4/2@2x.png")
        assert retina_resp.status_code == 200
        assert state.requests[-1] == "/dark_all/3/4/2@2x.png?key=secret-carto-key"
    finally:
        maps_route.clear_tile_cache()
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_tile_proxy_validates_params_and_redacts_upstream_errors(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    maps_route.clear_tile_cache()
    assert client.get("/maps/tiles/unknown/1/0/0.png").status_code == 404
    assert client.get("/maps/tiles/voyager/21/0/0.png").status_code == 400
    assert client.get("/maps/tiles/voyager/2/4/0.png").status_code == 400
    assert client.get("/maps/tiles/voyager/2/0/4.png").status_code == 400
    assert client.get("/maps/tiles/voyager/2/0/0.jpg").status_code == 400

    server, state, thread = _start_tile_server()
    try:
        state.status_code = 401
        base_url = f"http://127.0.0.1:{server.server_address[1]}"
        monkeypatch.setattr(config, "CARTO_TILE_BASE_URL", base_url)
        monkeypatch.setattr(config, "CARTO_API_KEY", "secret-carto-key")

        resp = client.get("/maps/tiles/voyager/3/1/1.png")
        assert resp.status_code == 401
        assert "secret-carto-key" not in resp.text
    finally:
        maps_route.clear_tile_cache()
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)
