---
description: Close out a run. Independent review if it has not happened, lessons recorded, verdict set, and the HTML report written.
argument-hint: [run-id]
---

Run to review: $ARGUMENTS (if empty, use the latest open run from `optrix runs`).

1. If `.optrix/runs/<id>/review.md` does not exist, call the reviewer for this run and save its review there.
2. Call memory with the run id to record lessons and decisions.
3. `optrix close <id> --verdict <pass|partial|fail from the review> --summary "<one line>"`.
4. `optrix report`, and tell the user the report is at `.optrix/report.html`.
5. Report: verdict, outbox items still waiting to be sent, open findings.
