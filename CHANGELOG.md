# Changelog

## Unreleased

- Published on npm as `@aijacob/optrix` (npm refused the plain `optrix` name as too close to an existing package). Run it with `npx @aijacob/optrix`; the guard treats `npx @aijacob/optrix ...` the same as `optrix ...`.

## 0.1.0 (2026-12-12)

First release of OPTRIX: Orchestrated Planning, Task Routing, Review, Intelligence & eXecution.

- Twelve least-privilege helpers in four divisions (build, execute, grow, assure), an orchestrator protocol skill, and eight slash commands: run, plan, resume, status, review, improve, guard, crew.
- Guard hooks: locked rules, ask rules, budgets, helper lanes, command normalisation against quoting and wrapper tricks, shell-write protection for guard files, secret detection for files, URLs and commands.
- Prompt-injection tripwire on web and connected-app results; a hit hardens the session.
- Policy trust: loosening a project policy needs `optrix trust` from your own terminal; edits revoke trust.
- Hash-chained, file-locked log; `optrix verify` checks the log and the guard code against `integrity.json`.
- Improvements: evidence, one candidate change, tests through Claude Code, signed and hash-pinned reports, apply with sign-off, rollback.
- HTML report with the OPTRIX wordmark, `doctor`, GitHub Action, vendored install for use without the plugin.
