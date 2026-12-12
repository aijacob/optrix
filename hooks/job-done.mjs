#!/usr/bin/env node
// SubagentStop: note in the log that a helper finished a job.
import { readStdin, isActive } from './io.mjs';
import { record } from '../src/ledger.mjs';
import { crewName } from '../src/crew.mjs';

const payload = await readStdin();
const cwd = payload.cwd || process.cwd();
if (isActive(cwd)) {
  try { record(cwd, { ev: 'job-done', sid: payload.session_id || 'nosession', agent: crewName(payload.agent_type || payload.agent_name) }); }
  catch { /* the log is best effort here */ }
}
process.exit(0);
