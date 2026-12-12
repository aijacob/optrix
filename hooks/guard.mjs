#!/usr/bin/env node
// PreToolUse: every tool call, by the orchestrator or any helper, is judged here before it runs.
import { readStdin, isActive, respond } from './io.mjs';
import { loadPolicy, evaluate } from '../src/policy.mjs';
import { record, countsFor, summarize } from '../src/ledger.mjs';
import { crewName } from '../src/crew.mjs';

const payload = await readStdin();
const cwd = payload.cwd || process.cwd();
if (!isActive(cwd)) process.exit(0);

const askHuman = (reason) => respond({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } });

try {
  const toolName = payload.tool_name || '';
  const input = payload.tool_input || {};
  const sid = payload.session_id || 'nosession';
  const agent = crewName(payload.agent_type || payload.agent_name);
  const policy = loadPolicy(cwd);
  const counts = countsFor(cwd, sid);
  const verdict = evaluate({ toolName, input, cwd, counts, agent }, policy);
  record(cwd, { ev: 'tool', sid, tool: toolName, agent, summary: summarize(toolName, input, cwd), decision: verdict?.decision || null, rule: verdict?.rule || null });
  if (verdict && verdict.decision !== 'allow') {
    const who = agent ? ` (${agent})` : '';
    respond({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: verdict.decision,
        permissionDecisionReason: `OPTRIX ${verdict.decision === 'deny' ? 'blocked' : 'needs your OK'}${who} [${verdict.rule}]: ${verdict.reason}`,
      },
    });
  }
} catch (e) {
  // Never fail open silently and never wedge the session: hand the decision to the human.
  askHuman(`OPTRIX guard error (${e.message}). Asking you instead of guessing.`);
}
process.exit(0);
