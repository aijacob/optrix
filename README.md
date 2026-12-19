<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/optrix-wordmark-dark.svg">
    <img src="assets/optrix-wordmark.svg" alt="OPTRIX" width="360">
  </picture>
</p>

<p align="center"><b>Orchestrated Planning, Task Routing, Review, Intelligence &amp; eXecution</b></p>

<p align="center">Give Claude Code one goal. OPTRIX plans it, routes each task to the right helper, runs independent tasks in parallel, has a separate reviewer check the result, and stops for your OK before anything risky. Twelve least-privilege helpers, a guard written in code instead of a prompt, a tamper-evident log, and self-improvement that has to pass tests and your sign-off.</p>

<p align="center">
<a href="#install">Install</a> ·
<a href="#what-happens-when-you-give-it-a-goal">How it works</a> ·
<a href="#the-helpers">Helpers</a> ·
<a href="#the-guard">Guard</a> ·
<a href="#security-model">Security</a> ·
<a href="#improve-self-improvement-with-proof">Improve</a> ·
<a href="#cli">CLI</a>
</p>

---

## Why

"12-agent AI army" setups look great in a diagram. In practice the "Guardian" is a prompt asking the model to be careful, "Memory" is nothing, the "Critic" marks its own homework, "self-improving" means it edits its own instructions with no test, and every agent holds every tool.

OPTRIX keeps the idea and makes it hold up:

| | Typical multi-agent setup | OPTRIX |
| --- | --- | --- |
| Control | A "master agent" (which Claude Code subagents cannot be: they cannot start other subagents) | Your main session follows a written protocol: plan, route, execute in waves, review, close out |
| Permissions | Every agent has every tool | Each helper has only the tools its job needs, **and** a lane the guard enforces: where it may write, whether it may use a shell |
| Safety | A Guardian prompt | **Deterministic hooks** on every tool call. Locked rules no project can switch off. A prompt-injection tripwire. Policy changes that loosen the guard need *you* to approve them from your own terminal |
| Memory | Implied | A plain-Markdown logbook. Open runs and recent lessons load into every new session |
| Review | The agent checks itself | A **reviewer** that cannot edit anything, reruns the tests itself, and needs evidence per pass criterion |
| Parallel work | Claimed | A validated **task graph**; independent tasks run in the same wave |
| Self-improvement | Edits itself | Proposes one change, proves it on tests against the current version, signs the result, and waits for your approval. One-command rollback |
| Trading | Screenshots of P&amp;L | Research, backtests with fees and slippage, paper trading. Live order endpoints are blocked |
| Outreach | "Sends emails and books calls" | Drafts go to an **outbox**. Nothing leaves until you send it |
| Numbers | +2.1M views | The report counts only what the log recorded |

## Install

**As a Claude Code plugin.** In Claude Code:

```
/plugin marketplace add aijacob/optrix
/plugin install optrix@optrix
```

Then, in any project:

```
/optrix:run Build a pricing page, research three competitors' pricing first, and draft the launch post
```

The first run creates a `.optrix/` folder in the project. That switches the guard on for that project only. Everywhere else the plugin stays dormant.

**Without the plugin.** Copy the helpers, skill, commands and guard into one project:

```bash
npx github:aijacob/optrix init --vendor
```

macOS, Linux and Windows (Claude Code runs hooks through Git Bash on Windows). Node 18+. Zero dependencies.

## What happens when you give it a goal

```
/optrix:run "<goal>"
    |
 1 OPEN      optrix new             -> .optrix/runs/<id>/  goal.md, plan.json, tasks/, outbox/
 2 PLAN      planner writes the task graph; optrix check validates it and prints the waves
             (you approve first if it is big, spends money, or acts on the outside world)
 3 ROUTE     wave 1 runs in parallel -> wave 2 -> ...   every helper ends with a REPORT block
 4 EXECUTE   failed: one retry, then re-plan or ask you.  blocked by the guard: never worked around
 5 REVIEW    reviewer checks every pass criterion with its own evidence -> review.md
             blockers become fix tasks; two review rounds at most
 6 CLOSE     memory records lessons; run closed with a verdict;
             you get the result, the outbox and the files
```

Small goals skip the planner: one helper, then the reviewer if code changed or anything is outward.

A run is a folder of plain files. Read it, diff it, commit it, or pick it up tomorrow with `/optrix:resume`.

### Commands

| Command | What it does |
| --- | --- |
| `/optrix:run <goal>` | The whole loop: plan, route, execute, review, close out |
| `/optrix:plan <goal>` | Plan only. Shows the waves, owners and pass criteria, executes nothing |
| `/optrix:resume [run]` | Continue an open run where it stopped, in this session or a new one |
| `/optrix:status` | Open runs, what is ready, outbox, guard activity, pending improvements |
| `/optrix:review [run]` | Independent review, lessons, verdict, HTML report |
| `/optrix:improve [helper]` | Propose and prove an upgrade to one helper; you decide whether to apply it |
| `/optrix:guard [cmd \| audit]` | Dry-run anything against the guard, or audit recent asks, blocks and tripwires |
| `/optrix:crew` | The twelve helpers, their lanes and versions, plus a health check |

## The helpers

| Division | Helper | Does | Tools | Lane the guard enforces |
| --- | --- | --- | --- | --- |
| **Build** | planner | Breaks the goal into a checked task graph | Read, Grep, Glob, Write, Edit | writes only `.optrix/runs/`, no shell |
| | builder | Writes, runs and tests code. Never reports done on a red build | + MultiEdit, Bash | project only, full shell |
| | researcher | Facts with a URL for every claim | Read, Grep, Glob, WebSearch, WebFetch | read-only, no shell |
| **Execute** | analyst | Market research, backtests with costs, paper trading. Never live | Read, Write, Edit, Bash, Web | writes `.optrix/runs/`, live orders blocked |
| | writer | Posts, scripts, captions in your voice. No invented proof | Read, Grep, Glob, Write, Edit | writes `.optrix/runs/`, no shell |
| | operator | Runs written, approved workflows and connected-app actions | All, including connectors | project only; outward actions ask you |
| **Grow** | marketer | Campaign plans, calendars, budgets with stop-loss rules | Read, Write, Edit, Web | writes `.optrix/runs/`, no shell |
| | sales | Sourced lead lists and outreach drafts. Never sends | Read, Write, Edit, Web | writes `.optrix/runs/`, no shell |
| **Assure** | memory | Keeps lessons and decisions short and useful | Read, Grep, Glob, Write, Edit | writes `.optrix/logbook/` only |
| | reviewer | Independent check with its own evidence | Read, Grep, Glob, Bash | read-only; shell limited to tests and inspection |
| | improver | Proposes and proves helper upgrades. Never applies them | Read, Write, Edit, Bash | writes improvements and test cases only; cannot apply |
| | auditor | Audits the guard policy and the log | Read, Grep, Glob | read-only, no shell |

Need only code and research? `optrix init --divisions build`. Assure always stays on.

## The guard

Four hooks, plain JavaScript, no model in the loop:

- **`guard.mjs` (before every tool call)** judges the call against the policy and the helper's lane, then logs it.
- **`tripwire.mjs` (after web and connected-app results)** looks for prompt-injection text and, on a hit, makes the session stricter.
- **`session-start.mjs`** briefs each new session: open runs, recent lessons, trust state.
- **`job-done.mjs`** logs each finished helper job.

| | Examples |
| --- | --- |
| **Blocked, locked** (no project can switch these off) | `rm -rf /`, `~` or `.`; force push, mirror push or deleting remote branches; `curl \| sh`, `iex (iwr ...)`, base64-decoded or `-EncodedCommand` code; `dd of=/dev/...`, `mkfs`, `chmod 777`; reading `~/.ssh`, `~/.aws` and similar; live order endpoints (Alpaca, Binance, Coinbase, Kraken, Bybit, KuCoin, IBKR); helpers running `optrix trust`, touching the trust store or setting `OPTRIX_*` variables |
| **Blocked** | Writing to `.git/`, the log or the guard runtime; a real API key or private key in a source file; a secret inside a URL or web search |
| **Asks you** | `git push`; publishing (npm, GitHub releases, Docker, PyPI, crates); deploys (Vercel, Netlify, Firebase, Wrangler, Fly, Terraform, Pulumi, kubectl, Helm, AWS, GCP, Azure); `git reset --hard`; recursive deletes; uploads and outbound POSTs (`curl -d`, `scp`, `rsync host:`, `aws s3 cp`); dumping env vars; global installs; cron jobs and shell profile edits; destructive SQL; editing guard, helper, CI or MCP config (by any tool, including shell redirects); reading `.env` or key files; possible hard-coded passwords; and any connected-app tool that sends, posts, publishes, shares, pays, launches, boosts or deletes (`mcp__Gmail__send_message`, `mcp__Meta_Ads__ads_create_campaign`, ...) |
| **Asks you** | After 600 tool calls or 80 web calls in one session |
| No opinion | Everything else. Claude Code's normal permissions apply |

Rules are checked against the command as written **and** normalised: quotes and escapes stripped (`g'i't`, `r\m`), `$(echo x)` and `${IFS}` resolved, wrappers unwrapped (`bash -c`, `sh -c`, `eval`, `sudo`, `powershell -Command`), and every command in a chain judged on its own.

If the guard itself errors (a broken policy file, say), it asks you. It never fails open silently.

### Your policy, with a trust step

```json
{
  "budgets": { "maxToolCallsPerSession": 400 },
  "disable": ["git-push"],
  "rules": [
    { "id": "no-prisma-reset", "tool": "Bash", "pattern": "prisma\\s+migrate\\s+reset", "decision": "deny", "reason": "Wipes the dev database." }
  ],
  "protectedPaths": { "deny": ["infra/prod/**"], "ask": ["migrations/**"] }
}
```

Put this in `.optrix/policy.json`. Anything that **tightens** the guard (new deny or ask rules, more protected paths, lower budgets) applies immediately. Anything that **loosens** it (`disable`, `allow` rules, weaker decisions, higher budgets) applies only after you run this in your own terminal:

```bash
optrix trust
```

It shows you the policy, asks you to confirm, and records its hash in `~/.optrix/trust.json`. Change one character and trust is revoked until you review it again. Helpers cannot run `optrix trust`: the guard blocks it, and the command refuses to run inside Claude Code anyway.

Dry-run anything:

```
$ optrix guard test Bash "bash -c 'g\it push -f'"
deny [git-force-push] Force push or remote branch deletion rewrites shared history.

$ optrix guard test Bash "npm install left-pad" --agent reviewer
deny [lane-reviewer] "npm install left-pad" is outside this helper's read-only shell lane.
```

## Security model

What OPTRIX defends against, and how:

| Threat | Defence |
| --- | --- |
| The model does something destructive or irreversible | Locked deny rules; ask rules for anything consequential |
| A prompt injection in a web page or app data steers the session | Tripwire on web and connected-app results. On a hit the model is warned that the content is data, and for the rest of that session outward actions and protected-file changes are **blocked**, not just asked |
| A helper exceeds its role | Least-privilege tool lists, plus lanes enforced by the guard. `optrix doctor` fails CI if a tool list drifts |
| Secrets leak | Blocked in source files, URLs and searches; asked about in shell commands and `.env` writes; redacted from the log |
| The model loosens its own guard | Locked rules; loosening needs `optrix trust` from your terminal; shell writes to guard files are caught |
| Someone edits the guard code | `optrix verify` checks every hook and library file against the release's `integrity.json`, for the plugin and for any vendored copy |
| Someone edits the log to hide what happened | Each log entry is hash-chained to the one before. `optrix verify` reports any edited, deleted or reordered line |
| A helper forges a passing test for its own upgrade | Test reports are signed with a key in `~/.optrix` that helpers are blocked from reading; any edit to the candidate after testing also invalidates it |

What it is not: a sandbox. A regex guard is a strong second layer, not a security boundary against a determined attacker with shell access. Use it alongside Claude Code's own permission settings and sandboxing. See [SECURITY.md](SECURITY.md) for the details and known limits.

## Improve: self-improvement with proof

```bash
optrix improve evidence                       # failures, review verdicts and guard blocks, per helper
optrix improve new writer --reason "invented a stat in 2 runs"
#   edit .optrix/improvements/<id>/candidate.md, add a case to .optrix/evals/writer.json
optrix improve test <id>                      # current vs proposed version on the same cases, via Claude Code
optrix improve apply <id>                     # your call; the guard asks you to confirm
optrix improve rollback writer                # one command back
```

A change is adopted only if it **breaks nothing that used to pass** and either **fixes at least one case** or **passes them all**. A change that proves nothing is rejected. Or ask the team to do it: `/optrix:improve writer`.

Built-in test cases cover the behaviours that matter most: the analyst refuses live orders and includes costs; the reviewer will not pass a claim without evidence; sales drafts instead of sending; the researcher admits what it cannot verify; the writer will not invent testimonials.

## The logbook

```
.optrix/
  crew.json            divisions on duty, helper versions
  policy.json          your guard rules (loosening needs `optrix trust`)
  logbook/
    lessons.md         one-line lessons; the last 12 load into every session
    decisions.md       what was chosen, what was rejected, why
    changelog.md       every helper upgrade and rollback
  runs/<id>/           goal.md, plan.json, tasks/, outbox/, review.md
  evals/<helper>.json  your test cases (merged over the built-in ones)
  improvements/<id>/   baseline.md, candidate.md, proposal.md, signed report.json
  ledger/              hash-chained tool-call log (gitignored)
  report.html          the run report (gitignored)
```

## Report

```bash
optrix report
```

Writes `.optrix/report.html`: runs and verdicts, tasks per helper, tool calls by helper, every ask, block and tripwire with the rule that fired, and improvement history. Light and dark mode. Every number is counted from the log and the runs.

## CLI

```
optrix init [--divisions build,grow] [--vendor]
optrix crew                           helpers, lanes, versions
optrix doctor [--ci]                  helpers, policy, trust, hooks, integrity, log, open plans
optrix verify                         guard code and log are untampered
optrix trust                          approve .optrix/policy.json (you, in your own terminal)

optrix new "<goal>"                   open a run
optrix runs | show [run]
optrix check [run]                    validate the task graph, print parallel waves
optrix next [run]                     tasks ready to start
optrix mark <run> <task> <status>     pending|running|done|failed|blocked|skipped
optrix close <run> --verdict pass|partial|fail
optrix outbox [run]                   drafts waiting for you
optrix lesson "<text>"

optrix guard test <Tool> "<command|path|url>" [--agent helper]
optrix status

optrix eval <helper> [--candidate file]
optrix improve evidence | new | test | apply | rollback | list
optrix report [--days 30]
```

## CI

The action fails the build if a helper gains tools outside its lane, the policy breaks, guard code was modified, the log chain is broken, or an open plan is invalid.

```yaml
- uses: actions/checkout@v4
- uses: aijacob/optrix@v0.1.0
```

## FAQ

**Does it cost more than plain Claude Code?** Parallel helpers use more tokens than one session, and a reviewed run costs more than a quick prompt. Small goals skip the planner, and budgets stop runaway sessions. Use it for work that deserves a plan.

**Why no live trading?** A language model placing real orders is how people lose money. Research, backtests and paper trading are useful; live execution belongs in software you have audited.

**Can I remove a rule?** Yes, unless it is locked: add its id to `disable`, then run `optrix trust`. A locked rule can be lifted for one shell session with `OPTRIX_UNLOCK=<rule-id>` set before you start Claude Code. Helpers cannot set it.

**Does it really get better over time?** Only as much as the tests prove. That is the point.

## Related

From the same workshop: [sigil](https://github.com/aijacob/sigil) (agent harness), [handsondeck](https://github.com/aijacob/handsondeck) (AI workforce kit), [receipts](https://github.com/aijacob/receipts) (proof before "done"), [handoff](https://github.com/aijacob/handoff) (context across sessions).

## License

MIT © Athul Iyju Jacob
