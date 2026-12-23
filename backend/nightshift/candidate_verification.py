"""Fail-closed SonarQube verification for an exact scanned Git revision.

Use AFTER the scanner returns a Compute Engine task ID OR against a published
SonarCloud pull-request analysis. A project-wide green quality gate is never
proof that a particular PR commit was analysed.
"""
from __future__ import annotations

import argparse
import json
import os
from typing import Any, Callable

import requests


def _is_full_sha(value: str) -> bool:
    return len(value) == 40 and all(ch in "0123456789abcdefABCDEF" for ch in value)


def verify_candidate(
    project: str,
    revision: str,
    *,
    ce_task_id: str,
    host: str = "https://sonarcloud.io",
    token: str | None = None,
    branch: str | None = None,
    request: Callable[..., Any] = requests.get,
) -> dict[str, Any]:
    """Return verified only if CE task, analysis revision and gate ALL match.

    The branch-scoped project-analyses endpoint is used. Pull-request scans
    without a retrievable matching revision remain UNVERIFIED, not passed.
    """
    if not project or not ce_task_id or not _is_full_sha(revision):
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
        task = get("/api/ce/task", {"id": ce_task_id}).get("task") or {}
        if task.get("status") != "SUCCESS" or not task.get("analysisId"):
            evidence["reason"] = "compute_engine_not_successful"
            return evidence
        if task.get("componentKey") and task["componentKey"] != project:
            evidence["reason"] = "wrong_sonar_project"
            return evidence
        analysis_id = str(task["analysisId"])
        evidence["analysis_id"] = analysis_id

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


def verify_pr_candidate(
    project: str,
    pull_request: str | int,
    revision: str,
    *,
    host: str = "https://sonarcloud.io",
    token: str | None = None,
    request: Callable[..., Any] = requests.get,
) -> dict[str, Any]:
    """Fail-closed verification for a SonarCloud pull-request analysis and exact commit SHA."""
    pr_key = str(pull_request).strip()
    if not project or not pr_key or not _is_full_sha(revision):
        raise ValueError("Project, pull request number and full 40-character commit SHA are required")
    credentials = token if token is not None else os.getenv("SONAR_TOKEN", "")
    headers = {"Authorization": f"Bearer {credentials}"} if credentials else {}
    base = host.rstrip("/")
    evidence: dict[str, Any] = {
        "status": "unverified",
        "project": project,
        "pull_request": pr_key,
        "revision": revision,
        "observed_sha": None,
        "analysis_id": None,
        "analysis_date": None,
        "gate": None,
        "conditions": [],
        "issues": [],
        "reason": None,
    }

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
        prs = get("/api/project_pull_requests/list", {"project": project}).get("pullRequests")
        if not isinstance(prs, list):
            raise ValueError("Malformed pullRequests list")
        match = next((p for p in prs if isinstance(p, dict) and str(p.get("key")) == pr_key), None)
        if not match:
            evidence["status"] = "pending"
            evidence["reason"] = "pr_analysis_not_found"
            return evidence

        observed_sha = str((match.get("commit") or {}).get("sha") or "")
        evidence["observed_sha"] = observed_sha or None
        evidence["analysis_id"] = str(match.get("pullRequestId") or match.get("pullRequestUuidV1") or "") or None
        evidence["analysis_date"] = match.get("analysisDate")
        if observed_sha.lower() != revision.lower():
            evidence["status"] = "unverified"
            evidence["reason"] = "analysis_revision_mismatch"
            return evidence

        gate_payload = get("/api/qualitygates/project_status", {"projectKey": project, "pullRequest": pr_key})
        ps = gate_payload.get("projectStatus") or {}
        if not isinstance(ps, dict):
            raise ValueError("Malformed projectStatus")
        gate = ps.get("status")
        evidence["gate"] = gate
        raw_conditions = ps.get("conditions")
        if isinstance(raw_conditions, list):
            evidence["conditions"] = [
                {
                    "metric": str(c.get("metricKey") or ""),
                    "status": str(c.get("status") or ""),
                    "actual": c.get("actualValue"),
                    "threshold": c.get("errorThreshold"),
                }
                for c in raw_conditions
                if isinstance(c, dict) and c.get("status") != "OK"
            ]

        issues_payload = get(
            "/api/issues/search",
            {"componentKeys": project, "pullRequest": pr_key, "resolved": "false", "ps": "20"},
        )
        raw_issues = issues_payload.get("issues")
        if isinstance(raw_issues, list):
            evidence["issues"] = [
                {
                    "key": str(i.get("key") or ""),
                    "rule": str(i.get("rule") or ""),
                    "severity": str(i.get("severity") or ""),
                    "component": str(i.get("component") or ""),
                    "line": i.get("line") if isinstance(i.get("line"), int) else None,
                    "message": str(i.get("message") or ""),
                }
                for i in raw_issues
                if isinstance(i, dict)
            ]

        if gate == "OK":
            evidence["status"] = "verified"
            evidence["reason"] = "exact_pr_revision_and_gate_confirmed"
        elif gate in ("ERROR", "WARN"):
            evidence["status"] = "failed"
            evidence["reason"] = "quality_gate_not_passed"
        else:
            evidence["status"] = "pending"
            evidence["reason"] = "quality_gate_pending"
        return evidence
    except (RuntimeError, ValueError) as exc:
        evidence["status"] = "unverified"
        evidence["reason"] = f"verification_unavailable:{type(exc).__name__}"
        return evidence


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate exact candidate SonarQube revision after CI analysis.")
    parser.add_argument("--project", required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--ce-task-id")
    parser.add_argument("--pull-request")
    parser.add_argument("--branch")
    args = parser.parse_args()
    if bool(args.ce_task_id) == bool(args.pull_request):
        parser.error("Provide exactly one of --ce-task-id or --pull-request")
    if args.pull_request:
        result = verify_pr_candidate(args.project, args.pull_request, args.revision)
    else:
        result = verify_candidate(args.project, args.revision, ce_task_id=args.ce_task_id, branch=args.branch)
    print(json.dumps(result, indent=2))
    return 0 if result["status"] == "verified" else 1


if __name__ == "__main__":
    raise SystemExit(main())
