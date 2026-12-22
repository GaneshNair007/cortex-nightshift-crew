"""Persistent issue memory and risk-based autonomy classifier for Night Shift.

Ensures overnight runs do progressive, deduplicated work across cycles instead of
repeatedly re-auditing the same finding, and enforces risk-tiered autonomy:
- LOW: docs, dead script refs, unused imports -> auto-fix & verify
- MEDIUM: missing tests, minor code smells -> verify & draft PR
- HIGH: auth, dependencies, CI/workflows, Docker -> require human approval
- CRITICAL: secrets, .env, payment/policy logic -> block & alert
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Any, Dict, List, Optional


class RiskLevel(str, Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class IssueStatus(str, Enum):
    DISCOVERED = "discovered"
    TRIAGED = "triaged"
    FIXING = "fixing"
    VERIFIED = "verified"
    BLOCKED = "blocked"
    DEFERRED = "deferred"
    ESCALATED = "escalated"


_CRITICAL_KEYWORDS = (".env", "secret", "credential", "private_key", "payment", "billing", "policies.py")
_HIGH_PREFIXES = (".github/", "backend/security/", "backend/cortex/")
_HIGH_KEYWORDS = ("auth", "dockerfile", "package-lock.json", "requirements", "sonar-project.properties", "render.yaml")
_LOW_EXTENSIONS = (".md", ".rst", ".txt")
_LOW_KEYWORDS = ("unused", "lint:console", "documentation", "readme", "formatting", "dead script")


def issue_fingerprint(issue: Dict[str, Any]) -> str:
    """Return a stable deterministic ID for a discovered issue."""
    rule = str(issue.get("rule", "")).strip().lower()
    component = str(issue.get("component", "")).strip().replace("\\", "/").lower()
    line = str(issue.get("line") or "")
    digest = hashlib.sha256(f"{rule}:{component}:{line}".encode("utf-8")).hexdigest()[:12]
    return f"NSI-{digest}"


def classify_issue_risk(issue: Dict[str, Any]) -> Dict[str, Any]:
    """Classify an issue into LOW/MEDIUM/HIGH/CRITICAL with deterministic policy action."""
    component = str(issue.get("component", "")).replace("\\", "/").lower()
    rel = component.split(":")[-1]
    rule = str(issue.get("rule", "")).lower()
    message = str(issue.get("message", "")).lower()
    haystack = f"{rel} {rule} {message}"

    if any(k in haystack for k in _CRITICAL_KEYWORDS):
        return {
            "risk": RiskLevel.CRITICAL.value,
            "policy_action": "block_and_alert",
            "auto_fix_allowed": False,
            "reason": "Touches secrets, credentials, payment, or core policy invariants.",
        }

    if any(rel.startswith(p) for p in _HIGH_PREFIXES) or any(k in haystack for k in _HIGH_KEYWORDS):
        return {
            "risk": RiskLevel.HIGH.value,
            "policy_action": "require_approval",
            "auto_fix_allowed": False,
            "reason": "Touches auth, CI workflows, Docker, dependencies, or quality-gate config.",
        }

    if rel.endswith(_LOW_EXTENSIONS) or any(k in haystack for k in _LOW_KEYWORDS):
        return {
            "risk": RiskLevel.LOW.value,
            "policy_action": "auto_fix_and_verify",
            "auto_fix_allowed": True,
            "reason": "Documentation, unused-code, or low-blast-radius maintenance item.",
        }

    return {
        "risk": RiskLevel.MEDIUM.value,
        "policy_action": "draft_pr",
        "auto_fix_allowed": True,
        "reason": "Code quality, test, or non-critical bug eligible for verified draft PR.",
    }


@dataclass
class IssueRecord:
    id: str
    rule: str
    component: str
    message: str
    risk: str
    policy_action: str
    status: str = IssueStatus.DISCOVERED.value
    attempts: int = 0
    line: Optional[int] = None
    last_error: str = ""
    branch: str = ""
    updated_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class IssueMemoryLedger:
    """Atomic JSON store tracking unique issue lifecycles across Night Shift cycles."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.records: Dict[str, IssueRecord] = {}
        self.load()

    def load(self) -> None:
        if not self.path.exists():
            self.records = {}
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            self.records = {}
            return
        items = raw.get("issues", {}) if isinstance(raw, dict) else {}
        self.records = {
            k: IssueRecord(**v) for k, v in items.items() if isinstance(v, dict) and "id" in v
        }

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        payload = {
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "summary": self.summary(),
            "issues": {k: asdict(v) for k, v in self.records.items()},
        }
        tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        tmp.replace(self.path)

    def register(self, issue: Dict[str, Any]) -> IssueRecord:
        fp = issue_fingerprint(issue)
        if fp in self.records:
            return self.records[fp]
        risk_info = classify_issue_risk(issue)
        rec = IssueRecord(
            id=fp,
            rule=str(issue.get("rule", "")).strip(),
            component=str(issue.get("component", "")).strip(),
            message=str(issue.get("message", "")).strip(),
            line=issue.get("line") if isinstance(issue.get("line"), int) else None,
            risk=risk_info["risk"],
            policy_action=risk_info["policy_action"],
            status=IssueStatus.TRIAGED.value,
        )
        self.records[fp] = rec
        self.save()
        return rec

    def should_process(self, issue_id: str) -> bool:
        rec = self.records.get(issue_id)
        if not rec:
            return True
        return rec.status not in {
            IssueStatus.VERIFIED.value,
            IssueStatus.BLOCKED.value,
            IssueStatus.DEFERRED.value,
        }

    def transition(
        self,
        issue_id: str,
        status: IssueStatus,
        *,
        attempts: Optional[int] = None,
        last_error: Optional[str] = None,
        branch: Optional[str] = None,
    ) -> IssueRecord:
        rec = self.records[issue_id]
        rec.status = status.value
        if attempts is not None:
            rec.attempts = attempts
        if last_error is not None:
            rec.last_error = last_error[:1000]
        if branch is not None:
            rec.branch = branch
        rec.updated_at = datetime.now(timezone.utc).isoformat()
        self.save()
        return rec

    def summary(self) -> Dict[str, int]:
        counts: Dict[str, int] = {s.value: 0 for s in IssueStatus}
        for rec in self.records.values():
            counts[rec.status] = counts.get(rec.status, 0) + 1
        counts["total_unique"] = len(self.records)
        return counts
