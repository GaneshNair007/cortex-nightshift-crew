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
) -> Dict[str, Any]:
    """Attempt a bounded, verified draft-PR fix for one open SonarQube issue."""
    rule = str(issue.get("rule", "")).strip()
    component = str(issue.get("component", "")).strip()
    message = str(issue.get("message", "")).strip()
    line = issue.get("line")

    if not rule or not component:
        return {"status": "skipped_invalid_issue", "pr_opened": False}

    branch = _safe_branch_name(rule, component)
    prompt = (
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
            "prompt": prompt,
            "pr_opened": False,
        }

    # 1. Create isolated branch
    rc, out = cmd_runner(["git", "checkout", "-B", branch], repo_root)
    if rc != 0:
        return {"status": "error_branch_create", "branch": branch, "detail": out, "pr_opened": False}

    # 2. Hand issue to headless Tirion
    tirion_res = tirion_runner(prompt, cwd=repo_root)
    if not tirion_res.get("executed") or tirion_res.get("status") != "ok":
        cmd_runner(["git", "checkout", "main"], repo_root)
        return {
            "status": f"skipped_tirion_{tirion_res.get('status', 'unavailable')}",
            "branch": branch,
            "tirion": tirion_res,
            "pr_opened": False,
        }

    # 3. Verify tests pass
    test_rc, test_out = cmd_runner(["python", "-m", "pytest", "backend/tests/test_nightshift.py", "-q"], repo_root)
    if test_rc != 0:
        cmd_runner(["git", "checkout", "main"], repo_root)
        return {"status": "rejected_tests_failed", "branch": branch, "detail": test_out, "pr_opened": False}

    # 4. Verify secret scan passes
    sec_rc, sec_out = cmd_runner(["python", "-m", "backend.scripts.scan_secrets"], repo_root)
    if sec_rc != 0:
        cmd_runner(["git", "checkout", "main"], repo_root)
        return {"status": "rejected_secret_scan_failed", "branch": branch, "detail": sec_out, "pr_opened": False}

    # 5. Open draft PR only after both gates pass
    if not shutil.which("gh"):
        return {"status": "verified_no_gh_cli", "branch": branch, "pr_opened": False}

    commit_msg = f"fix(sonar): address {rule} in {component.split(':')[-1]}"
    cmd_runner(["git", "add", "-A"], repo_root)
    c_rc, _ = cmd_runner(["git", "commit", "-m", commit_msg], repo_root)
    if c_rc != 0:
        return {"status": "no_changes_to_commit", "branch": branch, "pr_opened": False}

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
            f"Automated Night Shift fix via **Tirion** for `{rule}`.\n\n- `pytest`: PASS\n- `scan_secrets`: PASS\n\nPlease review and confirm the SonarQube quality gate before merging.",
        ],
        repo_root,
    )
    return {
        "status": "draft_pr_opened" if pr_rc == 0 else "error_pr_create",
        "branch": branch,
        "pr_opened": pr_rc == 0,
        "pr_output": pr_out,
    }
