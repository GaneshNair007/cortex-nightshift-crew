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


TEST_AUTH_VALUE = "-".join(["fixture", "operator", "check"])


def _http_json(
    base_url: str,
    path: str,
    method: str = "GET",
    body: Dict[str, Any] | None = None,
    headers: Dict[str, str] | None = None,
    skip_auth: bool = False,
) -> Tuple[int, Dict[str, str], Dict[str, Any]]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req_headers = {"Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    if method != "GET" and not skip_auth and "Authorization" not in req_headers:
        req_headers["Authorization"] = f"Bearer {TEST_AUTH_VALUE}"
    if data is not None:
        req_headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=req_headers, method=method)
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
    monkeypatch.setenv("CORTEX_OPERATOR_TOKEN", TEST_AUTH_VALUE)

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
    assert headers.get("Access-Control-Allow-Origin") is None
    assert headers.get("Vary") == "Origin"

    status, _, health = _http_json(base_url, "/api/health")
    assert status == 200
    assert health["status"] in ("ok", "degraded")
    assert health["system"] == "CORTEX Cloud Autopilot"
    assert "components" in health
    assert "ledger" in health["components"]


def test_options_cors_and_404_json(live_api_server):
    base_url, _, _ = live_api_server

    req = urllib.request.Request(
        f"{base_url}/api/health",
        method="OPTIONS",
        headers={"Origin": "https://cortex.nairganesh134.workers.dev"},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        assert resp.status == 204
        assert resp.headers.get("Access-Control-Allow-Origin") == "https://cortex.nairganesh134.workers.dev"
        assert resp.headers.get("Vary") == "Origin"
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
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Authorization": f"Bearer {TEST_AUTH_VALUE}",
        },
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


def _http_raw(
    base_url: str,
    path: str,
    method: str = "POST",
    data: bytes | None = None,
    headers: Dict[str, str] | None = None,
) -> Tuple[int, Dict[str, str], Dict[str, Any], str]:
    req_headers = {"Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, dict(resp.headers), (json.loads(raw) if raw else {}), raw
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8")
        return exc.code, dict(exc.headers), (json.loads(raw) if raw else {}), raw


def test_send_json_lossless_html_escape_round_trip_and_csp(live_api_server):
    base_url, _, _ = live_api_server
    payload_reason = "<script>alert('x')</script> & &lt; &gt; &amp; &quot; &#x27; \" \\ \u2028 end"
    status, headers, parsed, raw = _http_raw(
        base_url,
        "/api/cortex/kill-switch",
        data=json.dumps({"engaged": False, "reason": payload_reason}).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {TEST_AUTH_VALUE}"},
    )
    assert status == 200
    assert headers.get("X-Content-Type-Options") == "nosniff"
    assert headers.get("Content-Security-Policy") == "default-src 'none'; frame-ancestors 'none'"
    assert "<" not in raw and ">" not in raw and "&" not in raw and "'" not in raw
    assert parsed["reason"] == payload_reason

    nested_payload = {
        "<key&\"'>": "&amp;lt;&amp;gt;&amp;quot;&amp;#x27;&amp;amp;",
        "adjacent": "&&lt;&gt;&amp;&quot;&#x27;<>&\"'&;",
        "backslashes": ["\\<", "\\>", "\\&", "\\'", '\\"', "\\\\<", "\\u003c", "\\\\u003c"],
        "separators": "\u2028\u2029\t\r\n",
        "unicode": "😀 中文 café naïve",
    }
    status, headers, emitted, raw = _http_raw(
        base_url,
        "/api/events/emit",
        data=json.dumps({"type": "escape_probe", "payload": nested_payload}).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {TEST_AUTH_VALUE}"},
    )
    assert status == 200
    assert headers.get("Content-Security-Policy") == "default-src 'none'; frame-ancestors 'none'"
    assert "<" not in raw and ">" not in raw and "&" not in raw and "'" not in raw
    assert emitted["event"]["payload"] == nested_payload


def test_numeric_input_validation_returns_400_without_disconnect(live_api_server):
    base_url, _, _ = live_api_server

    for bad_body in (
        {"mode": "balanced", "current_replicas": "abc", "forecast_rps": 1000},
        {"mode": "balanced", "current_replicas": True, "forecast_rps": 1000},
        {"mode": "balanced", "current_replicas": 0, "forecast_rps": 1000},
        {"mode": "balanced", "current_replicas": 2.5, "forecast_rps": 1000},
        {"mode": "balanced", "current_replicas": 3, "forecast_rps": -100},
    ):
        status, _, body = _http_json(base_url, "/api/optimizer", method="POST", body=bad_body)
        assert status == 400 and "error" in body

    status, _, zero_rps = _http_json(
        base_url,
        "/api/optimizer",
        method="POST",
        body={"mode": "balanced", "current_replicas": 3, "forecast_rps": 0},
    )
    assert status == 200 and zero_rps["forecast_rps"] == 0 and zero_rps["candidates"][0]["expected_p95_ms"] == 26

    for bad_top_k in ("abc", True, 1.5, []):
        status, _, body = _http_json(
            base_url,
            "/api/v1/evidence/retrieve",
            method="POST",
            body={"query": "latency", "options": {"top_k": bad_top_k}},
        )
        assert status == 400 and "top_k" in body["error"]

    for route in ("/api/tools/action", "/api/twin/simulate", "/api/topology/blast-radius"):
        for bad_replicas in ("bad", True, 2.5):
            status, _, body = _http_json(
                base_url,
                route,
                method="POST",
                body={"action_type": "scale_service", "params": {"target": "order-service", "replicas": bad_replicas}},
            )
            assert status == 400 and "replicas" in body["error"]

    status, _, default_rep = _http_json(
        base_url,
        "/api/tools/action",
        method="POST",
        body={"action_type": "scale_service", "params": {"target": "order-service", "replicas": None}},
    )
    assert status == 200 and default_rep["status"] == "executed"

    status, _, triaged = _http_json(
        base_url,
        "/api/nightshift/triage",
        method="POST",
        body={"rule": "python:S999", "component": "proj:src/sample.py", "line": True},
    )
    assert status == 200 and triaged["issue"]["line"] is None


def test_operator_auth_and_request_body_validation(live_api_server, monkeypatch: pytest.MonkeyPatch):
    base_url, _, _ = live_api_server
    monkeypatch.setenv("CORTEX_OPERATOR_TOKEN", "secret-test-token")

    status, _, body, _ = _http_raw(base_url, "/api/events/clear", data=b"{}")
    assert status == 401
    assert "required" in body["error"].lower()

    status, _, body, _ = _http_raw(
        base_url,
        "/api/events/clear",
        data=b"{}",
        headers={"Authorization": "Bearer wrong-token"},
    )
    assert status == 401
    assert "invalid" in body["error"].lower()

    auth_headers = {"Authorization": "Bearer secret-test-token", "Content-Type": "application/json"}
    status, _, _, _ = _http_raw(
        base_url,
        "/api/events/clear",
        data=b"",
        headers={**auth_headers, "Content-Length": "abc"},
    )
    assert status == 400

    status, _, body, _ = _http_raw(
        base_url,
        "/api/events/clear",
        data=b"",
        headers={**auth_headers, "Content-Length": str(1_048_577)},
    )
    assert status == 413
    assert "1 MB" in body["error"]

    status, _, _, _ = _http_raw(base_url, "/api/events/clear", data=b"{not-json", headers=auth_headers)
    assert status == 400

    status, _, _, _ = _http_raw(base_url, "/api/events/clear", data=b"[]", headers=auth_headers)
    assert status == 400

    status, _, body, _ = _http_raw(base_url, "/api/events/clear", data=b"   ", headers=auth_headers)
    assert status == 200
    assert body["status"] == "success"

    status, _, body, _ = _http_raw(base_url, "/api/events/clear", data=b"", headers=auth_headers)
    assert status == 200
    assert body["cleared"] == 0


def test_get_control_plane_endpoints(live_api_server):
    base_url, server, _ = live_api_server

    status, _, llm = _http_json(base_url, "/api/v1/llm/status")
    assert status == 200 and llm["deterministic_safety"] == "ONLINE"

    status, _, topo = _http_json(base_url, "/api/topology")
    assert status == 200 and len(topo["nodes"]) > 0 and len(topo["edges"]) > 0

    status, _, slo = _http_json(base_url, "/api/slo/summary")
    assert status == 200 and isinstance(slo["overall_within_target"], bool)

    status, _, inc_all = _http_json(base_url, "/api/incidents")
    status2, _, inc_closed = _http_json(base_url, "/api/incidents?status=CLOSED")
    assert status == 200 and len(inc_all["incidents"]) >= 2
    assert status2 == 200 and inc_closed["incidents"] == []

    status, _, ops = _http_json(base_url, "/api/operations")
    assert status == 200 and len(ops["operations"]) >= 1

    status, _, events = _http_json(base_url, "/api/events/list")
    assert status == 200 and events["count"] == len(events["events"])

    status, _, policies = _http_json(base_url, "/api/cortex/policies")
    assert status == 200 and any(p["code"] == "POL-001" for p in policies["policies"])

    status, _, ledger = _http_json(base_url, "/api/audit/ledger")
    assert status == 200 and ledger["integrity"]["valid"] is True

    status, _, audit_logs = _http_json(base_url, "/api/logs/audit")
    assert status == 200 and audit_logs["count"] == ledger["count"]

    status, _, forecast_ok = _http_json(base_url, "/api/forecast?horizon=15")
    status_bad, _, forecast_bad = _http_json(base_url, "/api/forecast?horizon=notanint")
    assert status == 200 and forecast_ok["prediction"]["model_metadata"]["horizon_minutes"] == 15
    assert status_bad == 200 and forecast_bad["prediction"]["model_metadata"]["horizon_minutes"] == 30

    status, _, exps = _http_json(base_url, "/api/chaos/experiments")
    assert status == 200 and exps["experiments"] == []

    status, _, bench = _http_json(base_url, "/api/evaluation/benchmark")
    assert status == 200 and bench["status"] == "completed"

    # Trigger expiry sweep in GET /api/cortex/approvals
    server.cortex_state.approvals.append({
        "approval_id": "APR-EXPIRED-GET",
        "action_type": "scale_service",
        "params": {"target": "order-service"},
        "risk_score": 50,
        "created_at": 1,
        "ttl_seconds": 10,
        "status": "pending",
    })
    status, _, approvals = _http_json(base_url, "/api/cortex/approvals")
    assert status == 200 and approvals["pending_approvals"] == []
    assert server.cortex_state.approvals[-1]["status"] == "expired"


def test_events_autonomy_kill_switch_and_404_post(live_api_server):
    base_url, _, _ = live_api_server

    status, _, _ = _http_json(base_url, "/api/events/emit", method="POST", body={"type": "operator_note", "payload": {"message": "  "}})
    assert status == 400

    status, _, emitted = _http_json(base_url, "/api/events/emit", method="POST", body={"type": "operator_note", "payload": {"message": "Shift started"}})
    assert status == 200 and emitted["event"]["type"] == "operator_note"

    status, _, _ = _http_json(base_url, "/api/cortex/autonomy", method="POST", body={"level": True})
    assert status == 400
    status, _, _ = _http_json(base_url, "/api/cortex/autonomy", method="POST", body={"level": 4})
    assert status == 400
    status, _, auto = _http_json(base_url, "/api/cortex/autonomy", method="POST", body={"level": 3})
    assert status == 200 and auto["autonomy_level"] == 3

    status, _, _ = _http_json(base_url, "/api/cortex/kill-switch", method="POST", body={"engaged": "yes"})
    assert status == 400

    status, _, missing = _http_json(base_url, "/api/unknown-post-route", method="POST", body={})
    assert status == 404 and missing["error"] == "Not found"


def test_approvals_resolve_paths_and_policy_blocks(live_api_server):
    base_url, server, _ = live_api_server

    status, _, _ = _http_json(base_url, "/api/cortex/approvals/resolve", method="POST", body={"approval_id": ""})
    assert status == 400

    status, _, missing = _http_json(
        base_url,
        "/api/cortex/approvals/resolve",
        method="POST",
        body={"approval_id": "APR-NOPE", "approved": True, "approver": "qa"},
    )
    assert status == 404 and missing["status"] == "not_found"

    # Expired approval on resolve
    server.cortex_state.approvals.append({
        "approval_id": "APR-OLD",
        "action_type": "scale_service",
        "params": {"target": "payment-api"},
        "risk_score": 40,
        "created_at": 1,
        "ttl_seconds": 10,
        "status": "pending",
    })
    status, _, exp_res = _http_json(
        base_url,
        "/api/cortex/approvals/resolve",
        method="POST",
        body={"approval_id": "APR-OLD", "approved": True, "approver": "qa"},
    )
    assert status == 409 and exp_res["status"] == "expired"

    # High blast-radius approval blocked by kill switch, then approved after release
    status, _, _ = _http_json(base_url, "/api/tools/action", method="POST", body={})
    assert status == 400

    status, _, pol1 = _http_json(
        base_url,
        "/api/tools/action",
        method="POST",
        body={"action_type": "restart_database", "params": {"target": "user-profile-db"}},
    )
    assert status == 200 and pol1["decision"] == "BLOCKED_POL_001"

    status, _, pol3 = _http_json(
        base_url,
        "/api/tools/action",
        method="POST",
        body={"action_type": "scale_service", "params": {"target": "order-service", "replicas": 1}},
    )
    assert status == 200 and pol3["decision"] == "BLOCKED_POL_003"

    status, _, pol2 = _http_json(
        base_url,
        "/api/tools/action",
        method="POST",
        body={"action_type": "restart_service", "params": {"target": "api-gateway"}},
    )
    assert status == 200 and pol2["decision"] == "APPROVAL_REQUIRED_POL_002"
    approval_id = pol2["approval_id"]

    _http_json(base_url, "/api/cortex/kill-switch", method="POST", body={"engaged": True, "reason": "drill"})
    status, _, blocked_ks = _http_json(
        base_url,
        "/api/tools/action",
        method="POST",
        body={"action_type": "scale_service", "params": {"target": "order-service", "replicas": 4}},
    )
    assert status == 200 and blocked_ks["status"] == "blocked_kill_switch"

    status, _, resolve_ks = _http_json(
        base_url,
        "/api/cortex/approvals/resolve",
        method="POST",
        body={"approval_id": approval_id, "approved": True, "approver": "qa"},
    )
    assert status == 409 and resolve_ks["status"] == "blocked_kill_switch"

    _http_json(base_url, "/api/cortex/kill-switch", method="POST", body={"engaged": False, "reason": "clear"})
    status, _, approved = _http_json(
        base_url,
        "/api/cortex/approvals/resolve",
        method="POST",
        body={"approval_id": approval_id, "approved": True, "approver": "qa"},
    )
    assert status == 200 and approved["status"] == "approved"
    assert approved["execution_result"]["status"] == "executed"

    # Direct allowed executions for scale_service and restart_service
    status, _, scaled = _http_json(
        base_url,
        "/api/tools/action",
        method="POST",
        body={"action_type": "scale_service", "params": {"target": "order-service", "replicas": 5}},
    )
    assert status == 200 and scaled["status"] == "executed"
    status, _, restarted = _http_json(
        base_url,
        "/api/tools/action",
        method="POST",
        body={"action_type": "restart_service", "params": {"target": "notification-service"}},
    )
    assert status == 200 and restarted["status"] == "executed"


def test_simulation_optimizer_evidence_chaos_pipeline_and_triage(live_api_server):
    base_url, _, _ = live_api_server

    status, _, opt = _http_json(
        base_url,
        "/api/optimizer",
        method="POST",
        body={"mode": "reliability", "current_replicas": 3, "forecast_rps": 2200},
    )
    assert status == 200 and opt["mode"] == "reliability" and len(opt["candidates"]) == 7

    status, _, sim = _http_json(
        base_url,
        "/api/twin/simulate",
        method="POST",
        body={"action_type": "restart_database", "params": {"target": "user-profile-db"}},
    )
    assert status == 200 and sim["reversibility"] == "disruptive_outage"

    status, _, blast = _http_json(
        base_url,
        "/api/topology/blast-radius",
        method="POST",
        body={"action_type": "scale_service", "params": {"target": "order-service", "replicas": 1}},
    )
    assert status == 200 and blast["risk_level"] in ("HIGH", "CRITICAL")

    status, _, evidence = _http_json(
        base_url,
        "/api/v1/evidence/retrieve",
        method="POST",
        body={
            "query": "payment latency",
            "context": {
                "service": "payment-api",
                "environment": "production",
                "unexpected": "<script>alert(1)</script>",
            },
            "options": {"top_k": 2},
        },
    )
    assert status == 200 and len(evidence["results"]) == 2
    assert evidence["filters_applied"] == {"service": "payment-api", "environment": "production"}

    status, _, bench = _http_json(base_url, "/api/evaluation/benchmark", method="POST", body={})
    assert status == 200 and bench["status"] == "completed"

    # Chaos validation, injection, kill-switch block, and clear
    status, _, _ = _http_json(base_url, "/api/chaos/inject", method="POST", body={"fault_type": "latency"})
    assert status == 400
    status, _, _ = _http_json(base_url, "/api/chaos/inject", method="POST", body={"fault_type": "latency", "target_service": "no-such-svc"})
    assert status == 400
    status, _, inj = _http_json(base_url, "/api/chaos/inject", method="POST", body={"fault_type": "pod_crash", "target_service": "order-service"})
    assert status == 200 and inj["status"] == "injected"
    status, _, clr = _http_json(base_url, "/api/chaos/clear", method="POST", body={"target_service": "order-service"})
    assert status == 200 and clr["status"] == "cleared"

    _http_json(base_url, "/api/cortex/kill-switch", method="POST", body={"engaged": True, "reason": "freeze"})
    status, _, ks_chaos = _http_json(base_url, "/api/chaos/inject", method="POST", body={"fault_type": "latency", "target_service": "order-service"})
    assert status == 409 and ks_chaos["status"] == "blocked_kill_switch"
    _http_json(base_url, "/api/cortex/kill-switch", method="POST", body={"engaged": False, "reason": "resume"})

    # Pipeline safe & dangerous
    status, _, pipe_ok = _http_json(base_url, "/api/pipeline/run", method="POST", body={"service": "order-service", "simulate_dangerous": False})
    assert status == 200 and pipe_ok["status"] == "completed"
    status, _, pipe_blk = _http_json(base_url, "/api/pipeline/run", method="POST", body={"service": "payment-api", "simulate_dangerous": True})
    assert status == 200 and pipe_blk["status"] == "blocked"

    # Triage error, CRITICAL (blocked), HIGH (deferred), duplicate (existing), and report with populated ledger
    status, _, _ = _http_json(base_url, "/api/nightshift/triage", method="POST", body={"rule": ""})
    assert status == 400
    status, _, crit = _http_json(
        base_url,
        "/api/nightshift/triage",
        method="POST",
        body={"rule": "python:S100", "component": "proj:backend/cortex/policies.py", "message": "Policy check", "line": 10},
    )
    assert status == 200 and crit["issue"]["risk"] == "CRITICAL" and crit["issue"]["status"] == "blocked"
    status, _, dup = _http_json(
        base_url,
        "/api/nightshift/triage",
        method="POST",
        body={"rule": "python:S100", "component": "proj:backend/cortex/policies.py", "message": "Policy check", "line": 10},
    )
    assert status == 200 and dup["status"] == "existing"
    status, _, high = _http_json(
        base_url,
        "/api/nightshift/triage",
        method="POST",
        body={"rule": "yaml:S200", "component": "proj:.github/workflows/ci.yml", "message": "CI workflow", "line": 12},
    )
    assert status == 200 and high["issue"]["risk"] == "HIGH" and high["issue"]["status"] == "deferred"

    status, _, report = _http_json(base_url, "/api/nightshift/report")
    assert status == 200 and len(report["findings"]) >= 2


def test_state_ledger_integrity_and_bounded_buffer(tmp_path: Path):
    from backend.nightshift import api_server

    items = [1, 2]
    api_server._append_bounded(items, 3, 2)
    assert items == [2, 3]

    state = api_server.CortexServerState(ledger_path=tmp_path / "issue_ledger.json")
    state.ledger.clear()
    assert state.verify_ledger()["total_events"] == 0

    state.append_ledger("evt_a", "tester", "c1", {"k": 1})
    state.append_ledger("evt_b", "tester", "c2", {"k": 2})
    assert state.verify_ledger()["valid"] is True

    state.ledger[1]["previous_hash"] = "deadbeef"
    res = state.verify_ledger()
    assert res["valid"] is False and "chain break" in res["reason"]

    state.ledger[1]["previous_hash"] = state.ledger[0]["hash"]
    state.ledger[1]["payload"]["k"] = 999
    res2 = state.verify_ledger()
    assert res2["valid"] is False and "digest mismatch" in res2["reason"]


def test_main_starts_and_closes_server_on_interrupt(monkeypatch: pytest.MonkeyPatch):
    from backend.nightshift import api_server

    closed = {"called": False}

    class FakeServer:
        def serve_forever(self) -> None:
            raise KeyboardInterrupt

        def server_close(self) -> None:
            closed["called"] = True

    monkeypatch.setattr("sys.argv", ["api_server.py", "--host", "127.0.0.1", "--port", "9999"])
    monkeypatch.setattr(api_server, "create_server", lambda host, port: FakeServer())
    api_server.main()
    assert closed["called"] is True


def test_fail_closed_auth_and_restricted_cors_and_negative_content_length(
    live_api_server, monkeypatch: pytest.MonkeyPatch
):
    base_url, _, _ = live_api_server

    # 1. Fail closed with 503 when CORTEX_OPERATOR_TOKEN is unset or empty
    monkeypatch.delenv("CORTEX_OPERATOR_TOKEN", raising=False)
    status, _, body = _http_json(
        base_url,
        "/api/cortex/kill-switch",
        method="POST",
        body={"engaged": True, "reason": "unconfigured"},
        skip_auth=True,
    )
    assert status == 503
    assert "not configured" in body["error"].lower()

    monkeypatch.setenv("CORTEX_OPERATOR_TOKEN", "   ")
    status, _, body = _http_json(
        base_url,
        "/api/tools/action",
        method="POST",
        body={"action_type": "scale_service", "params": {"target": "payment-api", "replicas": 3}},
        skip_auth=True,
    )
    assert status == 503

    # Public GET endpoints remain accessible even when token is unconfigured
    for public_path in (
        "/readyz",
        "/api/health",
        "/api/v1/llm/status",
        "/api/topology",
        "/api/incidents",
        "/api/events/list",
        "/api/audit/ledger",
        "/api/logs/audit",
        "/api/operations",
        "/api/cortex/policies",
        "/api/cortex/approvals",
        "/api/slo/summary",
        "/api/chaos/experiments",
        "/api/evaluation/benchmark",
        "/api/nightshift/report",
        "/api/nightshift/issues",
    ):
        g_status, _, _ = _http_json(base_url, public_path)
        assert g_status == 200

    # 2. Empty Bearer token -> 401
    monkeypatch.setenv("CORTEX_OPERATOR_TOKEN", TEST_AUTH_VALUE)
    status, _, body, _ = _http_raw(
        base_url,
        "/api/events/clear",
        data=b"{}",
        headers={"Authorization": "Bearer   ", "Content-Type": "application/json"},
    )
    assert status == 401

    # 3. Negative Content-Length -> 400
    status, _, body, _ = _http_raw(
        base_url,
        "/api/events/clear",
        data=b"{}",
        headers={
            "Authorization": f"Bearer {TEST_AUTH_VALUE}",
            "Content-Type": "application/json",
            "Content-Length": "-10",
        },
    )
    assert status == 400
    assert "content-length" in body["error"].lower()

    # 4. Restricted CORS allowlist
    status, headers, _ = _http_json(
        base_url,
        "/api/health",
        headers={"Origin": "https://evil.example.com"},
    )
    assert status == 200
    assert headers.get("Access-Control-Allow-Origin") is None
    assert headers.get("Vary") == "Origin"

    status, headers, _, _ = _http_raw(
        base_url,
        "/api/health",
        method="OPTIONS",
        headers={"Origin": "https://evil.example.com"},
    )
    assert status == 403
    assert headers.get("Access-Control-Allow-Origin") is None

    status, headers, _, _ = _http_raw(
        base_url,
        "/api/health",
        method="OPTIONS",
        headers={"Origin": "http://localhost:5173"},
    )
    assert status == 403

    monkeypatch.setenv("CORTEX_ALLOW_LOCAL_DEV", "true")
    status, headers, _, _ = _http_raw(
        base_url,
        "/api/health",
        method="OPTIONS",
        headers={"Origin": "http://localhost:5173"},
    )
    assert status == 204
    assert headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"

    monkeypatch.delenv("CORTEX_ALLOW_LOCAL_DEV", raising=False)
    monkeypatch.setenv("CORTEX_ALLOWED_ORIGINS", "https://ops.example.org")
    status, headers, _ = _http_json(
        base_url,
        "/api/health",
        headers={"Origin": "https://ops.example.org"},
    )
    assert status == 200
    assert headers.get("Access-Control-Allow-Origin") == "https://ops.example.org"

