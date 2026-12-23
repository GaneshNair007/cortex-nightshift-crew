\"\"\"Disposable Scenario B proof file: intentionally triggers SonarCloud gate failure.

NEVER merge this branch into main. Used solely to verify that failing SonarQube
checks and GitHub branch protection block merging.
\"\"\"


def evaluate_gate_demo(flag: bool) -> str:
    if flag:
        return "same"
    else:
        return "same"
