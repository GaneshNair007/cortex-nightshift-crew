"""Tracked symlink defence: an approved path may not resolve outside the worktree."""
from pathlib import Path
from backend.nightshift.remediation_loop import remediate_sonar_issue


def test_symlink_in_checkout_is_rejected_before_tirion(tmp_path: Path, monkeypatch):
    external = tmp_path / "outside"
    external.mkdir()
    called = []
    orig_is_symlink = Path.is_symlink
    simulated_symlinks: set[Path] = set()

    def cmd(cmd, cwd):
        if cmd[:3] == ["git", "worktree", "add"]:
            workspace = Path(cmd[-2]) if cmd[-1] == "HEAD" else Path(cmd[-1])
            target = workspace / "README.md"
            try:
                target.symlink_to(external, target_is_directory=True)
            except OSError as exc:
                if getattr(exc, "winerror", None) != 1314:
                    raise
                target.write_text("simulated symlink target", encoding="utf-8")
                simulated_symlinks.add(target)
                monkeypatch.setattr(
                    Path,
                    "is_symlink",
                    lambda self: True if self in simulated_symlinks else orig_is_symlink(self),
                )
        return 0, ""
    def tirion(prompt, cwd=None):
        called.append(True)
        return {"status": "ok", "executed": True}
    result = remediate_sonar_issue(
        {"rule": "docs:S1", "component": "project:README.md", "message": "stale docs"},
        repo_root=tmp_path, cmd_runner=cmd, tirion_runner=tirion,
    )
    assert result["status"] == "blocked_symlink_or_outside_target"
    assert not called
