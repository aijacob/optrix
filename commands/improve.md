---
description: Ask OPTRIX to improve a helper. The improver studies the evidence, drafts one change, proves it on tests, and leaves it for your approval.
argument-hint: [helper or problem]
---

Focus: $ARGUMENTS

Call the improver with this focus (or, if empty, "pick the helper with the strongest evidence of failure"). It follows its loop: evidence, one proposed change, test cases, `optrix improve test`, proposal.

When it reports back, show the user: which helper, the evidence, the change in two or three lines, and the test result (current vs proposed, fixes, breaks). If the verdict is adopt, end by asking whether to apply it. Do not apply it yourself. When the user says yes, run `optrix improve apply <id>`; the guard will confirm with them.
