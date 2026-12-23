"""Source-scoped secret scanning with synthetic files only."""
from pathlib import Path
from backend.nightshift.scan_workspace import scan_candidate


def test_clean_candidate_is_accepted(tmp_path: Path):
    f = tmp_path / "README.md"
    f.write_text("Updated documentation for a safe command.")
    assert scan_candidate(f) == 0


def test_secret_like_candidate_is_blocked(tmp_path: Path):
    f = tmp_path / "config.txt"
    f.write_text("github_token = \"ghp_" + "AbCdEf1234567890GhIjKlMn" + "\"")
    assert scan_candidate(f) == 1


def test_missing_or_symlink_target_fails_closed(tmp_path: Path, monkeypatch):
    missing = tmp_path / "missing.md"
    assert scan_candidate(missing) == 2
    f = tmp_path / "source.md"
    f.write_text("clean", encoding="utf-8")
    link = tmp_path / "link.md"
    try:
        link.symlink_to(f)
    except OSError as exc:
        if getattr(exc, "winerror", None) != 1314:
            raise
        link.write_text("clean", encoding="utf-8")
        orig_is_symlink = Path.is_symlink
        monkeypatch.setattr(
            Path,
            "is_symlink",
            lambda self: True if (self == link or self == link.absolute()) else orig_is_symlink(self),
        )
    assert scan_candidate(link) == 2


def test_cli_main_pass_and_fail(tmp_path: Path, monkeypatch, capsys):
    from backend.nightshift import scan_workspace

    clean = tmp_path / "ok.md"
    clean.write_text("safe text")
    monkeypatch.setattr("sys.argv", ["scan_workspace", str(clean)])
    assert scan_workspace.main() == 0
    assert "candidate_secret_scan=PASS" in capsys.readouterr().out

    bad = tmp_path / "bad.txt"
    bad.write_text("token = \"ghp_" + "AbCdEf1234567890GhIjKlMn" + "\"")
    monkeypatch.setattr("sys.argv", ["scan_workspace", str(bad)])
    assert scan_workspace.main() == 1
    assert "candidate_secret_scan=FAIL" in capsys.readouterr().out
