---
description: Test or audit the guard. Dry-run a command, path or URL against the policy, or have the auditor review recent asks, blocks and tripwires.
argument-hint: [command to test | audit]
---

Request: $ARGUMENTS

- If it is a command, path or URL, dry-run it: `optrix guard test Bash "<command>"` (WebFetch for URLs, Write for file paths; add `--agent <helper>` to test a helper's lane). Explain the decision and the rule in one or two sentences.
- If it says audit, or is empty, call the auditor to review `.optrix/policy.json` and the last 7 days of the log, then present its recommendations. Policy edits belong to the user: show the JSON to add, do not write it. Loosening rules only take effect after the user runs `optrix trust` in their own terminal.
