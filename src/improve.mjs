// Improve: OPTRIX proposes upgrades to its own helpers, proves them on tests, and waits for you.
import fs from 'node:fs';
import path from 'node:path';
import { ox, exists, readJSON, writeJSON, ensureDir, today, append, sha256 } from './util.mjs';
import { findAgent, loadManifest, saveManifest, defaultManifest, projectAgentFile, DIVISIONS, allCrew } from './crew.mjs';
import { allEvents, stats } from './ledger.mjs';
import { listRuns, loadPlan, runDir } from './runs.mjs';
import { loadCases, runSuite, compare } from './evals.mjs';
import { sign, verifySig } from './sign.mjs';

const signed = (r, id) => ({ id, verdict: r.verdict, baseline: r.baseline, candidate: r.candidate, candidateHash: r.candidateHash });

export function improvementsDir(cwd) { return ox(cwd, 'improvements'); }
const dirOf = (cwd, id) => {
  if (!/^[A-Za-z0-9._-]+$/.test(String(id || ''))) throw new Error(`Bad improvement id: ${id}`);
  return path.join(improvementsDir(cwd), id);
};

/** Facts for the improver: what went wrong, by whom, how often. From the log and runs only. */
export function evidence(cwd, { days = 30 } = {}) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const s = stats(allEvents(cwd, { since }));
  const failed = [];
  const reviews = [];
  for (const r of listRuns(cwd)) {
    if (r.created < since) continue;
    const plan = loadPlan(cwd, r.id);
    for (const t of plan.tasks || []) if (t.status === 'failed' || t.status === 'blocked') failed.push({ run: r.id, task: t.id, owner: t.owner, note: t.note || '' });
    const rf = path.join(runDir(cwd, r.id), 'review.md');
    if (exists(rf)) {
      const verdict = (/verdict\s*[:\-]\s*\**\s*(pass|partial|fail)/i.exec(fs.readFileSync(rf, 'utf8')) || [])[1];
      reviews.push({ run: r.id, verdict: verdict ? verdict.toLowerCase() : 'unknown' });
    }
  }
  const lines = [`# Improvement evidence (last ${days} days)`, '',
    `Tool calls: ${s.tools} across ${s.sessions} sessions. Guard asked ${s.asks} times, blocked ${s.denies}, injection tripwire fired ${s.taints}.`, ''];
  if (Object.keys(s.byRule).length) {
    lines.push('## Guard rules that fired');
    for (const [k, v] of Object.entries(s.byRule).sort((a, b) => b[1] - a[1])) lines.push(`- ${k}: ${v}`);
    lines.push('');
  }
  lines.push('## Failed or blocked tasks');
  if (!failed.length) lines.push('- none');
  for (const f of failed) lines.push(`- ${f.run} ${f.task} (${f.owner})${f.note ? `: ${f.note}` : ''}`);
  lines.push('', '## Review verdicts');
  if (!reviews.length) lines.push('- none');
  for (const v of reviews) lines.push(`- ${v.run}: ${v.verdict}`);
  const byOwner = {};
  for (const f of failed) byOwner[f.owner] = (byOwner[f.owner] || 0) + 1;
  const worst = Object.entries(byOwner).sort((a, b) => b[1] - a[1])[0];
  lines.push('', '## Suggested focus');
  lines.push(worst ? `- ${worst[0]} owns the most failed tasks (${worst[1]}). Start there.` : '- Nothing stands out. An improvement is optional.');
  return { markdown: lines.join('\n') + '\n', failed, reviews, stats: s };
}

export function newImprovement(cwd, agent, reason = '') {
  if (!allCrew().includes(agent)) throw new Error(`No helper called ${agent}.`);
  const a = findAgent(cwd, agent);
  if (!a) throw new Error(`No definition found for ${agent}.`);
  ensureDir(improvementsDir(cwd));
  let id = `${today()}-${agent}`;
  for (let n = 2; exists(path.join(improvementsDir(cwd), id)); n++) id = `${today()}-${agent}-${n}`;
  const dir = ensureDir(path.join(improvementsDir(cwd), id));
  fs.copyFileSync(a.file, path.join(dir, 'baseline.md'));
  fs.copyFileSync(a.file, path.join(dir, 'candidate.md'));
  fs.writeFileSync(path.join(dir, 'proposal.md'),
    `# Improvement: ${agent}\n\nStatus: draft\n\n## Why\n\n${reason || '(the evidence behind this change)'}\n\n## Change\n\n(edit candidate.md, then summarise the change here)\n\n## Proof\n\nRun: optrix improve test ${id}\n`);
  writeJSON(path.join(dir, 'meta.json'), { id, agent, created: new Date().toISOString(), status: 'draft', baselineScope: a.scope });
  return { id, dir };
}

export function listImprovements(cwd) {
  const d = improvementsDir(cwd);
  if (!exists(d)) return [];
  return fs.readdirSync(d).map((id) => readJSON(path.join(d, id, 'meta.json'), null)).filter(Boolean);
}

export function testImprovement(cwd, id, opts = {}) {
  const dir = dirOf(cwd, id);
  const meta = readJSON(path.join(dir, 'meta.json'));
  const cases = loadCases(cwd, meta.agent);
  if (!cases.length) throw new Error(`No test cases for ${meta.agent}. Add .optrix/evals/${meta.agent}.json first: an untested change cannot be adopted.`);
  const baseline = runSuite(path.join(dir, 'baseline.md'), cases, opts);
  const candidate = runSuite(path.join(dir, 'candidate.md'), cases, opts);
  const cmp = compare(baseline, candidate);
  const candidateHash = sha256(fs.readFileSync(path.join(dir, 'candidate.md')));
  const report = { ...cmp, candidateHash, tested: new Date().toISOString(), baselineResults: baseline.results, candidateResults: candidate.results };
  report.sig = sign(signed(report, id));
  writeJSON(path.join(dir, 'report.json'), report);
  meta.status = cmp.verdict === 'adopt' ? 'ready' : 'rejected';
  writeJSON(path.join(dir, 'meta.json'), meta);
  return report;
}

function bump(v = '1.0.0') {
  const [a, b] = v.split('.').map(Number);
  return `${a || 1}.${(b || 0) + 1}.0`;
}

/** Project copies are named optrix-<name> so they never collide with your own agents. */
export function asProjectAgent(text, agent) {
  return text.replace(/^(---\r?\n[\s\S]*?^name:\s*).*$/m, `$1optrix-${agent}`);
}

export function applyImprovement(cwd, id, { force = false } = {}) {
  const dir = dirOf(cwd, id);
  const meta = readJSON(path.join(dir, 'meta.json'));
  const report = readJSON(path.join(dir, 'report.json'), null);
  if (!report && !force) throw new Error('Not tested yet. Run: optrix improve test ' + id);
  if (report && report.verdict !== 'adopt' && !force) throw new Error(`Test verdict is ${report.verdict} (${report.candidate} vs ${report.baseline}). Fix the candidate or pass --force.`);
  if (report && !force && !verifySig(signed(report, id), report.sig)) throw new Error('report.json is not signed by this machine (edited or forged). Run the tests again: optrix improve test ' + id);
  const nowHash = sha256(fs.readFileSync(path.join(dir, 'candidate.md')));
  if (report && report.candidateHash !== nowHash && !force) throw new Error('candidate.md changed after it was tested. Run the tests again: optrix improve test ' + id);
  const target = projectAgentFile(cwd, meta.agent);
  ensureDir(path.dirname(target));
  if (exists(target)) fs.copyFileSync(target, path.join(dir, 'previous.md'));
  fs.writeFileSync(target, asProjectAgent(fs.readFileSync(path.join(dir, 'candidate.md'), 'utf8'), meta.agent));
  const m = loadManifest(cwd) || defaultManifest(Object.keys(DIVISIONS));
  const cur = m.crew[meta.agent] || { version: '1.0.0' };
  const version = bump(cur.version);
  m.crew[meta.agent] = { ...cur, version, previousVersion: cur.version, source: 'project', improvement: id };
  saveManifest(cwd, m);
  Object.assign(meta, { status: 'applied', applied: new Date().toISOString(), version, previousVersion: cur.version });
  writeJSON(path.join(dir, 'meta.json'), meta);
  append(ox(cwd, 'logbook', 'changelog.md'),
    `- ${today()} ${meta.agent} ${cur.version} -> ${version} (improvement ${id}${report ? `, tests ${report.baseline} -> ${report.candidate}` : ', untested, forced'})\n`);
  return { agent: meta.agent, version, target };
}

export function rollback(cwd, agent) {
  const applied = listImprovements(cwd).filter((r) => r.agent === agent && r.status === 'applied').sort((a, b) => (a.applied < b.applied ? 1 : -1))[0];
  if (!applied) throw new Error(`No applied improvement for ${agent}.`);
  const dir = dirOf(cwd, applied.id);
  const target = projectAgentFile(cwd, agent);
  const prev = path.join(dir, 'previous.md');
  if (exists(prev)) fs.copyFileSync(prev, target);
  else if (exists(target)) fs.unlinkSync(target); // falls back to the plugin's original
  applied.status = 'rolled-back';
  writeJSON(path.join(dir, 'meta.json'), applied);
  const m = loadManifest(cwd);
  if (m?.crew?.[agent]) { m.crew[agent].version = applied.previousVersion || '1.0.0'; m.crew[agent].source = exists(target) ? 'project' : 'plugin'; saveManifest(cwd, m); }
  append(ox(cwd, 'logbook', 'changelog.md'), `- ${today()} ${agent} rolled back to ${applied.previousVersion || '1.0.0'} (improvement ${applied.id})\n`);
  return applied;
}
