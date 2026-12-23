"""Unit tests for best-tier closed-loop remediation, PR Sonar verification, and Tirion parsing."""
from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

from backend.nightshift.candidate_verification import verify_pr_candidate
from backend.nightshift.issue_memory import IssueMemoryLedger
from backend.nightshift.remediation_loop import remediate_sonar_issue
from backend.nightshift.sonarqube_client import DEFAULT_PROJECT_KEY, fetch_pr_sonar_status, fetch_sonar_status
from backend.nightshift.tirion_worker import is_valid_tirion_evidence, parse_tirion_result

SHA = "a" * 40
OTHER_SHA = "b" * 40
VALID_TIRION = {"executed": True, "status": "ok", "session_id": "sess_abc123def456", "successful_tools": 3}


class _Resp:
    def __init__(self, payload, ok=True, status_code=200):
        self._payload = payload
        self.ok = ok
        self.status_code = status_code

    def raise_for_status(self):
        if not self.ok:
            import requests
            raise requests.HTTPError(f"HTTP {self.status_code}")

    def json(self):
        return self._payload


def test_default_sonar_project_key_points_to_crew_repo():
    assert DEFAULT_PROJECT_KEY == "GaneshNair007_cortex-nightshift-crew"


def test_sonar_unavailable_is_never_clean():
    def bad_get(url, **kwargs):
        return _Resp({}, ok=False, status_code=503)

    res = fetch_sonar_status(project_key="org_repo", request_fn=bad_get)
    assert res["available"] is False
    assert res["open_issues"] is None
    assert res["quality_gate"] == "UNKNOWN"


def test_verify_pr_candidate_exact_sha_and_gate_matrix():
    def make_req(sha=SHA, gate="OK", missing=False):
        def req(url, params=None, **kwargs):
            if url.endswith("/api/project_pull_requests/list"):
                prs = [] if missing else [{
                    "key": "17",
                    "pullRequestId": "pr-id-17",
                    "analysisDate": "2026-12-24T00:00:00Z",
                    "commit": {"sha": sha},
                }]
                return _Resp({"pullRequests": prs})
            if url.endswith("/api/qualitygates/project_status"):
                return _Resp({"projectStatus": {"status": gate, "conditions": [] if gate == "OK" else [{"metricKey": "new_coverage", "status": "ERROR", "actualValue": "50", "errorThreshold": "80"}]}})
            if url.endswith("/api/issues/search"):
                return _Resp({"paging": {"total": 0}, "issues": []})
            raise AssertionError(url)
        return req

    ok_res = verify_pr_candidate("org_repo", 17, SHA, request=make_req(SHA, "OK"))
    assert ok_res["status"] == "verified"
    assert ok_res["analysis_id"] == "pr-id-17"

    mismatch = verify_pr_candidate("org_repo", 17, SHA, request=make_req(OTHER_SHA, "OK"))
    assert mismatch["status"] == "unverified"
    assert mismatch["reason"] == "analysis_revision_mismatch"

    failed = verify_pr_candidate("org_repo", 17, SHA, request=make_req(SHA, "ERROR"))
    assert failed["status"] == "failed"
    assert failed["gate"] == "ERROR"

    pending = verify_pr_candidate("org_repo", 17, SHA, request=make_req(missing=True))
    assert pending["status"] == "pending"

    pr_status = fetch_pr_sonar_status(17, expected_sha=SHA, project_key="org_repo", request_fn=make_req(SHA, "OK"))
    assert pr_status["status"] == "passed"
    assert pr_status["available"] is True


def test_parse_tirion_result_fail_closed():
    valid = json.dumps({
        "session_id": "sess_12ab34cd",
        "exit_code": 0,
        "outcome": {"status": "completed"},
        "tools": {"calls": 3, "successes": 3, "errors": 0},
    })
    parsed = parse_tirion_result(valid, 0)
    assert is_valid_tirion_evidence(parsed) is True
    assert parse_tirion_result("plain text", 0)["status"] == "unverified_session"
    assert parse_tirion_result(valid, 1)["status"] == "failed"


def test_remediation_checkpoint_blocks_uncertain_interrupted_stage(tmp_path: Path):
    cp = tmp_path / "checkpoint.json"
    cp.write_text(json.dumps({"stage": "tirion_in_progress", "branch": "nightshift/fix-x"}), encoding="utf-8")
    res = remediate_sonar_issue(
        {"rule": "docs:fix", "component": "p:README.md", "message": "stale"},
        repo_root=tmp_path,
        checkpoint_path=cp,
        tirion_runner=lambda *a, **kw: VALID_TIRION,
    )
    assert res["status"] == "blocked_uncertain_previous_attempt"
    assert res["stage"] == "tirion_in_progress"


def test_remediation_verifies_exact_pr_sha_and_persists_ledger_metadata(tmp_path: Path):
    ledger = IssueMemoryLedger(tmp_path / "ledger.json")
    cp = tmp_path / "cp.json"

    def fake_cmd(cmd, cwd):
        if cmd[:3] == ["git", "status", "--porcelain"]:
            return 0, " M README.md"
        if cmd[:3] == ["git", "rev-parse", "HEAD"]:
            return 0, SHA + "\n"
        if cmd[:3] == ["gh", "pr", "create"]:
            return 0, "https://github.com/GaneshNair007/cortex-nightshift-crew/pull/99\n"
        return 0, "ok"

    with patch("backend.nightshift.remediation_loop.shutil.which", return_value="gh"):
        res = remediate_sonar_issue(
            {"key": "k99", "project": "p", "rule": "docs:fix", "component": "p:README.md", "message": "stale"},
            repo_root=tmp_path,
            tirion_runner=lambda *a, **kw: dict(VALID_TIRION),
            cmd_runner=fake_cmd,
            ledger=ledger,
            checkpoint_path=cp,
            pr_sonar_verifier=lambda pr, sha: {"status": "verified", "gate": "OK", "analysis_id": "an-99"},
        )
    assert res["status"] == "verified_exact_sonar_revision"
    assert res["candidate_sha"] == SHA
    assert res["sonar_analysis_id"] == "an-99"
    assert res["pr_url"].endswith("/pull/99")
    saved_cp = json.loads(cp.read_text(encoding="utf-8"))
    assert saved_cp["tirion_session_id"] == "sess_abc123def456"
    assert saved_cp["candidate_sha"] == SHA
    assert saved_cp["sonar_analysis_id"] == "an-99"
