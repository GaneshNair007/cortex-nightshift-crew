"""Headless Sonar Tirion worker wrapper for Night Shift agent handoffs.

Calls `tirion --prompt <task>` when Tirion CLI is installed on the host.
Never invents execution results when the CLI is absent and never accepts
plain-text claims without verifiable native session and tool-call evidence.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any, Dict, Iterable, Optional

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ALLOWED_TOOLS = ("read_slice", "apply_patch", "write_file", "list_dir", "grep")
SESSION_ID_RE = re.compile(r"^sess_[a-f0-9]+$", flags=re.IGNORECASE)
_SENSITIVE_ENV = {
    "SONAR_TOKEN",
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "OMEGA_BEARER_TOKEN",
    "CORTEX_OPERATOR_TOKEN",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
}


def _sanitize_prompt(prompt: str, max_length: int = 2000) -> str:
    """Reject control bytes and leading CLI option flags before invoking Tirion."""
    cleaned = prompt.replace("\x00", " ").strip()
    if not cleaned:
        raise ValueError("Tirion prompt must not be empty.")
    if cleaned.startswith("-"):
        cleaned = f"Task: {cleaned}"
    return cleaned[:max_length]


def _find_tirion_bin() -> Optional[str]:
    found = shutil.which("tirion")
    if found:
        return found
    win_default = Path.home() / "AppData" / "Local" / "Programs" / "tirion" / "tirion.exe"
    return str(win_default) if win_default.exists() else None


def is_valid_tirion_evidence(result: Dict[str, Any]) -> bool:
    """Verify a Tirion result dict carries genuine session and tool-call proof."""
    if not isinstance(result, dict):
        return False
    session_id = result.get("session_id")
    calls = result.get("successful_tools")
    return (
        result.get("executed") is True
        and result.get("status") == "ok"
        and isinstance(session_id, str)
        and bool(SESSION_ID_RE.match(session_id))
        and type(calls) is int
        and calls > 0
    )


def parse_tirion_result(stdout: str, returncode: int) -> Dict[str, Any]:
    """Parse Tirion `--format result-json` output strictly (fail-closed)."""
    if returncode != 0:
        return {"executed": True, "status": "failed", "returncode": returncode}
    try:
        parsed = json.loads(stdout.strip())
    except (ValueError, TypeError):
        return {
            "executed": True,
            "status": "unverified_session",
            "returncode": 0,
            "reason": "No verifiable native Tirion result-json output.",
        }
    if not isinstance(parsed, dict):
        return {
            "executed": True,
            "status": "unverified_session",
            "returncode": 0,
            "reason": "Tirion result-json payload was not an object.",
        }
    session_id = parsed.get("session_id")
    outcome = parsed.get("outcome") if isinstance(parsed.get("outcome"), dict) else {}
    tools = parsed.get("tools") if isinstance(parsed.get("tools"), dict) else {}
    calls = tools.get("successes")
    if (
        outcome.get("status") == "completed"
        and parsed.get("exit_code") == 0
        and isinstance(session_id, str)
        and SESSION_ID_RE.match(session_id)
        and type(calls) is int
        and calls > 0
    ):
        return {
            "executed": True,
            "status": "ok",
            "returncode": 0,
            "session_id": session_id,
            "successful_tools": calls,
            "tool_calls": tools.get("calls", calls),
            "tool_errors": tools.get("errors", 0),
        }
    return {
        "executed": True,
        "status": "unverified_session",
        "returncode": 0,
        "reason": "No verifiable native Tirion tool-call session evidence.",
    }


def run_tirion_prompt(
    prompt: str,
    cwd: Optional[Path] = None,
    timeout_seconds: int = 300,
    allowed_tools: Optional[Iterable[str]] = None,
    max_model_requests: int = 8,
) -> Dict[str, Any]:
    """Invoke headless Tirion CLI for a bounded maintenance/remediation task."""
    tirion_bin = _find_tirion_bin()
    if not tirion_bin:
        return {
            "executed": False,
            "status": "skipped_cli_missing",
            "reason": "Tirion CLI is not installed on PATH. Install from https://www.tirioncode.com/docs/.",
        }

    try:
        safe_prompt = _sanitize_prompt(prompt)
    except ValueError as exc:
        return {"executed": False, "status": "invalid_prompt", "reason": str(exc)}

    work_dir = (cwd or REPO_ROOT).resolve()
    cmd = [tirion_bin]
    profile = os.getenv("TIRION_PROVIDER_PROFILE", "").strip()
    model = os.getenv("TIRION_BASE_MODEL", "").strip()
    if profile and all(c.isalnum() or c in "._-" for c in profile):
        cmd.extend(["--build-provider-profile", profile])
    if model and all(c.isalnum() or c in "._:/-" for c in model):
        cmd.extend(["--build-base-model", model])
    compact_mode = os.getenv("TIRION_COMPACT_MODE", "true").strip().lower() not in {"0", "false", "no"}
    compact_inst = REPO_ROOT / "nightshift" / "tirion" / "compact_instructions.md"
    if compact_mode and compact_inst.exists():
        cmd.extend(["--instructions-file", str(compact_inst)])
    cmd.extend([
        "--no-subagents",
        "--no-memory-auto-save",
        "--access", "workspace",
        "--max-model-requests", str(max(1, int(max_model_requests))),
    ])
    tools = tuple(allowed_tools) if allowed_tools is not None else DEFAULT_ALLOWED_TOOLS
    for tool_name in tools:
        if tool_name and all(c.isalnum() or c in "_-*" for c in tool_name):
            cmd.extend(["--allow-tool", tool_name])
    cmd.extend(["--format", "result-json", "--prompt", safe_prompt])

    try:
        # Keep CI / repo / Sonar credentials away from the model-facing process.
        worker_env = {
            key: value
            for key, value in os.environ.items()
            if key.upper() not in _SENSITIVE_ENV
        }
        completed = subprocess.run(
            cmd,
            env=worker_env,
            cwd=str(work_dir),
            capture_output=True,
            text=True,
            timeout=timeout_seconds,
            check=False,
            shell=False,
        )
        return parse_tirion_result(completed.stdout or "", completed.returncode)
    except subprocess.TimeoutExpired:
        return {
            "executed": True,
            "status": "timeout",
            "reason": f"Tirion timed out after {timeout_seconds}s.",
        }
    except OSError as exc:
        return {
            "executed": False,
            "status": "error",
            "reason": str(exc),
        }
