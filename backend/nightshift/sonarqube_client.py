"""Read-only SonarQube Cloud API client for CORTEX Night Shift agents.

Fetches live quality-gate status, failing conditions, open issues, and
pull-request-scoped analyses for the configured project key so Omega agents
and the Morning Report act on real SonarQube results.

Never interprets unavailable, errored, or malformed API responses as zero
issues or a passing quality gate.
"""

from __future__ import annotations

import os
from typing import Any, Callable, Dict, List, Optional

import requests

DEFAULT_HOST = "https://sonarcloud.io"
DEFAULT_PROJECT_KEY = "GaneshNair007_cortex-nightshift-crew"


def _extract_issue(item: Dict[str, Any], project_key: str) -> Dict[str, Any]:
    return {
        "key": str(item.get("key") or ""),
        "project": str(item.get("project") or project_key),
        "severity": str(item.get("severity") or "INFO"),
        "type": str(item.get("type") or "CODE_SMELL"),
        "rule": str(item.get("rule") or ""),
        "component": str(item.get("component") or ""),
        "line": item.get("line") if isinstance(item.get("line"), int) else None,
        "message": str(item.get("message") or ""),
    }


def _extract_failing_conditions(project_status: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = project_status.get("conditions")
    if not isinstance(raw, list):
        return []
    return [
        {
            "metric": str(c.get("metricKey") or ""),
            "status": str(c.get("status") or ""),
            "actual": c.get("actualValue"),
            "threshold": c.get("errorThreshold"),
        }
        for c in raw
        if isinstance(c, dict) and c.get("status") != "OK"
    ]


def fetch_sonar_status(
    project_key: str | None = None,
    host_url: str | None = None,
    timeout: int = 10,
    pull_request: str | None = None,
    page_size: int = 20,
    request_fn: Optional[Callable[..., Any]] = None,
) -> Dict[str, Any]:
    """Query SonarQube Cloud quality gate and open issues safely (fail-closed)."""
    get_fn = request_fn or requests.get
    host = (host_url or os.getenv("SONAR_HOST_URL") or DEFAULT_HOST).rstrip("/")
    key = (project_key or os.getenv("SONAR_PROJECT_KEY") or DEFAULT_PROJECT_KEY).strip()
    token = os.getenv("SONAR_TOKEN", "").strip()
    headers = {"Authorization": f"Bearer {token}"} if token else {}

    result: Dict[str, Any] = {
        "project_key": key,
        "host_url": host,
        "pull_request": str(pull_request) if pull_request else None,
        "available": False,
        "quality_gate": "UNKNOWN",
        "conditions": [],
        "open_issues": None,
        "top_issues": [],
        "error": None,
    }

    gate_params: Dict[str, Any] = {"projectKey": key}
    issue_params: Dict[str, Any] = {
        "componentKeys": key,
        "resolved": "false",
        "ps": max(1, min(page_size, 100)),
    }
    if pull_request:
        gate_params["pullRequest"] = str(pull_request)
        issue_params["pullRequest"] = str(pull_request)

    try:
        gate_resp = get_fn(
            f"{host}/api/qualitygates/project_status",
            params=gate_params,
            headers=headers,
            timeout=timeout,
        )
        gate_ok = False
        if gate_resp.ok:
            data = gate_resp.json()
            ps = data.get("projectStatus") if isinstance(data, dict) else None
            if isinstance(ps, dict) and isinstance(ps.get("status"), str) and ps["status"].strip():
                result["quality_gate"] = ps["status"].strip()
                result["conditions"] = _extract_failing_conditions(ps)
                gate_ok = True
            else:
                result["error"] = "quality_gate_malformed_response"
        else:
            result["error"] = f"quality_gate_http_{gate_resp.status_code}"

        issues_resp = get_fn(
            f"{host}/api/issues/search",
            params=issue_params,
            headers=headers,
            timeout=timeout,
        )
        issues_ok = False
        if issues_resp.ok:
            idata = issues_resp.json()
            raw_issues = idata.get("issues") if isinstance(idata, dict) else None
            raw_total = (
                idata.get("paging", {}).get("total")
                if isinstance(idata, dict) and isinstance(idata.get("paging"), dict)
                else None
            )
            if raw_total is None and isinstance(idata, dict):
                raw_total = idata.get("total")
            if (
                isinstance(raw_issues, list)
                and isinstance(raw_total, int)
                and not isinstance(raw_total, bool)
                and raw_total >= len(raw_issues)
                and not (raw_total > 0 and not raw_issues)
            ):
                result["open_issues"] = raw_total
                result["top_issues"] = [
                    _extract_issue(issue, key)
                    for issue in raw_issues[:page_size]
                    if isinstance(issue, dict)
                ]
                issues_ok = True
            else:
                result["error"] = result["error"] or "issues_malformed_response"
        else:
            result["error"] = result["error"] or f"issues_http_{issues_resp.status_code}"

        result["available"] = bool(gate_ok and issues_ok)
    except Exception as exc:
        result["error"] = f"{type(exc).__name__}: {exc}"
        result["available"] = False

    return result


def fetch_pr_sonar_status(
    pr_number: str | int,
    expected_sha: Optional[str] = None,
    project_key: str | None = None,
    host_url: str | None = None,
    timeout: int = 15,
    request_fn: Optional[Callable[..., Any]] = None,
) -> Dict[str, Any]:
    """Fetch PR-scoped SonarQube Cloud analysis and verify commit SHA if supplied."""
    get_fn = request_fn or requests.get
    host = (host_url or os.getenv("SONAR_HOST_URL") or DEFAULT_HOST).rstrip("/")
    key = (project_key or os.getenv("SONAR_PROJECT_KEY") or DEFAULT_PROJECT_KEY).strip()
    token = os.getenv("SONAR_TOKEN", "").strip()
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    pr_key = str(pr_number).strip()

    try:
        pr_resp = get_fn(
            f"{host}/api/project_pull_requests/list",
            params={"project": key},
            headers=headers,
            timeout=timeout,
        )
        if not pr_resp.ok:
            return {
                "project_key": key,
                "pull_request": pr_key,
                "available": False,
                "status": "unavailable",
                "quality_gate": "UNKNOWN",
                "observed_sha": None,
                "analysis_id": None,
                "error": f"pr_list_http_{pr_resp.status_code}",
            }
        data = pr_resp.json()
        prs = data.get("pullRequests") if isinstance(data, dict) else None
        if not isinstance(prs, list):
            return {
                "project_key": key,
                "pull_request": pr_key,
                "available": False,
                "status": "unavailable",
                "quality_gate": "UNKNOWN",
                "observed_sha": None,
                "analysis_id": None,
                "error": "pr_list_malformed",
            }
        match = next((p for p in prs if isinstance(p, dict) and str(p.get("key")) == pr_key), None)
        if not match:
            return {
                "project_key": key,
                "pull_request": pr_key,
                "available": True,
                "status": "pending",
                "quality_gate": "UNKNOWN",
                "observed_sha": None,
                "analysis_id": None,
                "error": "pr_analysis_not_found",
            }

        observed_sha = str((match.get("commit") or {}).get("sha") or "")
        analysis_id = str(match.get("pullRequestId") or match.get("pullRequestUuidV1") or "") or None
        if expected_sha and observed_sha.lower() != expected_sha.lower():
            return {
                "project_key": key,
                "pull_request": pr_key,
                "available": True,
                "status": "sha_mismatch",
                "quality_gate": "UNKNOWN",
                "observed_sha": observed_sha or None,
                "expected_sha": expected_sha,
                "analysis_id": analysis_id,
                "error": "analysis_revision_mismatch",
            }

        details = fetch_sonar_status(
            project_key=key,
            host_url=host,
            timeout=timeout,
            pull_request=pr_key,
            request_fn=request_fn,
        )
        gate = details["quality_gate"]
        if not details["available"]:
            status = "unavailable"
        elif gate == "OK":
            status = "passed"
        elif gate in ("ERROR", "WARN"):
            status = "failed"
        else:
            status = "pending"
        return {
            **details,
            "status": status,
            "observed_sha": observed_sha or None,
            "expected_sha": expected_sha,
            "analysis_id": analysis_id,
            "analysis_date": match.get("analysisDate"),
            "pr_url": match.get("url"),
        }
    except Exception as exc:
        return {
            "project_key": key,
            "pull_request": pr_key,
            "available": False,
            "status": "unavailable",
            "quality_gate": "UNKNOWN",
            "observed_sha": None,
            "analysis_id": None,
            "error": f"{type(exc).__name__}: {exc}",
        }
