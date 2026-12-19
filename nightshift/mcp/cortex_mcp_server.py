"""Minimal stdio JSON-RPC MCP server exposing CORTEX Night Shift read-only tools.

Compatible with Sonar Tirion, Future AGI Omega, and any MCP client.
Never exposes tokens or permits mutating infrastructure actions.

Usage:
    python nightshift/mcp/cortex_mcp_server.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Dict

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.nightshift.morning_report import build_morning_report, load_run_log
from backend.nightshift.omega_bridge import get_integration_status
from backend.nightshift.sonarqube_client import fetch_sonar_status

TOOLS = [
    {
        "name": "get_nightshift_status",
        "description": "Return safe, secret-free Night Shift integration readiness and cycle count.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "get_morning_report",
        "description": "Return the latest structured Morning Report summarizing overnight cycles.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "get_sonarqube_status",
        "description": "Fetch live SonarQube Cloud quality gate status and top open issues.",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


def _handle_request(req: Dict[str, Any]) -> Dict[str, Any]:
    req_id = req.get("id")
    method = req.get("method", "")
    params = req.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "serverInfo": {"name": "cortex-nightshift-mcp", "version": "1.0.0"},
                "capabilities": {"tools": {}},
            },
        }
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        name = params.get("name")
        if name == "get_nightshift_status":
            payload: Any = {
                "integrations": get_integration_status(),
                "total_cycles": len(load_run_log()),
            }
        elif name == "get_morning_report":
            payload = build_morning_report(load_run_log())
        elif name == "get_sonarqube_status":
            payload = fetch_sonar_status()
        else:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Unknown tool: {name}"},
            }
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"content": [{"type": "text", "text": json.dumps(payload)}]},
        }
    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Unsupported method: {method}"},
    }


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        if "id" not in req:
            continue
        sys.stdout.write(json.dumps(_handle_request(req)) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
