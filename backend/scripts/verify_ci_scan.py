"""Bind scanner receipt to the configured project and exact checkout revision.

PR analysis without retrievable revision mapping fails closed. No project-wide gate
or PR head/synthetic merge equivalence is assumed. Tokens are never printed.
"""
import os
from pathlib import Path

from backend.nightshift.candidate_verification import verify_candidate

PROJECT = "GaneshNair007_cortex-nightshift-crew"


def main():
    receipt = dict(line.split("=", 1) for line in Path(".scannerwork/report-task.txt").read_text().splitlines() if "=" in line)
    if receipt.get("projectKey") != PROJECT or receipt.get("serverUrl", "").rstrip("/") != "https://sonarcloud.io":
        raise SystemExit("Scanner project or host mismatch")
    revision = os.environ["GITHUB_SHA"]
    result = verify_candidate(PROJECT, revision, ce_task_id=receipt["ceTaskId"], branch=os.environ.get("GITHUB_HEAD_REF") or os.environ.get("GITHUB_REF_NAME"))
    if result["status"] != "verified":
        raise SystemExit("Exact revision verification failed: " + str(result["reason"]))
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"evidence=verified\nrevision={revision}\nproject={PROJECT}\n")


if __name__ == "__main__":
    main()
