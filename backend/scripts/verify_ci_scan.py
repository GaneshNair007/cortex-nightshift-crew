"""Bind scanner receipt to the configured project and exact checkout revision.

PR analysis without retrievable revision mapping fails closed. No project-wide gate
or PR head/synthetic merge equivalence is assumed. Tokens are never printed.
"""
import os
import re
from pathlib import Path

from backend.nightshift.candidate_verification import verify_candidate

PROJECT = "GaneshNair007_cortex-nightshift-crew"


def main():
    receipt = dict(line.split("=", 1) for line in Path(".scannerwork/report-task.txt").read_text().splitlines() if "=" in line)
    if receipt.get("projectKey") != PROJECT or receipt.get("serverUrl", "").rstrip("/") != "https://sonarcloud.io":
        raise SystemExit("Scanner project or host mismatch")
    revision = os.environ["GITHUB_SHA"]
    ref_match = re.fullmatch(r"refs/pull/(\d+)/merge", os.environ.get("GITHUB_REF", ""))
    env_pr = ref_match.group(1) if ref_match else None
    receipt_pr = receipt.get("pullRequest") or None
    if env_pr and receipt_pr and env_pr != receipt_pr:
        raise SystemExit("Scanner pull request mismatch")
    pull_request = receipt_pr or env_pr
    result = verify_candidate(
        PROJECT,
        revision,
        ce_task_id=receipt["ceTaskId"],
        branch=os.environ.get("GITHUB_HEAD_REF") or os.environ.get("GITHUB_REF_NAME"),
        pull_request=pull_request,
    )
    if result["status"] != "verified":
        raise SystemExit("Exact revision verification failed: " + str(result["reason"]))
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"evidence=verified\nrevision={revision}\nproject={PROJECT}\n")


if __name__ == "__main__":
    main()
