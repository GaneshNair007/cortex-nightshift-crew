"""Bridge between CORTEX Cloud Autopilot and Future AGI Omega (`omega-client`).

Follows the official `omega-client` thread/run protocol (`omega serve`).
Never logs or returns bearer tokens, and reports unavailability honestly when
`OMEGA_SERVER_URL` / `OMEGA_BEARER_TOKEN` or `omega-client` is not installed.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from typing import Any, Dict, Optional

REPO_ROOT = Path(__file__).resolve().parents[2]


def _omega_client_installed() -> bool:
    try:
        import omega_client  # type: ignore  # noqa: F401

        return True
    except ImportError:
        return False


def _sanitize_cli_model(model: str) -> Optional[str]:
    """Validate Omega CLI model spec (e.g. 'ollama:llama3.1:latest')."""
    cleaned = model.strip()
    if not cleaned or cleaned.startswith("-"):
        return None
    if not all(c.isalnum() or c in "._:/-" for c in cleaned):
        return None
    return cleaned


def _sanitize_cli_goal(goal: str, max_length: int = 2000) -> str:
    cleaned = goal.replace("\x00", " ").replace("\r", " ").strip()
    if cleaned.startswith("-"):
        cleaned = f"Goal: {cleaned}"
    return cleaned[:max_length]


def _find_tirion_bin() -> Optional[str]:
    found = shutil.which("tirion")
    if found:
        return found
    win_default = Path.home() / "AppData" / "Local" / "Programs" / "tirion" / "tirion.exe"
    return str(win_default) if win_default.exists() else None


def get_integration_status() -> Dict[str, Any]:
    """Return safe, secret-free readiness status for Night Shift components."""
    omega_url = os.getenv("OMEGA_SERVER_URL", "").strip()
    omega_token_set = bool(os.getenv("OMEGA_BEARER_TOKEN", "").strip())
    omega_cli_model = os.getenv("OMEGA_CLI_MODEL", "").strip()
    omega_cli_available = shutil.which("omega") is not None
    sonar_host = os.getenv("SONAR_HOST_URL", "https://sonarcloud.io").strip()
    sonar_token_set = bool(os.getenv("SONAR_TOKEN", "").strip())

    if _omega_client_installed() and omega_url and omega_token_set:
        omega_mode = "connected_server"
    elif omega_cli_available and omega_cli_model:
        omega_mode = "connected_local_cli"
    else:
        omega_mode = "standby"

    return {
        "omega": {
            "sdk_installed": _omega_client_installed(),
            "server_url_configured": bool(omega_url),
            "bearer_token_configured": omega_token_set,
            "cli_model": omega_cli_model or None,
            "cli_available": omega_cli_available,
            "team_definition_present": (REPO_ROOT / "nightshift" / "omega" / "src" / "nightshift-team.ts").exists(),
            "mode": omega_mode,
        },
        "tirion": {
            "cli_available": _find_tirion_bin() is not None,
            "rules_present": (REPO_ROOT / "nightshift" / "tirion" / "rules.md").exists(),
            "script_present": (REPO_ROOT / "nightshift" / "tirion" / "run_nightshift_tirion.ps1").exists(),
        },
        "sonarqube": {
            "properties_present": (REPO_ROOT / "sonar-project.properties").exists(),
            "workflow_present": (REPO_ROOT / ".github" / "workflows" / "sonarqube.yml").exists(),
            "scanner_cli_available": shutil.which("sonar-scanner") is not None,
            "host_url": sonar_host,
            "token_configured": sonar_token_set,
        },
    }


class OmegaNightShiftBridge:
    """Thin wrapper over Future AGI's zero-dependency `omega-client` SDK."""

    def __init__(
        self,
        server_url: Optional[str] = None,
        bearer_token: Optional[str] = None,
        entry_id: Optional[str] = None,
        timeout: int = 45,
    ):
        self.server_url = (server_url if server_url is not None else os.getenv("OMEGA_SERVER_URL", "")).strip()
        self.bearer_token = (bearer_token if bearer_token is not None else os.getenv("OMEGA_BEARER_TOKEN", "")).strip()
        self.entry_id = (entry_id if entry_id is not None else os.getenv("OMEGA_ENTRY_ID", "")).strip()
        self.timeout = timeout

    @property
    def is_configured(self) -> bool:
        return bool(self.server_url and self.bearer_token)

    def dispatch_cycle(self, goal: str, thread_id: Optional[str] = None) -> Dict[str, Any]:
        """Dispatch a Night Shift goal to an Omega deployment or local Omega CLI.

        Returns a structured status dict without throwing when Omega is absent.
        """
        raw_cli_model = os.getenv("OMEGA_CLI_MODEL", "").strip()
        if not self.is_configured and raw_cli_model:
            cli_model = _sanitize_cli_model(raw_cli_model)
            if not cli_model:
                return {"dispatched": False, "status": "invalid_model_spec", "reason": "OMEGA_CLI_MODEL failed validation."}
            safe_goal = _sanitize_cli_goal(goal)
            omega_bin = shutil.which("omega")
            if not omega_bin:
                return {
                    "dispatched": False,
                    "status": "skipped_cli_missing",
                    "reason": "OMEGA_CLI_MODEL is set, but `omega` CLI is not installed on PATH.",
                }
            env = dict(os.environ)
            env.setdefault("OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS", "180000")
            try:
                completed = subprocess.run(
                    [
                        omega_bin,
                        "agents",
                        "run",
                        safe_goal,
                        "--model",
                        cli_model,
                        "--workspace",
                        str(REPO_ROOT),
                    ],
                    capture_output=True,
                    text=True,
                    timeout=max(self.timeout, 180),
                    env=env,
                    check=False,
                    shell=False,
                )
                return {
                    "dispatched": True,
                    "status": "completed" if completed.returncode == 0 else "error",
                    "mode": "local_cli",
                    "model": cli_model,
                    "returncode": completed.returncode,
                    "output_tail": (completed.stdout or completed.stderr)[-1500:],
                }
            except subprocess.TimeoutExpired:
                return {
                    "dispatched": True,
                    "status": "timeout",
                    "mode": "local_cli",
                    "model": cli_model,
                }
            except OSError as exc:
                return {"dispatched": False, "status": "error", "reason": str(exc)}

        if not self.is_configured:
            return {
                "dispatched": False,
                "status": "skipped_unconfigured",
                "reason": "OMEGA_SERVER_URL and OMEGA_BEARER_TOKEN (or OMEGA_CLI_MODEL) are not set.",
            }

        try:
            from omega_client import connect  # type: ignore
        except ImportError:
            return {
                "dispatched": False,
                "status": "skipped_sdk_missing",
                "reason": "Install `omega-client` (pip install omega-client) to dispatch live Omega runs.",
            }

        try:
            client = connect(self.server_url, self.bearer_token, timeout=self.timeout)
            entry_id = self.entry_id
            if not entry_id:
                entries = client.entries()
                if not entries:
                    return {
                        "dispatched": False,
                        "status": "error_no_entries",
                        "reason": "Omega deployment returned no runnable entries.",
                    }
                entry_id = entries[0]["id"] if isinstance(entries[0], dict) else str(entries[0])

            if not thread_id:
                thread = client.threads.create({"entryId": entry_id})
                thread_id = thread["id"]

            result = client.runs.wait({"input": goal}, thread_id=thread_id)
            return {
                "dispatched": True,
                "status": "completed",
                "entry_id": entry_id,
                "thread_id": thread_id,
                "result": result,
            }
        except Exception as exc:
            return {
                "dispatched": False,
                "status": "error",
                "reason": str(exc),
            }
