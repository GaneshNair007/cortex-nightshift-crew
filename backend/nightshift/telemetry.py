"""Lightweight OpenTelemetry-compatible GenAI span tracing for Night Shift.

Writes structured trace spans (trace_id, span_id, parent_span_id, duration_ms,
gen_ai.* attributes) to `runs/traces.jsonl` without requiring an external
collector or extra runtime dependencies.
"""

from __future__ import annotations

import json
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, Optional

DEFAULT_TRACES_PATH = Path(__file__).resolve().parents[2] / "runs" / "traces.jsonl"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_trace_id() -> str:
    return uuid.uuid4().hex


def _new_span_id() -> str:
    return uuid.uuid4().hex[:16]


def record_span(
    name: str,
    trace_id: str,
    start_time_ns: int,
    end_time_ns: int,
    parent_span_id: Optional[str] = None,
    status: str = "OK",
    attributes: Optional[Dict[str, Any]] = None,
    traces_path: Path = DEFAULT_TRACES_PATH,
) -> Dict[str, Any]:
    span = {
        "trace_id": trace_id,
        "span_id": _new_span_id(),
        "parent_span_id": parent_span_id,
        "name": name,
        "timestamp": _now_iso(),
        "start_time_ns": start_time_ns,
        "end_time_ns": end_time_ns,
        "duration_ms": round((end_time_ns - start_time_ns) / 1_000_000, 2),
        "status": status,
        "attributes": attributes or {},
    }
    traces_path.parent.mkdir(parents=True, exist_ok=True)
    with traces_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(span) + "\n")
    return span


@contextmanager
def trace_step(
    name: str,
    trace_id: str,
    parent_span_id: Optional[str] = None,
    attributes: Optional[Dict[str, Any]] = None,
    traces_path: Path = DEFAULT_TRACES_PATH,
) -> Iterator[Dict[str, Any]]:
    """Context manager that emits one OTel-compatible span for a Night Shift step."""
    attrs: Dict[str, Any] = dict(attributes or {})
    start_ns = time.time_ns()
    status = "OK"
    try:
        yield attrs
    except Exception as exc:
        status = "ERROR"
        attrs["error.message"] = str(exc)
        raise
    finally:
        record_span(
            name=name,
            trace_id=trace_id,
            start_time_ns=start_ns,
            end_time_ns=time.time_ns(),
            parent_span_id=parent_span_id,
            status=status,
            attributes=attrs,
            traces_path=traces_path,
        )
