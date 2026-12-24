"""Clean-room secret scanner for CORTEX Night Shift Crew."""

from __future__ import annotations

import argparse
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Sequence

IGNORED_DIRS: frozenset[str] = frozenset(
    {
        ".git",
        "node_modules",
        ".venv",
        "venv",
        "__pycache__",
        ".pytest_cache",
        "runs",
        ".nightshift",
        "state",
        ".omega",
        "coverage",
        "htmlcov",
        "dist",
        "build",
        ".wrangler",
        ".wrangler-dry-run",
        ".mypy_cache",
        ".ruff_cache",
    }
)

IGNORED_FILES: frozenset[str] = frozenset(
    {
        ".env.example",
        ".env.sample",
        ".env.template",
        "package-lock.json",
    }
)

BINARY_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".ico",
        ".pdf",
        ".zip",
        ".gz",
        ".tar",
        ".whl",
        ".exe",
        ".dll",
        ".so",
        ".dylib",
        ".pyc",
        ".pyo",
        ".db",
        ".sqlite",
        ".woff",
        ".woff2",
        ".ttf",
    }
)

PLACEHOLDER_MARKERS: tuple[str, ...] = (
    "your-",
    "example",
    "placeholder",
    "changeme",
    "dummy",
    "super-secret-",
    "redacted",
    "***",
    "<",
)


@dataclass(frozen=True)
class SecretRule:
    rule_id: str
    pattern: re.Pattern[str]
    capture_group: int = 0
    check_placeholder: bool = False


SECRET_RULES: tuple[SecretRule, ...] = (
    SecretRule("aws_access_key", re.compile(r"AKIA[0-9A-Z]{16}")),
    SecretRule(
        "github_pat",
        re.compile(r"(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})"),
    ),
    SecretRule("openai_or_api_sk", re.compile(r"sk-(?:proj-)?[A-Za-z0-9_-]{20,}")),
    SecretRule("sonarqube_token", re.compile(r"sq[pu]_[A-Za-z0-9]{20,}")),
    SecretRule("google_api_key", re.compile(r"AIza[0-9A-Za-z_-]{35}")),
    SecretRule(
        "private_key",
        re.compile(r"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----"),
    ),
    SecretRule("slack_token", re.compile(r"xox[baprs]-[A-Za-z0-9-]{10,}")),
    SecretRule(
        "generic_secret_assignment",
        re.compile(
            r"""(?i)(?:api[_-]?key|secret|token|password|bearer)\s*[:=]\s*["']([A-Za-z0-9_./+=-]{20,})["']"""
        ),
        capture_group=1,
        check_placeholder=True,
    ),
)


@dataclass(frozen=True)
class SecretFinding:
    path: Path
    line_number: int
    rule_id: str
    redacted: str


def redact_secret(value: str) -> str:
    """Redact matched secret text so raw credentials never appear in output."""
    if "PRIVATE KEY" in value:
        return "***PRIVATE_KEY***"
    if len(value) >= 12:
        return f"{value[:4]}***{value[-4:]}"
    return "***"


def _is_placeholder(value: str) -> bool:
    lowered = value.lower()
    return any(marker in lowered for marker in PLACEHOLDER_MARKERS)


def _is_binary_file(path: Path) -> bool:
    if path.suffix.lower() in BINARY_EXTENSIONS:
        return True
    try:
        with path.open("rb") as handle:
            chunk = handle.read(8192)
        return b"\x00" in chunk
    except OSError:
        return True


def _iter_target_files(paths: Sequence[Path]) -> Iterable[Path]:
    for root in paths:
        if root.is_file():
            if root.name not in IGNORED_FILES and not _is_binary_file(root):
                yield root
            continue
        if not root.is_dir():
            continue
        boundary = root.resolve()
        candidates: list[Path] = []
        for directory, subdirectories, files in os.walk(root, followlinks=False):
            parent = Path(directory)
            subdirectories[:] = [
                name
                for name in subdirectories
                if name not in IGNORED_DIRS
                and not (parent / name).is_symlink()
                and (parent / name).resolve().is_relative_to(boundary)
            ]
            for name in files:
                if name in IGNORED_FILES or name in IGNORED_DIRS:
                    continue
                item = parent / name
                if (
                    not item.is_symlink()
                    and item.resolve().is_relative_to(boundary)
                    and item.is_file()
                    and not _is_binary_file(item)
                ):
                    candidates.append(item)
        yield from sorted(candidates)


def scan_file(path: Path) -> list[SecretFinding]:
    """Scan a single UTF-8 text file for secret patterns."""
    try:
        content = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return []

    findings: list[SecretFinding] = []
    for line_no, line in enumerate(content.splitlines(), start=1):
        for rule in SECRET_RULES:
            for match in rule.pattern.finditer(line):
                matched_value = match.group(rule.capture_group)
                if rule.check_placeholder and _is_placeholder(matched_value):
                    continue
                findings.append(
                    SecretFinding(
                        path=path,
                        line_number=line_no,
                        rule_id=rule.rule_id,
                        redacted=redact_secret(matched_value),
                    )
                )
    return findings


def scan_paths(paths: Sequence[Path]) -> tuple[list[SecretFinding], int]:
    """Scan all non-ignored files under the provided paths."""
    findings: list[SecretFinding] = []
    scanned_count = 0
    for file_path in _iter_target_files(paths):
        scanned_count += 1
        findings.extend(scan_file(file_path))
    return findings, scanned_count


def main(argv: Sequence[str] | None = None, *, workspace: Path | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m backend.scripts.scan_secrets",
        description="Scan repository files for accidental secrets or credentials.",
    )
    parser.add_argument(
        "paths",
        nargs="*",
        help="Files or directories to scan (defaults to current working directory).",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)

    root = (workspace or Path.cwd()).resolve()
    target_paths = [(root / name).resolve() for name in args.paths] or [root]
    if any(not target.is_relative_to(root) for target in target_paths):
        print("scan_secrets error: outside workspace", file=sys.stderr)
        return 2
    for target in target_paths:
        if not target.exists():
            print(f"scan_secrets error: path does not exist: {target}", file=sys.stderr)
            return 2

    findings, scanned_count = scan_paths(target_paths)
    if findings:
        for finding in findings:
            print(
                f"{finding.path}:{finding.line_number} [{finding.rule_id}] {finding.redacted}",
                file=sys.stderr,
            )
        print(
            f"Secret scan failed: {len(findings)} finding(s) across {scanned_count} file(s).",
            file=sys.stderr,
        )
        return 1

    print(f"Secret scan passed: 0 findings across {scanned_count} file(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
