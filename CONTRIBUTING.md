# Trunk-based development

Keep `main` deployable. Open one pull request per change and squash-merge after tests and the SonarQube quality gate pass.

## Branches

- Start from updated `main`. Use `feat/<slug>`, `fix/<slug>`, `chore/<slug>`, `docs/<slug>` or `demo/<slug>`.
- Aim for less than a week. Split longer changes or rebase your own branch on main daily.
- GitHub automatically deletes eligible head branches after merge. Verify the PR was merged before cleaning up local branches.
- Keep demo and evidence branches out of main. Preserve evidence before deleting temporary branches.

## Releases

Use a `feat:` or `fix:` prefix for release-worthy squash titles. The release workflow tags those commits and standard PR merge commits on main as `vYYYY.MM.DD-<short-sha>`.
