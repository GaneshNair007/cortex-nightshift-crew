"""Sonar API evidence fixtures. No network calls."""
from backend.nightshift.candidate_verification import verify_candidate

SHA = "a" * 40


class Response:
    def __init__(self, result):
        self.result = result
    def raise_for_status(self):
        return None
    def json(self):
        return self.result


def request_of(*, analysed=SHA, gate="OK", task="SUCCESS"):
    def request(url, **kwargs):
        if url.endswith("/api/ce/task"):
            return Response({"task": {"status": task, "componentKey": "org_repo", "analysisId": "AN-1"}})
        if url.endswith("/api/project_analyses/search"):
            return Response({"analyses": [{"key": "AN-1", "revision": analysed}]})
        if url.endswith("/api/qualitygates/project_status"):
            return Response({"projectStatus": {"status": gate}})
        raise AssertionError(url)
    return request


def test_exact_revision_verified():
    r = verify_candidate("org_repo", SHA, ce_task_id="CE-1", request=request_of())
    assert r["status"] == "verified"
    assert r["analysis_id"] == "AN-1"


def test_stale_main_gate_cannot_verify_candidate():
    r = verify_candidate("org_repo", SHA, ce_task_id="CE-1", request=request_of(analysed="b" * 40))
    assert r["status"] == "unverified" and r["reason"] == "analysis_revision_mismatch"


def test_failed_gate_is_unverified():
    r = verify_candidate("org_repo", SHA, ce_task_id="CE-1", request=request_of(gate="ERROR"))
    assert r["status"] == "unverified" and r["gate"] == "ERROR"


def test_processing_task_is_not_passed():
    r = verify_candidate("org_repo", SHA, ce_task_id="CE-1", request=request_of(task="PENDING"))
    assert r["status"] == "unverified"


def test_invalid_inputs_raise_value_error():
    import pytest

    with pytest.raises(ValueError):
        verify_candidate("", SHA, ce_task_id="CE-1", request=request_of())
    with pytest.raises(ValueError):
        verify_candidate("org_repo", "abc123", ce_task_id="CE-1", request=request_of())
    with pytest.raises(ValueError):
        verify_candidate("org_repo", SHA, ce_task_id="", request=request_of())


def test_wrong_project_component_key_is_unverified():
    def req(url, **kwargs):
        return Response({"task": {"status": "SUCCESS", "componentKey": "other_repo", "analysisId": "AN-1"}})

    r = verify_candidate("org_repo", SHA, ce_task_id="CE-1", request=req)
    assert r["status"] == "unverified" and r["reason"] == "wrong_sonar_project"


def test_missing_analysis_and_branch_param():
    seen = {}

    def req(url, params=None, **kwargs):
        if url.endswith("/api/ce/task"):
            return Response({"task": {"status": "SUCCESS", "componentKey": "org_repo", "analysisId": "AN-99"}})
        if url.endswith("/api/project_analyses/search"):
            seen.update(params or {})
            return Response({"analyses": []})
        raise AssertionError(url)

    r = verify_candidate("org_repo", SHA, ce_task_id="CE-1", branch="feat/x", request=req)
    assert r["status"] == "unverified" and r["reason"] == "matching_analysis_not_found"
    assert seen.get("branch") == "feat/x"


def test_api_errors_and_malformed_payloads_fail_closed():
    import requests

    def req_bad_shape(url, **kwargs):
        return Response(["not", "a", "dict"])

    r1 = verify_candidate("org_repo", SHA, ce_task_id="CE-1", request=req_bad_shape)
    assert r1["status"] == "unverified" and r1["reason"].startswith("verification_unavailable:")

    def req_bad_list(url, **kwargs):
        if url.endswith("/api/ce/task"):
            return Response({"task": {"status": "SUCCESS", "componentKey": "org_repo", "analysisId": "AN-1"}})
        return Response({"analyses": "not-a-list"})

    r2 = verify_candidate("org_repo", SHA, ce_task_id="CE-1", request=req_bad_list)
    assert r2["status"] == "unverified" and r2["reason"].startswith("verification_unavailable:")

    def req_net_err(url, **kwargs):
        raise requests.ConnectionError("boom")

    r3 = verify_candidate("org_repo", SHA, ce_task_id="CE-1", request=req_net_err)
    assert r3["status"] == "unverified" and r3["reason"].startswith("verification_unavailable:")


def test_cli_main_returns_exit_codes(monkeypatch, capsys):
    from backend.nightshift import candidate_verification as cv

    monkeypatch.setattr(cv, "verify_candidate", lambda *a, **kw: {"status": "verified"})
    monkeypatch.setattr("sys.argv", ["cv", "--project", "org_repo", "--revision", SHA, "--ce-task-id", "CE-1"])
    assert cv.main() == 0
    assert "verified" in capsys.readouterr().out

    monkeypatch.setattr(cv, "verify_candidate", lambda *a, **kw: {"status": "unverified"})
    assert cv.main() == 1


def _pr_request(*, pr_key="22", task_pr="22", branch="upgrade", sha=SHA, gate="OK", prs=None, scanner_context=f"  - sonar.scm.revision={SHA}", pr_analysis_id=None):
    def req(url, **kwargs):
        if url.endswith("/api/ce/task"):
            task = {"status": "SUCCESS", "componentKey": "org_repo", "analysisId": "AN-PR-1"}
            if task_pr is not None:
                task["pullRequest"] = task_pr
            if scanner_context is not None:
                task["scannerContext"] = scanner_context
            return Response({"task": task})
        if url.endswith("/api/project_pull_requests/list"):
            entry = {"key": pr_key, "branch": branch, "commit": {"sha": sha}}
            if pr_analysis_id is not None:
                entry["analysisId"] = pr_analysis_id
            payload = prs if prs is not None else [entry]
            return Response({"pullRequests": payload})
        if url.endswith("/api/qualitygates/project_status"):
            return Response({"projectStatus": {"status": gate}})
        raise AssertionError(url)
    return req


def test_pull_request_exact_revision_verified():
    r = verify_candidate("org_repo", SHA, ce_task_id="CE-PR-1", branch="upgrade", pull_request="22", request=_pr_request())
    assert r["status"] == "verified"
    assert r["pull_request"] == "22"
    assert r["analysis_id"] == "AN-PR-1"

    r_by_aid = verify_candidate(
        "org_repo", SHA, ce_task_id="CE-PR-2", branch="upgrade", pull_request="22",
        request=_pr_request(scanner_context=None, pr_analysis_id="AN-PR-1"),
    )
    assert r_by_aid["status"] == "verified"


def test_pull_request_failures_fail_closed():
    r_mismatch = verify_candidate("org_repo", SHA, ce_task_id="CE-1", branch="upgrade", pull_request="22", request=_pr_request(sha="b" * 40))
    assert r_mismatch["status"] == "unverified" and r_mismatch["reason"] == "analysis_revision_mismatch"

    r_sc_mismatch = verify_candidate(
        "org_repo", SHA, ce_task_id="CE-1", branch="upgrade", pull_request="22",
        request=_pr_request(scanner_context=f"sonar.scm.revision={'b' * 40}"),
    )
    assert r_sc_mismatch["status"] == "unverified" and r_sc_mismatch["reason"] == "analysis_revision_mismatch"

    r_aid_mismatch = verify_candidate(
        "org_repo", SHA, ce_task_id="CE-1", branch="upgrade", pull_request="22",
        request=_pr_request(scanner_context=None, pr_analysis_id="AN-OTHER"),
    )
    assert r_aid_mismatch["status"] == "unverified" and r_aid_mismatch["reason"] == "analysis_id_mismatch"

    r_unbound = verify_candidate(
        "org_repo", SHA, ce_task_id="CE-1", branch="upgrade", pull_request="22",
        request=_pr_request(scanner_context=None, pr_analysis_id=None),
    )
    assert r_unbound["status"] == "unverified" and r_unbound["reason"] == "analysis_revision_binding_unavailable"

    r_task_pr = verify_candidate("org_repo", SHA, ce_task_id="CE-1", branch="upgrade", pull_request="22", request=_pr_request(task_pr="99"))
    assert r_task_pr["status"] == "unverified" and r_task_pr["reason"] == "pull_request_mismatch"

    r_branch = verify_candidate("org_repo", SHA, ce_task_id="CE-1", branch="other", pull_request="22", request=_pr_request(branch="upgrade"))
    assert r_branch["status"] == "unverified" and r_branch["reason"] == "pull_request_branch_mismatch"

    r_missing = verify_candidate("org_repo", SHA, ce_task_id="CE-1", branch="upgrade", pull_request="22", request=_pr_request(prs=[]))
    assert r_missing["status"] == "unverified" and r_missing["reason"] == "matching_pull_request_not_found"

    r_bad_list = verify_candidate("org_repo", SHA, ce_task_id="CE-1", branch="upgrade", pull_request="22", request=_pr_request(prs="bad"))
    assert r_bad_list["status"] == "unverified" and r_bad_list["reason"].startswith("verification_unavailable:")

    r_gate = verify_candidate("org_repo", SHA, ce_task_id="CE-1", branch="upgrade", pull_request="22", request=_pr_request(gate="ERROR"))
    assert r_gate["status"] == "unverified" and r_gate["reason"] == "quality_gate_not_passed"
