"""Acceptance and integration tests for backend.nightshift.api_server."""

from __future__ import annotations

import json
import re
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Tuple
from unittest.mock import patch

import pytest

from backend.nightshift.issue_memory import classify_issue_risk, issue_fingerprint


def _http_json(
    base_url: str,
    path: str,
    method: str = "GET",
    body: Dict[str, Any] | None = None,
) -> Tuple[int, Dict[str, str], Dict[str, Any]]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw) if raw else {}
            return resp.status, dict(resp.headers), parsed
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8")
        parsed = json.loads(raw) if raw else {}
        return exc.code, dict(exc.headers), parsed


@pytest.fixture()
def live_api_server(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    from backend.nightshift import api_server

    monkeypatch.delenv("SONAR_PROJECT_KEY", raising=False)
    monkeypatch.delenv("SONAR_HOST_URL", raising=False)

    # Isolate ledger file per test if module exposes a default ledger path
    if hasattr(api_server, "DEFAULT_LEDGER_PATH"):
        monkeypatch.setattr(api_server, "DEFAULT_LEDGER_PATH", tmp_path / "issue_ledger.json")

    server = api_server.create_server("127.0.0.1", 0)
    host, port = server.server_address[:2]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://{host}:{port}", server, thread
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()


def test_readyz_and_health(live_api_server):
    base_url, _, _ = live_api_server

    status, headers, ready = _http_json(base_url, "/readyz")
    assert status == 200
    assert ready["status"] == "ready"
    assert ready["service"] == "cortex-nightshift-crew"
    assert headers.get("Access-Control-Allow-Origin") == "*"

    status, _, health = _http_json(base_url, "/api/health")
    assert status == 200
    assert health["status"] in ("ok", "degraded")
    assert health["system"] == "CORTEX Cloud Autopilot"
    assert "components" in health
    assert "ledger" in health["components"]


def test_options_cors_and_404_json(live_api_server):
    base_url, _, _ = live_api_server

    req = urllib.request.Request(f"{base_url}/api/health", method="OPTIONS")
    with urllib.request.urlopen(req, timeout=10) as resp:
        assert resp.status == 204
        assert resp.headers.get("Access-Control-Allow-Origin") == "*"
        assert "GET" in (resp.headers.get("Access-Control-Allow-Methods") or "")

    status, _, missing = _http_json(base_url, "/api/nonexistent-route-xyz")
    assert status == 404
    assert isinstance(missing, dict)


def test_nightshift_status_defaults_to_crew_project_and_fails_closed(live_api_server):
    base_url, _, _ = live_api_server

    class FakeResp:
        def __init__(self, ok: bool, status_code: int, payload: Dict[str, Any]):
            self.ok = ok
            self.status_code = status_code
            self._payload = payload

        def json(self) -> Dict[str, Any]:
            return self._payload

    captured_keys: list[str] = []

    def fake_get(url: str, params=None, headers=None, timeout=10):
        if params and "projectKey" in params:
            captured_keys.append(params["projectKey"])
            return FakeResp(True, 200, {"projectStatus": {"status": "OK"}})
        return FakeResp(True, 200, {"total": 0, "issues": []})

    with patch("backend.nightshift.sonarqube_client.requests.get", side_effect=fake_get):
        status, _, payload = _http_json(base_url, "/api/nightshift/status")

    assert status == 200
    assert captured_keys == [
        "GaneshNair007_cortex-nightshift-crew",
        "GaneshNair007_CORTEX-CLOUD-AUTOPILOT",
    ]
    sonar = payload["integrations"]["sonarqube"]
    assert sonar["project_key"] == "GaneshNair007_cortex-nightshift-crew"
    assert sonar["quality_gate"] == "OK"
    assert sonar["open_issues"] == 0

    with patch("backend.nightshift.sonarqube_client.requests.get", side_effect=RuntimeError("sonar unreachable")):
        status, _, fail_payload = _http_json(base_url, "/api/nightshift/status")

    assert status == 200
    fail_sonar = fail_payload["integrations"]["sonarqube"]
    assert fail_sonar["quality_gate"] == "UNKNOWN"
    assert fail_sonar["open_issues"] is None
    assert fail_sonar["error"]


def test_nightshift_report_and_issues(live_api_server):
    base_url, _, _ = live_api_server

    status, _, report = _http_json(base_url, "/api/nightshift/report")
    assert status == 200
    assert isinstance(report["total_cycles"], int)
    assert report["shift_desk_url"] == "shift-desk.html"
    assert report["report_html_url"] == "runs/night-1/report.html"

    status, _, issues_payload = _http_json(base_url, "/api/nightshift/issues")
    assert status == 200
    assert isinstance(issues_payload["issues"], list)


@pytest.mark.parametrize(
    "issue_input",
    [
        {"rule": "python:S100", "component": "proj:backend/cortex/policies.py", "message": "Modify policy rule", "line": 12},
        {"rule": "yaml:S200", "component": "proj:.github/workflows/ci.yml", "message": "Update workflow", "line": 8},
        {"rule": "docs:lint", "component": "proj:README.md", "message": "Fix readme typo", "line": 5},
        {"rule": "typescript:S8786", "component": "proj:src/adapters/sonar.ts", "message": "Simplify expression", "line": 24},
    ],
)
def test_nightshift_triage_matches_fingerprint_and_risk_classifier(live_api_server, issue_input: Dict[str, Any]):
    base_url, _, _ = live_api_server

    expected_fp = issue_fingerprint(issue_input)
    expected_risk = classify_issue_risk(issue_input)

    status, _, triaged = _http_json(base_url, "/api/nightshift/triage", method="POST", body=issue_input)
    assert status == 200

    record = triaged.get("issue") if isinstance(triaged.get("issue"), dict) else triaged
    assert re.fullmatch(r"NSI-[0-9a-f]{12}", record["id"])
    assert record["id"] == expected_fp
    assert record["risk"] == expected_risk["risk"]
    assert record["policy_action"] == expected_risk["policy_action"]

    status, _, listed = _http_json(base_url, "/api/nightshift/issues")
    assert status == 200
    assert any(item["id"] == expected_fp for item in listed["issues"])


def test_send_json_sets_nosniff_and_escapes_html_chars(live_api_server):
    base_url, _, _ = live_api_server

    req = urllib.request.Request(
        f"{base_url}/api/cortex/kill-switch",
        data=json.dumps({"engaged": False, "reason": "<script>alert(1)</script>"}).encode("utf-8"),
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        raw = resp.read().decode("utf-8")
        assert resp.headers.get("X-Content-Type-Options") == "nosniff"
        assert "<script>" not in raw
        parsed = json.loads(raw)
        assert parsed["reason"] == "<script>alert(1)</script>"


def test_approval_cannot_be_double_resolved(live_api_server):
    base_url, _, _ = live_api_server

    _http_json(base_url, "/api/cortex/autonomy", method="POST", body={"level": 1})
    status, _, action = _http_json(
        base_url,
        "/api/tools/action",
        method="POST",
        body={
            "action_type": "scale_service",
            "params": {"service": "order-service", "replicas": 4},
            "actor": "qa-test",
        },
    )
    assert status == 200
    approval_id = action.get("approval_id")
    if not approval_id:
        _, _, pending = _http_json(base_url, "/api/cortex/approvals")
        approval_id = pending["pending_approvals"][0]["approval_id"]

    status, _, first = _http_json(
        base_url,
        "/api/cortex/approvals/resolve",
        method="POST",
        body={"approval_id": approval_id, "approved": False, "approver": "qa-operator"},
    )
    assert status == 200
    assert first["status"] == "rejected"

    status, _, second = _http_json(
        base_url,
        "/api/cortex/approvals/resolve",
        method="POST",
        body={"approval_id": approval_id, "approved": True, "approver": "qa-operator"},
    )
    assert status == 409
    assert second["status"] == "already_resolved"
    assert second["current_status"] == "rejected"
