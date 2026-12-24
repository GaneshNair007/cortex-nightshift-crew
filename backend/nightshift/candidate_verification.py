"""Fail-closed SonarQube verification for an exact scanned Git revision.

Use AFTER the scanner returns a Compute Engine task ID. A project-wide green
quality gate is never proof that a particular PR commit was analysed.
"""
from __future__ import annotations

import argparse
import json
import os
import re
from typing import Any, Callable

import requests


def _extract_scanner_revision(scanner_context: Any) -> str:
    if not isinstance(scanner_context, str):
        return ""
    match = re.search(r"sonar\.scm\.revision=([0-9a-fA-F]{40})\b", scanner_context)
    return match.group(1) if match else ""


def verify_candidate(
    project: str,
    revision: str,
    *,
    ce_task_id: str,
    host: str = "https://sonarcloud.io",
    token: str | None = None,
    branch: str | None = None,
    pull_request: str | None = None,
    request: Callable[..., Any] = requests.get,
) -> dict[str, Any]:
    """Return verified only if CE task, analysis revision and gate ALL match.

    Uses project_analyses/search for branches and project_pull_requests/list
    when pull_request is supplied. Any missing or mismatched revision fails
    closed as UNVERIFIED.
    """
    if not project or not ce_task_id or len(revision) != 40 or not all(ch in "0123456789abcdefABCDEF" for ch in revision):
        raise ValueError("Project, CE task ID and full 40-character commit SHA are required")
    credentials = token if token is not None else os.getenv("SONAR_TOKEN", "")
    headers = {"Authorization": f"Bearer {credentials}"} if credentials else {}
    base = host.rstrip("/")
    evidence: dict[str, Any] = {
        "status": "unverified",
        "project": project,
        "revision": revision,
        "ce_task_id": ce_task_id,
        "analysis_id": None,
        "gate": None,
        "reason": None,
    }
    if pull_request:
        evidence["pull_request"] = str(pull_request)

    def get(path: str, params: dict[str, str]) -> dict[str, Any]:
        try:
            response = request(base + path, params=params, headers=headers, timeout=15)
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError("Unexpected response shape")
            return data
        except (requests.RequestException, ValueError) as exc:
            raise RuntimeError(f"Sonar API unavailable for {path}: {type(exc).__name__}") from exc

    try:
        task = get("/api/ce/task", {"id": ce_task_id, "additionalFields": "scannerContext"}).get("task") or {}
        if task.get("status") != "SUCCESS" or not task.get("analysisId"):
            evidence["reason"] = "compute_engine_not_successful"
            return evidence
        if task.get("componentKey") and task["componentKey"] != project:
            evidence["reason"] = "wrong_sonar_project"
            return evidence
        analysis_id = str(task["analysisId"])
        evidence["analysis_id"] = analysis_id

        if pull_request:
            pr_key = str(pull_request)
            if task.get("pullRequest") and str(task["pullRequest"]) != pr_key:
                evidence["reason"] = "pull_request_mismatch"
                return evidence
            prs = get("/api/project_pull_requests/list", {"project": project}).get("pullRequests") or []
            if not isinstance(prs, list):
                raise ValueError("Malformed pull requests list")
            pr_match = next((p for p in prs if isinstance(p, dict) and str(p.get("key") or "") == pr_key), None)
            if not pr_match:
                evidence["reason"] = "matching_pull_request_not_found"
                return evidence
            if branch and pr_match.get("branch") and str(pr_match["branch"]) != branch:
                evidence["reason"] = "pull_request_branch_mismatch"
                return evidence
            pr_sha = str((pr_match.get("commit") or {}).get("sha") or "")
            if pr_sha.lower() != revision.lower():
                evidence["reason"] = "analysis_revision_mismatch"
                return evidence
            # Bind the revision directly to this CE task's analysis ID, never just the latest PR entry.
            task_revision = _extract_scanner_revision(task.get("scannerContext"))
            pr_analysis_id = str(pr_match.get("analysisId") or "")
            if task_revision:
                if task_revision.lower() != revision.lower():
                    evidence["reason"] = "analysis_revision_mismatch"
                    return evidence
            elif pr_analysis_id:
                if pr_analysis_id != analysis_id:
                    evidence["reason"] = "analysis_id_mismatch"
                    return evidence
            else:
                evidence["reason"] = "analysis_revision_binding_unavailable"
                return evidence
        else:
            # Project analysis listings expose the full Git revision. Do not accept
            # the newest analysis or a passing gate without a matching commit.
            found = False
            for page in range(1, 6):
                params = {"project": project, "p": str(page), "ps": "100"}
                if branch:
                    params["branch"] = branch
                results = get("/api/project_analyses/search", params).get("analyses") or []
                if not isinstance(results, list):
                    raise ValueError("Malformed analyses list")
                match = next((a for a in results if isinstance(a, dict) and a.get("key") == analysis_id), None)
                if match:
                    if str(match.get("revision") or "").lower() != revision.lower():
                        evidence["reason"] = "analysis_revision_mismatch"
                        return evidence
                    found = True
                    break
                if len(results) < 100:
                    break
            if not found:
                evidence["reason"] = "matching_analysis_not_found"
                return evidence
        status = (get("/api/qualitygates/project_status", {"analysisId": analysis_id})
                  .get("projectStatus") or {}).get("status")
        evidence["gate"] = status
        if status == "OK":
            evidence["status"] = "verified"
            evidence["reason"] = "exact_revision_and_gate_confirmed"
        else:
            evidence["reason"] = "quality_gate_not_passed"
        return evidence
    except (RuntimeError, ValueError) as exc:
        evidence["reason"] = f"verification_unavailable:{type(exc).__name__}"
        return evidence


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate exact candidate SonarQube revision after CI analysis.")
    parser.add_argument("--project", required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--ce-task-id", required=True)
    parser.add_argument("--branch")
    parser.add_argument("--pull-request")
    args = parser.parse_args()
    result = verify_candidate(
        args.project,
        args.revision,
        ce_task_id=args.ce_task_id,
        branch=args.branch,
        pull_request=args.pull_request,
    )
    print(json.dumps(result, indent=2))
    return 0 if result["status"] == "verified" else 1


if __name__ == "__main__":
    raise SystemExit(main())
