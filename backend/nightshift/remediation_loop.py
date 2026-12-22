"""Closed-loop Night Shift remediation: SonarQube issue -> Tirion fix -> verify -> draft PR.

Safety invariants:
- Never commits directly to `main`; always works on an isolated `nightshift/fix-*` branch.
- Never opens a PR unless BOTH `pytest` and `scan_secrets` exit 0.
- Returns honest status dicts when `tirion`, `gh`, or open issues are unavailable.
"""

from __future__ import annotations

import hashlib
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any, Callable, Dict, Optional

from backend.nightshift.issue_memory import (
    IssueMemoryLedger,
    IssueStatus,
    RiskLevel,
    classify_issue_risk,
)
from backend.nightshift.tirion_worker import run_tirion_prompt

REPO_ROOT = Path(__file__).resolve().parents[2]


def _safe_branch_name(rule: str, component: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", rule.lower()).strip("-")[:24] or "issue"
    digest = hashlib.sha256(f"{rule}:{component}".encode("utf-8")).hexdigest()[:8]
    return f"nightshift/fix-{slug}-{digest}"


def _default_run_cmd(cmd: list[str], cwd: Path) -> tuple[int, str]:
    proc = subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True, check=False, shell=False)
    return proc.returncode, (proc.stdout + "\n" + proc.stderr)[-1500:]


def remediate_sonar_issue(
    issue: Dict[str, Any],
    repo_root: Path = REPO_ROOT,
    tirion_runner: Callable[..., Dict[str, Any]] = run_tirion_prompt,
    cmd_runner: Callable[[list[str], Path], tuple[int, str]] = _default_run_cmd,
    dry_run: bool = False,
    ledger: Optional[IssueMemoryLedger] = None,
    max_attempts: int = 2,
) -> Dict[str, Any]:
    """Attempt a bounded, self-healing, risk-gated draft-PR fix for one SonarQube issue."""
    rule = str(issue.get("rule", "")).strip()
    component = str(issue.get("component", "")).strip()
    message = str(issue.get("message", "")).strip()
    line = issue.get("line")

    if not rule or not component:
        return {"status": "skipped_invalid_issue", "pr_opened": False}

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

    # 1. Create isolated branch
    rc, out = cmd_runner(["git", "checkout", "-B", branch], repo_root)
    if rc != 0:
        return {"status": "error_branch_create", "branch": branch, "detail": out, "pr_opened": False}

    # 2. Self-healing loop: invoke Tirion, verify tests + secrets, feed exact failure back on retry
    last_failure_detail = ""
    last_failure_status = "rejected_tests_failed"
    attempts_used = 0
    for attempt in range(1, max(1, max_attempts) + 1):
        attempts_used = attempt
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
        tirion_res = tirion_runner(prompt, cwd=repo_root)
        if not tirion_res.get("executed") or tirion_res.get("status") != "ok":
            cmd_runner(["git", "checkout", "main"], repo_root)
            if record and ledger:
                ledger.transition(
                    record.id,
                    IssueStatus.ESCALATED,
                    attempts=attempt,
                    last_error=str(tirion_res.get("reason") or tirion_res.get("status")),
                    branch=branch,
                )
            return {
                "status": f"skipped_tirion_{tirion_res.get('status', 'unavailable')}",
                "branch": branch,
                "attempts": attempts_used,
                "risk": risk_info["risk"],
                "tirion": tirion_res,
                "pr_opened": False,
            }

        test_rc, test_out = cmd_runner(["python", "-m", "pytest", "backend/tests/test_nightshift.py", "-q"], repo_root)
        if test_rc != 0:
            last_failure_status = "rejected_tests_failed"
            last_failure_detail = test_out
            continue

        sec_rc, sec_out = cmd_runner(["python", "-m", "backend.scripts.scan_secrets"], repo_root)
        if sec_rc != 0:
            last_failure_status = "rejected_secret_scan_failed"
            last_failure_detail = sec_out
            continue

        # Both verification gates passed
        last_failure_status = ""
        break

    if last_failure_status:
        cmd_runner(["git", "checkout", "main"], repo_root)
        if record and ledger:
            ledger.transition(
                record.id,
                IssueStatus.ESCALATED,
                attempts=attempts_used,
                last_error=last_failure_detail,
                branch=branch,
            )
        return {
            "status": last_failure_status,
            "branch": branch,
            "attempts": attempts_used,
            "risk": risk_info["risk"],
            "detail": last_failure_detail,
            "pr_opened": False,
        }

    if record and ledger:
        ledger.transition(record.id, IssueStatus.VERIFIED, attempts=attempts_used, last_error="", branch=branch)

    # 3. Open draft PR only after both gates pass
    if not shutil.which("gh"):
        return {
            "status": "verified_no_gh_cli",
            "branch": branch,
            "attempts": attempts_used,
            "risk": risk_info["risk"],
            "pr_opened": False,
        }

    commit_msg = f"fix(sonar): address {rule} in {component.split(':')[-1]}"
    cmd_runner(["git", "add", "-A"], repo_root)
    c_rc, _ = cmd_runner(["git", "commit", "-m", commit_msg], repo_root)
    if c_rc != 0:
        return {
            "status": "no_changes_to_commit",
            "branch": branch,
            "attempts": attempts_used,
            "risk": risk_info["risk"],
            "pr_opened": False,
        }

    p_rc, p_out = cmd_runner(["git", "push", "-u", "origin", branch], repo_root)
    if p_rc != 0:
        return {"status": "error_push_failed", "branch": branch, "detail": p_out, "pr_opened": False}

    pr_rc, pr_out = cmd_runner(
        [
            "gh",
            "pr",
            "create",
            "--draft",
            "--title",
            commit_msg,
            "--body",
            f"Automated Night Shift fix via **Tirion** for `{rule}` (risk: `{risk_info['risk']}`, attempts: `{attempts_used}`).\n\n- `pytest`: PASS\n- `scan_secrets`: PASS\n\nPlease review and confirm the SonarQube quality gate before merging.",
        ],
        repo_root,
    )
    return {
        "status": "draft_pr_opened" if pr_rc == 0 else "error_pr_create",
        "branch": branch,
        "attempts": attempts_used,
        "risk": risk_info["risk"],
        "pr_opened": pr_rc == 0,
        "pr_output": pr_out,
    }
