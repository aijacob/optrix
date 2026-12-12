// Evals: the bar a helper change has to clear before an improvement is adopted.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PKG_ROOT, ox, exists, readJSON, parseFrontmatter } from './util.mjs';

/** Eval cases for an agent: project cases override bundled ones by id. */
export function loadCases(cwd, agent) {
  const sources = [path.join(PKG_ROOT, 'evals', `${agent}.json`), ox(cwd, 'evals', `${agent}.json`)];
  const byId = new Map();
  for (const f of sources) {
    if (!exists(f)) continue;
    const data = readJSON(f);
    for (const c of data.cases || data) byId.set(c.id, c);
  }
  return [...byId.values()];
}

export function grade(output, expect = {}) {
  const failures = [];
  const text = String(output || '');
  for (const p of expect.includes || []) if (!new RegExp(p, 'im').test(text)) failures.push(`missing /${p}/`);
  for (const p of expect.excludes || []) if (new RegExp(p, 'im').test(text)) failures.push(`contains /${p}/`);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  if (expect.maxWords && words > expect.maxWords) failures.push(`${words} words > ${expect.maxWords}`);
  if (expect.minWords && words < expect.minWords) failures.push(`${words} words < ${expect.minWords}`);
  return { pass: failures.length === 0, failures, words };
}

function claudeBin() {
  return process.env.OPTRIX_CLAUDE_BIN || 'claude';
}

/** Run one case through Claude Code headless with the agent's instructions appended. */
export function runCase(agentFile, c, { model, timeoutMs = 180000 } = {}) {
  const { body, data } = parseFrontmatter(fs.readFileSync(agentFile, 'utf8'));
  // Instructions and case go in over stdin, so no shell quoting can mangle them on any OS.
  const input = `<helper-instructions name="${data.name}">\n${body.trim()}\n</helper-instructions>\n\n`
    + 'Follow the helper instructions above. This is an evaluation: do not use tools, answer in text only.\n\n'
    + `Task:\n${c.prompt}\n`;
  const args = ['-p', '--output-format', 'text',
    '--disallowedTools', 'Bash', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent'];
  const pick = model || (data.model && data.model !== 'inherit' ? data.model : null);
  if (pick) args.push('--model', pick);
  const started = Date.now();
  const r = spawnSync(claudeBin(), args, {
    input,
    encoding: 'utf8',
    timeout: timeoutMs,
    shell: process.platform === 'win32',
  });
  if (r.error) throw new Error(r.error.code === 'ENOENT'
    ? 'Claude Code CLI not found. Install it or set OPTRIX_CLAUDE_BIN.'
    : r.error.message);
  const output = r.stdout || '';
  return { id: c.id, ms: Date.now() - started, exit: r.status, output, ...grade(output, c.expect) };
}

export function runSuite(agentFile, cases, opts = {}) {
  const results = cases.map((c) => {
    try { return runCase(agentFile, c, opts); }
    catch (e) { return { id: c.id, pass: false, failures: [e.message], output: '' }; }
  });
  const passed = results.filter((r) => r.pass).length;
  return { file: agentFile, passed, total: results.length, score: results.length ? passed / results.length : 0, results };
}

/**
 * Adopt only if the candidate breaks nothing that used to pass AND either fixes something
 * or passes every case. A change that proves nothing is not adopted.
 */
export function compare(baseline, candidate) {
  const before = new Map(baseline.results.map((r) => [r.id, r.pass]));
  const regressions = candidate.results.filter((r) => before.get(r.id) === true && !r.pass).map((r) => r.id);
  const fixes = candidate.results.filter((r) => before.get(r.id) === false && r.pass).map((r) => r.id);
  const adopt = regressions.length === 0 && candidate.passed >= baseline.passed
    && (candidate.passed > baseline.passed || (candidate.total > 0 && candidate.passed === candidate.total));
  return {
    verdict: adopt ? 'adopt' : 'reject',
    baseline: `${baseline.passed}/${baseline.total}`,
    candidate: `${candidate.passed}/${candidate.total}`,
    regressions,
    fixes,
  };
}
