from __future__ import annotations

import asyncio
from collections import OrderedDict
import re
import time

from fastapi import APIRouter, HTTPException, Response
import httpx

from app.core import config

router = APIRouter(prefix="/maps", tags=["maps"])

_STYLE_PATHS = {
    "voyager": "rastertiles/voyager",
    "dark_all": "dark_all",
}
_SUBDOMAINS = ("a", "b", "c", "d")
_TILE_FILE_RE = re.compile(r"^(?P<y>\d+)(?P<scale>@2x)?\.png$")
_MAX_ZOOM = 20
_TILE_CACHE_MAX_ENTRIES = 512
_TILE_CACHE_TTL_SECONDS = 3600

_tile_cache: OrderedDict[tuple[str, str, str, int, int, str], tuple[float, bytes, str]] = OrderedDict()
_tile_cache_lock = asyncio.Lock()
_http_client: httpx.AsyncClient | None = None


def _get_http_client() -> httpx.AsyncClient:
    global _http_client
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.AsyncClient(
            timeout=config.CARTO_TILE_TIMEOUT_SECONDS,
            follow_redirects=True,
        )
    return _http_client


async def close_tile_http_client() -> None:
    """Close the shared upstream tile HTTP client cleanly on shutdown."""
    global _http_client
    if _http_client is not None and not _http_client.is_closed:
        await _http_client.aclose()
    _http_client = None


def clear_tile_cache() -> None:
    """Clear the in-memory tile cache (useful for test isolation)."""
    _tile_cache.clear()


def _resolve_upstream_url(style_path: str, z: int, x: int, tile_file: str) -> str:
    base_url = config.CARTO_TILE_BASE_URL
    if "{s}" in base_url:
        subdomain = _SUBDOMAINS[(x + z) % len(_SUBDOMAINS)]
        base_url = base_url.replace("{s}", subdomain)
    return f"{base_url}/{style_path}/{z}/{x}/{tile_file}"


@router.get("/tiles/{style}/{z}/{x}/{tile_file}")
async def proxy_carto_tile(
    style: str,
    z: int,
    x: int,
    tile_file: str,
) -> Response:
    """Proxy Carto basemap PNG tiles while keeping CARTO_API_KEY on the server."""
    style_path = _STYLE_PATHS.get(style)
    if style_path is None:
        raise HTTPException(status_code=404, detail="Unsupported map tile style.")

    if z < 0 or z > _MAX_ZOOM:
        raise HTTPException(status_code=400, detail="Zoom level out of range.")

    max_coord = 1 << z
    if x < 0 or x >= max_coord:
        raise HTTPException(status_code=400, detail="Tile X coordinate out of range.")

    match = _TILE_FILE_RE.fullmatch(tile_file)
    if match is None:
        raise HTTPException(status_code=400, detail="Invalid map tile filename.")

    y = int(match.group("y"))
    if y < 0 or y >= max_coord:
        raise HTTPException(status_code=400, detail="Tile Y coordinate out of range.")

    api_key = config.CARTO_API_KEY
    cache_key = (config.CARTO_TILE_BASE_URL, api_key, style, z, x, tile_file)
    now = time.monotonic()

    async with _tile_cache_lock:
        cached = _tile_cache.get(cache_key)
        if cached is not None:
            expires_at, cached_body, cached_type = cached
            if now < expires_at:
                _tile_cache.move_to_end(cache_key)
                return Response(
                    content=cached_body,
                    media_type=cached_type,
                    headers={"Cache-Control": "public, max-age=86400"},
                )
            _tile_cache.pop(cache_key, None)

    upstream_url = _resolve_upstream_url(style_path, z, x, tile_file)
    params = {"key": api_key} if api_key else None

    try:
        client = _get_http_client()
        upstream = await client.get(upstream_url, params=params)
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502,
            detail="Unable to reach upstream map tile provider.",
        ) from exc

    if upstream.status_code != 200:
        status_code = upstream.status_code if 400 <= upstream.status_code < 500 else 502
        raise HTTPException(
            status_code=status_code,
            detail=f"Upstream map tile provider returned HTTP {upstream.status_code}.",
        )

    content_type = upstream.headers.get("content-type", "image/png").split(";")[0].strip() or "image/png"
    body = upstream.content

    async with _tile_cache_lock:
        _tile_cache[cache_key] = (now + _TILE_CACHE_TTL_SECONDS, body, content_type)
        _tile_cache.move_to_end(cache_key)
        while len(_tile_cache) > _TILE_CACHE_MAX_ENTRIES:
            _tile_cache.popitem(last=False)

    return Response(
        content=body,
        media_type=content_type,
        headers={"Cache-Control": "public, max-age=86400"},
    )
