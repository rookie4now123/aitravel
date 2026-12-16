from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
import threading
import time
from typing import Any
from uuid import uuid4

from pydantic import BaseModel, Field


# Estimated pricing in USD per 1,000,000 tokens (input, output)
MODEL_PRICING_PER_MILLION: dict[str, tuple[float, float]] = {
    "gemini-3.1-flash-lite": (0.25, 1.50),
    "gemini-3.5-flash-lite": (0.30, 2.50),
}
DEFAULT_PRICING_PER_MILLION = (0.25, 1.50)
MAX_STORED_RUNS = 100


class LLMCallMetric(BaseModel):
    step: str
    model: str
    duration_ms: int
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


class ToolCallMetric(BaseModel):
    tool: str
    args: dict[str, Any] = Field(default_factory=dict)
    duration_ms: int
    ok: bool = True


class AgentRunMetrics(BaseModel):
    run_id: str
    endpoint: str
    destination: str | None = None
    model: str
    started_at: str
    total_duration_ms: int = 0
    llm_call_count: int = 0
    tool_call_count: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    critic_passed: bool | None = None
    revision_triggered: bool = False
    llm_calls: list[LLMCallMetric] = Field(default_factory=list)
    tool_calls: list[ToolCallMetric] = Field(default_factory=list)


def extract_token_usage(ai_message: object) -> tuple[int, int, int]:
    """Extract (prompt_tokens, completion_tokens, total_tokens) from LangChain or google-genai responses."""
    if ai_message is None:
        return 0, 0, 0

    usage = getattr(ai_message, "usage_metadata", None)
    if isinstance(usage, dict) and usage:
        prompt_t = int(usage.get("input_tokens") or usage.get("prompt_tokens") or 0)
        comp_t = int(usage.get("output_tokens") or usage.get("completion_tokens") or 0)
        total_t = int(usage.get("total_tokens") or (prompt_t + comp_t))
        return prompt_t, comp_t, total_t
    if usage is not None and not isinstance(usage, dict):
        prompt_t = int(getattr(usage, "prompt_token_count", 0) or getattr(usage, "input_tokens", 0) or 0)
        comp_t = int(getattr(usage, "candidates_token_count", 0) or getattr(usage, "output_tokens", 0) or 0)
        total_t = int(getattr(usage, "total_token_count", 0) or getattr(usage, "total_tokens", 0) or (prompt_t + comp_t))
        if prompt_t or comp_t or total_t:
            return prompt_t, comp_t, total_t

    resp_meta = getattr(ai_message, "response_metadata", None)
    if isinstance(resp_meta, dict):
        token_usage = resp_meta.get("token_usage") or resp_meta.get("usage_metadata") or {}
        if isinstance(token_usage, dict) and token_usage:
            prompt_t = int(
                token_usage.get("prompt_token_count")
                or token_usage.get("prompt_tokens")
                or token_usage.get("input_tokens")
                or 0
            )
            comp_t = int(
                token_usage.get("candidates_token_count")
                or token_usage.get("completion_tokens")
                or token_usage.get("output_tokens")
                or 0
            )
            total_t = int(
                token_usage.get("total_token_count")
                or token_usage.get("total_tokens")
                or (prompt_t + comp_t)
            )
            return prompt_t, comp_t, total_t

    return 0, 0, 0


def estimate_llm_cost_usd(model: str, prompt_tokens: int, completion_tokens: int) -> float:
    """Estimate USD cost for a model call based on token counts."""
    model_l = (model or "").lower()
    in_price, out_price = DEFAULT_PRICING_PER_MILLION
    for prefix, prices in MODEL_PRICING_PER_MILLION.items():
        if prefix in model_l:
            in_price, out_price = prices
            break
    cost = (prompt_tokens * in_price + completion_tokens * out_price) / 1_000_000.0
    return round(cost, 6)


class AgentRunTracker:
    """Collects latency, token usage, tool timings, and critic outcomes for a single agent run."""

    def __init__(self, endpoint: str, model: str, destination: str | None = None) -> None:
        self.run_id = f"run_{uuid4().hex[:12]}"
        self.endpoint = endpoint
        self.model = model
        self.destination = destination
        self.started_at = datetime.now(timezone.utc).isoformat()
        self._start_mono = time.monotonic()
        self._lock = threading.Lock()
        self.llm_calls: list[LLMCallMetric] = []
        self.tool_calls: list[ToolCallMetric] = []
        self.critic_passed: bool | None = None
        self.revision_triggered: bool = False

    def elapsed_ms(self) -> int:
        return int(round((time.monotonic() - self._start_mono) * 1000))

    def record_llm_call(self, step: str, duration_ms: int, ai_message: object) -> None:
        prompt_t, comp_t, total_t = extract_token_usage(ai_message)
        with self._lock:
            self.llm_calls.append(
                LLMCallMetric(
                    step=step,
                    model=self.model,
                    duration_ms=duration_ms,
                    prompt_tokens=prompt_t,
                    completion_tokens=comp_t,
                    total_tokens=total_t,
                )
            )

    def record_tool_call(
        self,
        tool: str,
        args: dict[str, Any],
        duration_ms: int,
        ok: bool = True,
    ) -> None:
        with self._lock:
            self.tool_calls.append(
                ToolCallMetric(tool=tool, args=args, duration_ms=duration_ms, ok=ok)
            )

    def finalize(self) -> AgentRunMetrics:
        with self._lock:
            llm_calls_snapshot = list(self.llm_calls)
            tool_calls_snapshot = list(self.tool_calls)
            critic_passed = self.critic_passed
            revision_triggered = self.revision_triggered

        prompt_tokens = sum(c.prompt_tokens for c in llm_calls_snapshot)
        completion_tokens = sum(c.completion_tokens for c in llm_calls_snapshot)
        total_tokens = sum(c.total_tokens for c in llm_calls_snapshot)
        return AgentRunMetrics(
            run_id=self.run_id,
            endpoint=self.endpoint,
            destination=self.destination,
            model=self.model,
            started_at=self.started_at,
            total_duration_ms=self.elapsed_ms(),
            llm_call_count=len(llm_calls_snapshot),
            tool_call_count=len(tool_calls_snapshot),
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=total_tokens,
            estimated_cost_usd=estimate_llm_cost_usd(
                self.model, prompt_tokens, completion_tokens
            ),
            critic_passed=critic_passed,
            revision_triggered=revision_triggered,
            llm_calls=llm_calls_snapshot,
            tool_calls=tool_calls_snapshot,
        )


_metrics_lock = threading.Lock()
_recent_runs: deque[AgentRunMetrics] = deque(maxlen=MAX_STORED_RUNS)


def record_run(metrics: AgentRunMetrics) -> None:
    from app.services.quota_service import record_global_usage
    with _metrics_lock:
        _recent_runs.appendleft(metrics)
    record_global_usage(metrics.total_tokens, metrics.estimated_cost_usd)


def get_observability_summary(limit: int = 20) -> dict[str, Any]:
    """Return aggregate observability stats plus the most recent agent runs."""
    with _metrics_lock:
        runs = list(_recent_runs)

    total_runs = len(runs)
    total_tokens = sum(r.total_tokens for r in runs)
    total_cost = round(sum(r.estimated_cost_usd for r in runs), 6)
    avg_latency_ms = (
        int(round(sum(r.total_duration_ms for r in runs) / total_runs))
        if total_runs > 0
        else 0
    )

    tool_counts: dict[str, int] = {}
    for run in runs:
        for tc in run.tool_calls:
            tool_counts[tc.tool] = tool_counts.get(tc.tool, 0) + 1

    return {
        "total_runs_recorded": total_runs,
        "avg_latency_ms": avg_latency_ms,
        "total_tokens": total_tokens,
        "total_estimated_cost_usd": total_cost,
        "tool_usage_counts": tool_counts,
        "recent_runs": [r.model_dump(mode="json") for r in runs[: max(limit, 1)]],
    }