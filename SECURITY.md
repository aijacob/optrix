# Security

## Reporting a vulnerability

Email aijacob@oldport.ae with "OPTRIX security" in the subject, or open a private security advisory on GitHub. Please include the command or tool call that got past the guard and the OPTRIX version (`optrix --version`). You will get a reply within 72 hours.

## What the guard is

A deterministic policy check that runs as a Claude Code `PreToolUse` hook before every tool call, by the main session and by every helper. It returns `deny`, `ask` (Claude Code then asks you) or nothing. No model takes part in the decision.

Layers, in the order they apply:

1. **Rules** over the command, path or URL. Shell commands are judged as written and in normalised forms: quotes and escapes removed, `$(echo x)` and `${IFS}` resolved, `bash -c`, `sh -c`, `eval`, `sudo` and `powershell -Command` unwrapped, and each command in a chain judged on its own.
2. **Protected paths**, for file tools and for shell commands that write (redirects, `tee`, `sed -i`, `cp`, `mv`, `rm`, PowerShell `Set-Content` and similar).
3. **Secrets**: known key formats are blocked in source files, URLs and searches, asked about in shell commands and `.env` files, and redacted from the log.
4. **Lanes**: each helper's allowed write locations and shell mode, checked against the `agent_type` Claude Code reports for the call.
5. **Taint**: after the tripwire finds prompt-injection phrases in web or connected-app output, `ask` decisions on outward actions and protected files become `deny` for that session.
6. **Budgets** on tool and web calls per session.

## Trust and locking

- **Locked rules** cannot be disabled or weakened from `.optrix/policy.json`. A human can lift one for a single shell session with `OPTRIX_UNLOCK=<rule-id>` set before starting Claude Code. Helpers are blocked from setting `OPTRIX_*` variables.
- **Loosening needs trust.** A project policy's tightening rules apply at once. Its loosening parts (disabled rules, allow rules, weaker decisions, higher budgets) apply only when the file's SHA-256 matches the hash you recorded with `optrix trust`. The trust store lives in `~/.optrix/`, outside every project. Helpers are blocked from reading or writing it, and `optrix trust` refuses to run when it detects it is inside Claude Code.

## Integrity

- `integrity.json` lists the SHA-256 of every hook and library file in the release. `optrix verify` and `optrix doctor` compare the installed package, and any vendored `.optrix/runtime/`, against it.
- The log (`.optrix/ledger/sessions/*.jsonl`) is append-only and hash-chained: each entry contains the hash of the previous entry and of itself. A short file lock keeps the chain linear when helpers run in parallel. `optrix verify` reports edited, deleted or reordered entries.
- Improvement test reports are HMAC-signed with a random key in `~/.optrix/key`, and pinned to the SHA-256 of the tested candidate. A forged report, or a candidate edited after testing, cannot be applied.

## Known limits

Be clear-eyed about what a hook-based guard can and cannot do.

- **It is not a sandbox.** A helper with a full shell (builder, analyst, operator) can run arbitrary programs. A program that builds a dangerous command at run time (for example by concatenating strings inside a Python or Node script) is not visible to a regex check of the command line. Use Claude Code's permission settings and sandbox mode for a hard boundary; OPTRIX is the second layer.
- **The tripwire is a phrase list, not a classifier.** It catches common injection patterns and will miss novel or obfuscated ones. It scans web and connected-app results, not files in your repository.
- **Lanes rely on Claude Code reporting which helper made a call.** Calls made by the main session are judged by the rules but not by a lane.
- **Local trust is local.** Anyone with your user account can edit `~/.optrix/` or the installed package. `optrix verify` detects changes to guard code against the release manifest; it cannot stop a person who also replaces the manifest.
- **Budgets count calls, not tokens or money.**
