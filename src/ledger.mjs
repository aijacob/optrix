// The log: append-only JSONL, one file per session so parallel helpers never race,
// and hash-chained so any edit or deleted line is detectable with `optrix verify`.
import fs from 'node:fs';
import path from 'node:path';
import { ox, append, exists, redact, sha256, toPosix } from './util.mjs';

const WEB = new Set(['WebFetch', 'WebSearch']);
const GENESIS = '0'.repeat(64);

export function sessionsDir(cwd) { return ox(cwd, 'ledger', 'sessions'); }

function sessionFile(cwd, sid) {
  const safe = String(sid || 'nosession').replace(/[^A-Za-z0-9_-]/g, '_');
  return path.join(sessionsDir(cwd), `${safe}.jsonl`);
}

export function summarize(toolName, input = {}, cwd = process.cwd()) {
  let s;
  if (toolName === 'Bash' || toolName === 'PowerShell') s = String(input.command ?? '');
  else if (input.file_path || input.notebook_path) s = toPosix(path.relative(cwd, path.resolve(cwd, input.file_path || input.notebook_path)));
  else if (input.url) s = String(input.url);
  else if (input.query) s = String(input.query);
  else if (input.subagent_type || input.description) s = `${input.subagent_type || ''}: ${input.description || ''}`.trim();
  else s = '';
  s = redact(s).replace(/\s+/g, ' ');
  return s.length > 160 ? s.slice(0, 157) + '...' : s;
}

function parseLines(text) {
  const out = [];
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    try { out.push(JSON.parse(l)); } catch { out.push({ ev: 'corrupt', raw: l.slice(0, 80) }); }
  }
  return out;
}

function lastHash(file) {
  if (!exists(file)) return GENESIS;
  const text = fs.readFileSync(file, 'utf8').trimEnd();
  const last = text.slice(text.lastIndexOf('\n') + 1);
  try { return JSON.parse(last).h || GENESIS; } catch { return GENESIS; }
}

function hashOf(entry) {
  const { h, ...rest } = entry;
  return sha256(JSON.stringify(rest));
}

// Parallel helpers share a session, so appends take a short exclusive lock to keep the chain linear.
function withLock(file, fn) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = file + '.lock';
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 200; i++) {
    try {
      const fd = fs.openSync(lock, 'wx');
      try { return fn(); } finally { fs.closeSync(fd); try { fs.unlinkSync(lock); } catch { /* gone */ } }
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.unlinkSync(lock); } catch { /* raced */ }
      Atomics.wait(sleeper, 0, 0, 10);
    }
  }
  throw new Error('Could not lock the log for writing.');
}

export function record(cwd, event) {
  const file = sessionFile(cwd, event.sid);
  return withLock(file, () => {
    const entry = { ts: new Date().toISOString(), ...event, prev: lastHash(file) };
    entry.h = hashOf(entry);
    append(file, JSON.stringify(entry) + '\n');
    return entry;
  });
}

export function readSession(cwd, sid) {
  const f = sessionFile(cwd, sid);
  return exists(f) ? parseLines(fs.readFileSync(f, 'utf8')) : [];
}

export function countsFor(cwd, sid) {
  const events = readSession(cwd, sid);
  const tools = events.filter((e) => e.ev === 'tool');
  const taint = events.find((e) => e.ev === 'taint');
  return {
    total: tools.length,
    web: tools.filter((e) => WEB.has(e.tool)).length,
    tainted: !!taint,
    taintSource: taint ? taint.source : null,
  };
}

export function allEvents(cwd, { since } = {}) {
  const dir = sessionsDir(cwd);
  if (!exists(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    for (const e of parseLines(fs.readFileSync(path.join(dir, f), 'utf8'))) {
      if (since && e.ts < since) continue;
      out.push(e);
    }
  }
  return out.sort((a, b) => (a.ts < b.ts ? -1 : 1));
}

/** Check every session file's hash chain. Returns a list of problems (empty = intact). */
export function verifyLedger(cwd) {
  const dir = sessionsDir(cwd);
  const problems = [];
  let files = 0, lines = 0;
  if (!exists(dir)) return { files, lines, problems };
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl'))) {
    files++;
    let prev = GENESIS;
    const entries = parseLines(fs.readFileSync(path.join(dir, f), 'utf8'));
    entries.forEach((e, i) => {
      lines++;
      if (e.ev === 'corrupt') { problems.push(`${f} line ${i + 1}: not valid JSON`); return; }
      if (e.prev !== prev) problems.push(`${f} line ${i + 1}: chain broken (a line before it was edited, removed or reordered)`);
      if (hashOf(e) !== e.h) problems.push(`${f} line ${i + 1}: contents changed after it was written`);
      prev = e.h;
    });
  }
  return { files, lines, problems };
}

export function stats(events) {
  const s = { tools: 0, sessions: new Set(), byTool: {}, byAgent: {}, asks: 0, denies: 0, byRule: {}, jobs: 0, taints: 0 };
  for (const e of events) {
    s.sessions.add(e.sid);
    if (e.ev === 'tool') {
      s.tools++;
      s.byTool[e.tool] = (s.byTool[e.tool] || 0) + 1;
      const a = e.agent || 'orchestrator';
      s.byAgent[a] = (s.byAgent[a] || 0) + 1;
      if (e.decision === 'ask') s.asks++;
      if (e.decision === 'deny') s.denies++;
      if (e.rule) s.byRule[e.rule] = (s.byRule[e.rule] || 0) + 1;
    }
    if (e.ev === 'job-done') s.jobs++;
    if (e.ev === 'taint') s.taints++;
  }
  return { ...s, sessions: s.sessions.size };
}
