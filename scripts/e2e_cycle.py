#!/usr/bin/env python3
"""Controlled end-to-end verification harness for CORTEX Night Shift Crew.

Creates an isolated temporary git repository with 4 realistic findings:
1. LOW      — Invalid documented npm command in README.md
2. MEDIUM   — Bug/regex issue requiring self-healing retry (Attempt 1 fails verifier, Attempt 2 fixes)
3. HIGH     — CI workflow modification (.github/workflows/deploy.yml) -> deferred for approval
4. CRITICAL — Core policy/secret file (backend/cortex/policies.py) -> blocked & alerted

Runs two consecutive cycles against the same persistent IssueMemoryLedger to prove:
- Risk-tiered gating prevents unsafe automated modifications
- Exact verifier failure output is fed back into Tirion on retry (self-healing)
- Cycle 2 performs ZERO duplicate processing of already handled findings
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

from backend.nightshift.issue_memory import IssueMemoryLedger  # noqa: E402
from backend.nightshift.remediation_loop import remediate_sonar_issue  # noqa: E402


SEEDED_ISSUES = [
    {"rule": "docs:missing-script", "component": "fixture:README.md", "line": 4, "message": "dead script lint:console"},
    {"rule": "typescript:S8786", "component": "fixture:src/parser.ts", "line": 12, "message": "Simplify backtracking regex"},
    {"rule": "github:S200", "component": "fixture:.github/workflows/deploy.yml", "line": 8, "message": "Unpinned action"},
    {"rule": "pythonsecurity:S100", "component": "fixture:backend/cortex/policies.py", "line": 1, "message": "Policy check change"},
]


def _init_fixture_repo(root: Path) -> None:
    (root / "src").mkdir(parents=True, exist_ok=True)
    (root / "README.md").write_text("# Fixture\n\nRun `npm run lint:console`\n", encoding="utf-8")
    (root / "src" / "parser.ts").write_text("export const re = /a+/;\n", encoding="utf-8")
    subprocess.run(["git", "init", "-b", "main"], cwd=str(root), check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "e2e@example.com"], cwd=str(root), check=True, capture_output=True)
    subprocess.run(["git", "config", "user.name", "CORTEX E2E"], cwd=str(root), check=True, capture_output=True)
    subprocess.run(["git", "add", "."], cwd=str(root), check=True, capture_output=True)
    subprocess.run(["git", "commit", "-m", "chore: initial fixture"], cwd=str(root), check=True, capture_output=True)


def run_e2e() -> dict:
    with tempfile.TemporaryDirectory(prefix="cortex-e2e-") as tmp:
        root = Path(tmp)
        _init_fixture_repo(root)
        ledger = IssueMemoryLedger(root / "issue_ledger.json")

        tirion_prompts: list[str] = []
        attempt_counter: dict[str, int] = {}

        def fixture_tirion(prompt: str, cwd: Path | None = None) -> dict:
            tirion_prompts.append(prompt)
            return {"executed": True, "status": "ok"}

        def fixture_cmd(cmd: list[str], cwd: Path) -> tuple[int, str]:
            if cmd[:2] == ["git", "checkout"]:
                proc = subprocess.run(cmd, cwd=str(cwd), capture_output=True, text=True, check=False)
                return proc.returncode, proc.stdout + proc.stderr
            if "pytest" in cmd:
                branch = subprocess.run(
                    ["git", "rev-parse", "--abbrev-ref", "HEAD"],
                    cwd=str(cwd),
                    capture_output=True,
                    text=True,
                    check=False,
                ).stdout.strip()
                n = attempt_counter.get(branch, 0) + 1
                attempt_counter[branch] = n
                if "s8786" in branch and n == 1:
                    return 1, "FAIL: regex backtracking timeout on test_parser.py::test_long_input"
                return 0, "1 passed"
            if "scan_secrets" in " ".join(cmd):
                return 0, "0 findings"
            return 0, "ok"

        cycle_1 = [
            remediate_sonar_issue(
                issue,
                repo_root=root,
                tirion_runner=fixture_tirion,
                cmd_runner=fixture_cmd,
                ledger=ledger,
                max_attempts=2,
            )
            for issue in SEEDED_ISSUES
        ]
        prompts_after_c1 = len(tirion_prompts)

        cycle_2 = [
            remediate_sonar_issue(
                issue,
                repo_root=root,
                tirion_runner=fixture_tirion,
                cmd_runner=fixture_cmd,
                ledger=ledger,
                max_attempts=2,
            )
            for issue in SEEDED_ISSUES
        ]
        prompts_after_c2 = len(tirion_prompts)

        assert cycle_1[0]["risk"] == "LOW"
        assert cycle_1[1]["risk"] == "MEDIUM" and cycle_1[1]["attempts"] == 2
        assert cycle_1[2]["status"] == "deferred_needs_approval"
        assert cycle_1[3]["status"] == "blocked_critical_risk"
        assert any("regex backtracking timeout" in p for p in tirion_prompts), "Expected verifier error fed back on retry"
        assert prompts_after_c2 == prompts_after_c1, "Cycle 2 must NOT re-invoke Tirion on handled issues"
        assert all(r["status"] == "skipped_already_handled" for r in cycle_2)

        return {
            "status": "PASS",
            "label": "controlled-fixture (not live Tirion/Sonar)",
            "cycle_1_statuses": [r["status"] for r in cycle_1],
            "cycle_2_statuses": [r["status"] for r in cycle_2],
            "tirion_calls_cycle_1": prompts_after_c1,
            "tirion_calls_cycle_2": prompts_after_c2 - prompts_after_c1,
            "self_healing_retry_verified": True,
            "ledger_summary": ledger.summary(),
        }


if __name__ == "__main__":
    print(json.dumps(run_e2e(), indent=2))
