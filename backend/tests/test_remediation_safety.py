"""Safety regression fixtures for isolated remediation worktrees."""
from pathlib import Path
from backend.nightshift.remediation_loop import remediate_sonar_issue

def test_tirion_isolated_from_checkout_and_unrelated_edits_block(tmp_path: Path):
    commands = []
    observed_cwd = []
    def fake_cmd(cmd, cwd):
        commands.append((cmd, cwd))
        if cmd[:3] == ["git", "status", "--porcelain"]:
            return 0, " M README.md\n M backend/unrelated.py"
        return 0, ""
    def fake_tirion(prompt, cwd=None):
        observed_cwd.append(cwd)
        return {"executed": True, "status": "ok"}
    result = remediate_sonar_issue(
        {"rule": "python:S100", "component": "proj:README.md", "message": "missing documentation"},
        repo_root=tmp_path, tirion_runner=fake_tirion, cmd_runner=fake_cmd)
    assert result["status"] == "rejected_unapproved_diff"
    assert observed_cwd and observed_cwd[0] != tmp_path
    assert not any(cmd[:2] == ["git", "checkout"] for cmd, _ in commands)
    assert not any(cmd[:2] == ["git", "add"] for cmd, _ in commands)

def test_no_sonar_verification_claim_for_local_tests(tmp_path: Path):
    commands = []
    def fake_cmd(cmd, cwd):
        commands.append(cmd)
        if cmd[:3] == ["git", "status", "--porcelain"]:
            return 0, " M README.md"
        return 0, "passed"
    def fake_tirion(prompt, cwd=None):
        return {"executed": True, "status": "ok"}
    from unittest.mock import patch
    with patch("backend.nightshift.remediation_loop.shutil.which", return_value=None):
        result = remediate_sonar_issue(
            {"rule": "docs:missing", "component": "proj:README.md", "message": "outdated command"},
            repo_root=tmp_path, tirion_runner=fake_tirion, cmd_runner=fake_cmd)
    assert result["status"] == "tests_passed_sonar_pending_no_gh"
    assert result["pr_opened"] is False
    assert not any(cmd[:2] == ["git", "add"] for cmd in commands)


def test_owner_authorized_publication_resumes_without_rerunning_tirion(tmp_path: Path):
    from unittest.mock import patch
    from backend.nightshift.issue_memory import IssueMemoryLedger, IssueStatus
    from backend.nightshift.runner import review_sonar_findings

    ledger = IssueMemoryLedger(tmp_path / "ledger.json")
    tirion_calls = []
    sha = "a" * 40
    issue = {"rule": "docs:missing", "component": "proj:README.md", "message": "outdated command"}

    def fake_cmd(cmd, cwd):
        if cmd[:3] == ["git", "status", "--porcelain"]:
            return 0, " M README.md"
        if cmd[:3] == ["git", "rev-parse", "HEAD"]:
            return 0, sha
        return 0, "ok"

    def fake_tirion(prompt, cwd=None):
        tirion_calls.append(prompt)
        return {"executed": True, "status": "ok"}

    with patch("backend.nightshift.remediation_loop.shutil.which", return_value="/usr/bin/gh"):
        first = remediate_sonar_issue(
            issue, repo_root=tmp_path, tirion_runner=fake_tirion, cmd_runner=fake_cmd, ledger=ledger
        )
        assert first["status"] == "tests_passed_publication_requires_owner_authorization"
        assert len(tirion_calls) == 1
        rec = ledger.register(issue)
        assert rec.status == IssueStatus.TESTS_PASSED.value and rec.workspace

        # Resume with owner authorization: must not re-invoke Tirion
        second = remediate_sonar_issue(
            issue, repo_root=tmp_path, tirion_runner=fake_tirion, cmd_runner=fake_cmd,
            ledger=ledger, authorize_publication=True,
        )
        assert second["status"] == "draft_pr_opened_sonar_pending"
        assert second["pr_opened"] is True
        assert len(tirion_calls) == 1

    # Confirm review_sonar_findings forwards authorize_publication
    seen = {}
    repo_dir = tmp_path / "repo"
    (repo_dir / ".git").mkdir(parents=True)
    review_sonar_findings(
        {"quality_gate": "OK", "open_issues": 1, "project_key": "proj", "top_issues": [issue]},
        repo_dir, tmp_path / "bridge.json", execute=True, authorize_publication=True,
        remediator=lambda *a, **kw: seen.update(kw) or {"status": "ok", "pr_opened": False},
    )
    assert seen.get("authorize_publication") is True
