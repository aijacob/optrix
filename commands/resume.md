---
description: Continue an open run from where it stopped, in this session or a new one.
argument-hint: [run-id]
---

Run to continue: $ARGUMENTS (if empty, use the latest open run from `optrix runs`).

Run `optrix show <id>` and `optrix next <id>`. Any task still marked `running` from an earlier session: check whether its output file exists and is complete; mark it done or set it back to pending. Then continue the optrix skill's protocol from step 4 (route and execute), through review and close-out.
