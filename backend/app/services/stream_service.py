from __future__ import annotations

import json
import queue
import threading
from typing import Any, Callable

from fastapi import HTTPException
from fastapi.responses import StreamingResponse

_STREAM_END = object()


def format_sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def create_sse_response(
    worker_fn: Callable[[Callable[[str, dict[str, Any]], None]], Any],
) -> StreamingResponse:
    """Run a blocking agent function on a background thread and stream SSE events in real time."""
    event_queue: queue.Queue = queue.Queue()

    def emit(event_type: str, payload: dict[str, Any]) -> None:
        event_queue.put((event_type, payload))

    def runner() -> None:
        try:
            result = worker_fn(emit)
            result_data = (
                result.model_dump(mode="json")
                if hasattr(result, "model_dump")
                else result
            )
            event_queue.put(("result", result_data))
            event_queue.put(("done", {"status": "completed"}))
        except HTTPException as exc:
            # Preserves structured 429 quota payloads if triggered mid-stream (e.g., chat -> plan generation)
            event_queue.put(
                (
                    "error",
                    {
                        "status_code": exc.status_code,
                        "detail": exc.detail,
                    },
                )
            )
        except Exception as exc:
            event_queue.put(("error", {"status_code": 500, "detail": str(exc)}))
        finally:
            event_queue.put(_STREAM_END)

    threading.Thread(target=runner, daemon=True).start()

    def event_generator():
        while True:
            try:
                item = event_queue.get(timeout=15.0)
            except queue.Empty:
                yield ": keep-alive\n\n"
                continue
            if item is _STREAM_END:
                break
            event_type, payload = item
            yield format_sse(event_type, payload)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
