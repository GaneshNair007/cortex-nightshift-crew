"""Closed-loop Night Shift remediation: SonarQube issue -> Tirion fix -> verify -> draft PR.

Safety invariants:
- Never commits directly to `main`; always works in an isolated `git worktree` on `nightshift/fix-*`.
- Every source edit MUST come from a verifiable native Tirion session (`sess_*`, `tools.successes > 0`).
- Rejects unrelated edits, untracked files, symlinks, and failing tests/secret scans.
- Persists atomic lifecycle checkpoints and fails closed on uncertain interrupted external actions.
- Only marks an issue `verified_exact_sonar_revision` when candidate-specific SonarQube
  verification confirms the exact 40-char candidate commit SHA and `gate == "OK"`.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any, Callable, Dict, Optional

from backend.nightshift.issue_memory import (
    IssueMemoryLedger,
    IssueStatus,
    RiskLevel,
    classify_issue_risk,
)
from backend.nightshift.tirion_worker import is_valid_tirion_evidence, run_tirion_prompt

REPO_ROOT = Path(__file__).resolve().parents[2]
_UNCERTAIN_STAGES = frozenset({"tirion_in_progress", "push_in_progress", "pr_in_progress"})


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _safe_branch_name(rule: str, component: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", rule.lower()).strip("-")[:24] or "issue"
    digest = hashlib.sha256(f"{rule}:{component}".encode("utf-8")).hexdigest()[:8]
    return f"nightshift/fix-{slug}-{digest}"


def _write_checkpoint(path: Optional[Path], state: Dict[str, Any]) -> None:
    if path is None:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    state["updated_at"] = _now_iso()
    tmp = path.with_suffix(path.suffix + f".{os.getpid()}.tmp")
    with tmp.open("w", encoding="utf-8") as handle:
        json.dump(state, handle, indent=2)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, path)


def _load_checkpoint(path: Optional[Path]) -> Optional[Dict[str, Any]]:
    if path is None or not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Invalid remediation checkpoint: {path}")
    return data


def _extract_pr_url(pr_output: str) -> str:
    match = re.search(r"https://github\.com/[^\s]+/pull/\d+", pr_output or "")
    return match.group(0) if match else ""


def _extract_pr_number(pr_url: str) -> Optional[str]:
    match = re.search(r"/pull/(\d+)", pr_url or "")
    return match.group(1) if match else None


def _default_run_cmd(cmd: list[str], cwd: Path) -> tuple[int, str]:
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd),
            capture_output=True,
            text=True,
            check=False,
            shell=False,
            timeout=120,
        )
        return proc.returncode, (proc.stdout + "\n" + proc.stderr)[-1500:]
    except subprocess.TimeoutExpired:
        return 124, "Command timed out; external side effects must be reconciled before retry."
    except OSError as exc:
        return 127, f"Command could not start: {type(exc).__name__}"


def _build_test_command(workspace: Path) -> tuple[Optional[list[str]], Optional[str]]:
    package_path = workspace / "package.json"
    if not package_path.is_file():
        return ["python", "-m", "pytest", "-q"], None
    try:
        scripts = json.loads(package_path.read_text(encoding="utf-8")).get("scripts", {})
    except (OSError, ValueError, AttributeError):
        scripts = {}
    npm_bin = shutil.which("npm") or "npm"
    if isinstance(scripts, dict) and isinstance(scripts.get("test"), str):
        return [npm_bin, "test", "--silent"], None
    if isinstance(scripts, dict) and isinstance(scripts.get("typecheck"), str):
        return [npm_bin, "run", "typecheck"], None
    return None, "Target package.json provides neither test nor typecheck."


def remediate_sonar_issue(
    issue: Dict[str, Any],
    repo_root: Path = REPO_ROOT,
    tirion_runner: Callable[..., Dict[str, Any]] = run_tirion_prompt,
    cmd_runner: Callable[[list[str], Path], tuple[int, str]] = _default_run_cmd,
    dry_run: bool = False,
    ledger: Optional[IssueMemoryLedger] = None,
    max_attempts: int = 2,
    checkpoint_path: Optional[Path] = None,
    pr_sonar_verifier: Optional[Callable[[str, str], Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Attempt a bounded, self-healing, risk-gated draft-PR fix for one SonarQube issue."""
    rule = str(issue.get("rule", "")).strip()
    component = str(issue.get("component", "")).strip()
    message = str(issue.get("message", "")).strip()
    line = issue.get("line")

    if not rule or not component:
        return {"status": "skipped_invalid_issue", "pr_opened": False}

    prior_cp = _load_checkpoint(checkpoint_path)
    if prior_cp and prior_cp.get("stage") in _UNCERTAIN_STAGES:
        return {
            "status": "blocked_uncertain_previous_attempt",
            "stage": prior_cp.get("stage"),
            "branch": prior_cp.get("branch", ""),
            "tirion_session_id": prior_cp.get("tirion_session_id", ""),
            "candidate_sha": prior_cp.get("candidate_sha", ""),
            "pr_url": prior_cp.get("pr_url", ""),
            "pr_opened": False,
        }

    risk_info = classify_issue_risk(issue)
    record = ledger.register(issue) if ledger else None
    if record and ledger and not ledger.should_process(record.id):
        return {
            "status": "skipped_already_handled",
            "issue_id": record.id,
            "prior_status": record.status,
            "risk": risk_info["risk"],
            "pr_opened": False,
        }

    branch = _safe_branch_name(rule, component)
    base_prompt = (
        f"Fix SonarQube rule {rule} in {component}"
        f"{f' (line {line})' if line else ''}: {message}. "
        "Keep the diff minimal, preserve all CORTEX policy invariants, "
        "and do not commit secrets or weaken any quality gate."
    )

    if dry_run:
        return {
            "status": "dry_run_ready",
            "branch": branch,
            "rule": rule,
            "component": component,
            "risk": risk_info["risk"],
            "policy_action": risk_info["policy_action"],
            "prompt": base_prompt,
            "pr_opened": False,
        }

    if risk_info["risk"] == RiskLevel.CRITICAL.value:
        if record and ledger:
            ledger.transition(record.id, IssueStatus.BLOCKED, last_error=risk_info["reason"], branch=branch)
        return {
            "status": "blocked_critical_risk",
            "risk": risk_info["risk"],
            "policy_action": risk_info["policy_action"],
            "reason": risk_info["reason"],
            "pr_opened": False,
        }

    if risk_info["risk"] == RiskLevel.HIGH.value:
        if record and ledger:
            ledger.transition(record.id, IssueStatus.DEFERRED, last_error=risk_info["reason"], branch=branch)
        return {
            "status": "deferred_needs_approval",
            "risk": risk_info["risk"],
            "policy_action": risk_info["policy_action"],
            "reason": risk_info["reason"],
            "pr_opened": False,
        }

    expected = component.split(":", 1)[-1].replace("\\", "/")
    approved = PurePosixPath(expected)
    if (
        not expected
        or approved.is_absolute()
        or ".." in approved.parts
        or expected.startswith(".git/")
        or expected == ".git"
    ):
        return {"status": "blocked_invalid_target_path", "pr_opened": False}

    if record and ledger and not ledger.claim(record.id):
        return {
            "status": "skipped_claimed_elsewhere",
            "issue_id": record.id,
            "risk": risk_info["risk"],
            "pr_opened": False,
        }

    cp: Dict[str, Any] = {
        "issue_id": record.id if record else "",
        "rule": rule,
        "component": component,
        "expected_file": expected,
        "risk": risk_info["risk"],
        "branch": branch,
        "stage": "worktree_init",
        "retry_count": 0,
        "tirion_session_id": "",
        "candidate_sha": "",
        "pr_url": "",
        "sonar_analysis_id": "",
        "quality_gate": "UNKNOWN",
        "verification_results": {},
    }
    _write_checkpoint(checkpoint_path, cp)

    workspace = Path(tempfile.mkdtemp(prefix="cortex-nightshift-worktree-"))
    rc, out = cmd_runner(["git", "worktree", "add", "--detach", str(workspace), "HEAD"], repo_root)
    if rc != 0:
        cp["stage"] = "error_worktree_create"
        _write_checkpoint(checkpoint_path, cp)
        return {"status": "error_worktree_create", "detail": out, "pr_opened": False, "workspace": str(workspace)}

    candidate = workspace / expected
    try:
        candidate.resolve().relative_to(workspace.resolve())
        if candidate.is_symlink():
            raise ValueError("Tracked symlink is not an approved editing target")
    except ValueError:
        cp["stage"] = "blocked_symlink_or_outside_target"
        _write_checkpoint(checkpoint_path, cp)
        return {"status": "blocked_symlink_or_outside_target", "pr_opened": False, "workspace": str(workspace)}

    rc, out = cmd_runner(["git", "switch", "-c", branch], workspace)
    if rc != 0:
        cp["stage"] = "error_branch_create"
        _write_checkpoint(checkpoint_path, cp)
        return {"status": "error_branch_create", "branch": branch, "detail": out, "pr_opened": False, "workspace": str(workspace)}

    # Self-healing loop: invoke Tirion, enforce native evidence, verify diff + tests + secrets.
    last_failure_detail = ""
    last_failure_status = "rejected_tests_failed"
    attempts_used = 0
    tirion_session_id = ""
    effective_max = max(1, max_attempts)

    for attempt in range(1, effective_max + 1):
        attempts_used = attempt
        cp["retry_count"] = attempt - 1
        cp["stage"] = "tirion_in_progress"
        _write_checkpoint(checkpoint_path, cp)
        if record and ledger:
            ledger.transition(record.id, IssueStatus.FIXING, attempts=attempt, branch=branch)

        prompt = (
            base_prompt
            if attempt == 1
            else (
                f"{base_prompt}\n\nPREVIOUS ATTEMPT FAILED VERIFICATION ({last_failure_status}):\n"
                f"{last_failure_detail[-800:]}\nFix the failure cleanly without disabling tests or scanners."
            )
        )
        tirion_res = tirion_runner(prompt, cwd=workspace)
        if not tirion_res.get("executed") or tirion_res.get("status") != "ok":
            cp["stage"] = f"skipped_tirion_{tirion_res.get('status', 'unavailable')}"
            _write_checkpoint(checkpoint_path, cp)
            if record and ledger:
                ledger.transition(
                    record.id,
                    IssueStatus.ESCALATED,
                    attempts=attempt,
                    last_error=str(tirion_res.get("reason") or tirion_res.get("status")),
                    branch=branch,
                )
            return {
                "status": cp["stage"],
                "branch": branch,
                "attempts": attempts_used,
                "risk": risk_info["risk"],
                "tirion": tirion_res,
                "pr_opened": False,
            }
        if not is_valid_tirion_evidence(tirion_res):
            cp["stage"] = "rejected_unverified_tirion_session"
            _write_checkpoint(checkpoint_path, cp)
            if record and ledger:
                ledger.transition(
                    record.id,
                    IssueStatus.ESCALATED,
                    attempts=attempt,
                    last_error="Tirion returned ok without valid session_id and successful_tools > 0.",
                    branch=branch,
                )
            return {
                "status": "rejected_unverified_tirion_session",
                "branch": branch,
                "attempts": attempts_used,
                "risk": risk_info["risk"],
                "tirion": tirion_res,
                "pr_opened": False,
            }

        tirion_session_id = str(tirion_res["session_id"])
        cp["tirion_session_id"] = tirion_session_id
        cp["stage"] = "tirion_completed"
        _write_checkpoint(checkpoint_path, cp)

        status_rc, status_out = cmd_runner(["git", "status", "--porcelain", "--untracked-files=all"], workspace)
        changed = [entry_line[3:] for entry_line in status_out.splitlines() if len(entry_line) >= 4]
        if status_rc != 0 or not changed or any(path != expected for path in changed):
            last_failure_status = "rejected_unapproved_diff"
            last_failure_detail = "Diff includes no approved edits or changes outside the finding target."
            cp["verification_results"]["diff"] = "FAIL"
            break
        diff_rc, diff_out = cmd_runner(["git", "diff", "--check", "HEAD", "--", expected], workspace)
        if diff_rc != 0:
            last_failure_status = "rejected_invalid_diff"
            last_failure_detail = diff_out
            cp["verification_results"]["diff"] = "FAIL"
            break
        cp["verification_results"]["diff"] = "PASS"

        test_cmd, test_err = _build_test_command(workspace)
        if not test_cmd:
            last_failure_status = "rejected_no_project_verification"
            last_failure_detail = test_err or "No verification script configured."
            cp["verification_results"]["tests"] = "FAIL"
            break
        test_rc, test_out = cmd_runner(test_cmd, workspace)
        if test_rc != 0:
            last_failure_status = "rejected_tests_failed"
            last_failure_detail = test_out
            cp["verification_results"]["tests"] = "FAIL"
            _write_checkpoint(checkpoint_path, cp)
            continue
        cp["verification_results"]["tests"] = "PASS"

        sec_rc, sec_out = cmd_runner(
            ["python", "-m", "backend.nightshift.scan_workspace", str(candidate)],
            REPO_ROOT,
        )
        if sec_rc != 0:
            last_failure_status = "rejected_secret_scan_failed"
            last_failure_detail = sec_out
            cp["verification_results"]["secrets"] = "FAIL"
            _write_checkpoint(checkpoint_path, cp)
            continue
        cp["verification_results"]["secrets"] = "PASS"

        last_failure_status = ""
        break

    if last_failure_status:
        cp["stage"] = last_failure_status
        _write_checkpoint(checkpoint_path, cp)
        if record and ledger:
            ledger.transition(
                record.id,
                IssueStatus.ESCALATED,
                attempts=attempts_used,
                last_error=last_failure_detail,
                branch=branch,
                tirion_session_id=tirion_session_id,
            )
        return {
            "status": last_failure_status,
            "branch": branch,
            "attempts": attempts_used,
            "risk": risk_info["risk"],
            "tirion_session_id": tirion_session_id,
            "detail": last_failure_detail,
            "pr_opened": False,
        }

    cp["stage"] = "tests_passed"
    _write_checkpoint(checkpoint_path, cp)
    if record and ledger:
        ledger.transition(
            record.id,
            IssueStatus.TESTS_PASSED,
            attempts=attempts_used,
            last_error="",
            branch=branch,
            tirion_session_id=tirion_session_id,
        )

    if not shutil.which("gh"):
        return {
            "status": "tests_passed_sonar_pending_no_gh",
            "branch": branch,
            "attempts": attempts_used,
            "risk": risk_info["risk"],
            "tirion_session_id": tirion_session_id,
            "pr_opened": False,
        }

    commit_msg = f"fix(sonar): address {rule} in {expected}"
    add_rc, add_out = cmd_runner(["git", "add", "--", expected], workspace)
    if add_rc != 0:
        return {"status": "error_stage_failed", "detail": add_out, "pr_opened": False}
    c_rc, _ = cmd_runner(["git", "commit", "-m", commit_msg], workspace)
    if c_rc != 0:
        return {
            "status": "no_changes_to_commit",
            "branch": branch,
            "attempts": attempts_used,
            "risk": risk_info["risk"],
            "tirion_session_id": tirion_session_id,
            "pr_opened": False,
        }

    sha_rc, sha_out = cmd_runner(["git", "rev-parse", "HEAD"], workspace)
    candidate_sha = sha_out.strip().splitlines()[-1].strip() if sha_rc == 0 and sha_out.strip() else ""
    cp["candidate_sha"] = candidate_sha
    cp["stage"] = "push_in_progress"
    _write_checkpoint(checkpoint_path, cp)

    p_rc, p_out = cmd_runner(["git", "push", "-u", "origin", branch], workspace)
    if p_rc != 0:
        cp["stage"] = "error_push_failed"
        _write_checkpoint(checkpoint_path, cp)
        return {"status": "error_push_failed", "branch": branch, "candidate_sha": candidate_sha, "detail": p_out, "pr_opened": False}

    cp["stage"] = "pr_in_progress"
    _write_checkpoint(checkpoint_path, cp)
    pr_rc, pr_out = cmd_runner(
        [
            "gh",
            "pr",
            "create",
            "--draft",
            "--title",
            commit_msg,
            "--body",
            (
                f"Automated Night Shift proposed fix via **Tirion** (`{tirion_session_id}`) "
                f"for `{rule}` (risk: `{risk_info['risk']}`, attempts: `{attempts_used}`).\n\n"
                f"- Candidate SHA: `{candidate_sha}`\n"
                "- Local verification: PASS\n"
                "- Secret scan: PASS\n\n"
                "SonarQube analysis of this candidate revision is mandatory before merge. "
                "Human approval remains required."
            ),
        ],
        workspace,
    )
    if pr_rc != 0:
        cp["stage"] = "error_pr_create"
        _write_checkpoint(checkpoint_path, cp)
        return {
            "status": "error_pr_create",
            "branch": branch,
            "candidate_sha": candidate_sha,
            "tirion_session_id": tirion_session_id,
            "pr_opened": False,
            "pr_output": pr_out,
        }

    pr_url = _extract_pr_url(pr_out)
    pr_number = _extract_pr_number(pr_url)
    cp["pr_url"] = pr_url
    cp["stage"] = "pr_created_sonar_pending"
    _write_checkpoint(checkpoint_path, cp)

    final_status = "draft_pr_opened_sonar_pending"
    sonar_analysis_id = ""
    quality_gate = "UNKNOWN"
    if pr_sonar_verifier and pr_number and candidate_sha:
        verdict = pr_sonar_verifier(pr_number, candidate_sha)
        sonar_analysis_id = str(verdict.get("analysis_id") or "")
        quality_gate = str(verdict.get("gate") or "UNKNOWN")
        cp["sonar_analysis_id"] = sonar_analysis_id
        cp["quality_gate"] = quality_gate
        cp["verification_results"]["sonarqube"] = verdict
        if verdict.get("status") == "verified" and verdict.get("gate") == "OK":
            final_status = "verified_exact_sonar_revision"
            cp["stage"] = final_status
        elif verdict.get("reason") == "analysis_revision_mismatch":
            final_status = "blocked_commit_sha_mismatch"
            cp["stage"] = final_status
        elif verdict.get("status") == "failed":
            final_status = "blocked_sonar_gate_failed"
            cp["stage"] = final_status
        else:
            final_status = "draft_pr_opened_sonar_pending"
            cp["stage"] = final_status
        _write_checkpoint(checkpoint_path, cp)

    if record and ledger:
        ledger_status = (
            IssueStatus.VERIFIED
            if final_status == "verified_exact_sonar_revision"
            else IssueStatus.BLOCKED
            if final_status.startswith("blocked_")
            else IssueStatus.PR_CREATED
        )
        ledger.transition(
            record.id,
            ledger_status,
            attempts=attempts_used,
            branch=branch,
            tirion_session_id=tirion_session_id,
            candidate_sha=candidate_sha,
            pr_url=pr_url,
            sonar_analysis_id=sonar_analysis_id,
            quality_gate=quality_gate,
        )

    return {
        "status": final_status,
        "branch": branch,
        "attempts": attempts_used,
        "risk": risk_info["risk"],
        "tirion_session_id": tirion_session_id,
        "candidate_sha": candidate_sha,
        "pr_opened": True,
        "pr_url": pr_url,
        "pr_output": pr_out,
        "sonar_analysis_id": sonar_analysis_id,
        "quality_gate": quality_gate,
    }
