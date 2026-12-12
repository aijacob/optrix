// doctor: is this setup sound? Lints helper files, policy, trust, hooks, integrity and the log.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PKG_ROOT, ox, exists, readJSON } from './util.mjs';
import { allCrew, findAgent, readAgent, LANES, WRITE_TOOLS, SHELL_TOOLS, INHERIT_OK, loadManifest } from './crew.mjs';
import { loadPolicy, validatePolicy, policyPath } from './policy.mjs';
import { listRuns, loadPlan, validatePlan } from './runs.mjs';
import { verifyIntegrity } from './integrity.mjs';
import { verifyLedger } from './ledger.mjs';

/** Lint one helper file against its lane: tools must not exceed what the lane allows. */
export function lintAgentFile(file, expectedName) {
  const errors = [];
  const warnings = [];
  const a = readAgent(file);
  const label = path.basename(file);
  if (!a.ok) return { errors: [`${label}: no frontmatter block.`], warnings };
  const base = String(a.name || '').replace(/^optrix-/, '');
  if (!a.name) errors.push(`${label}: missing name.`);
  else if (!/^[a-z][a-z0-9-]*$/.test(a.name)) errors.push(`${label}: name "${a.name}" must be lowercase kebab-case.`);
  if (expectedName && base !== expectedName) errors.push(`${label}: name "${a.name}" does not match the file.`);
  if (a.description.length < 60) warnings.push(`${label}: short description. Claude picks helpers by description, so say when to use it.`);
  const lane = LANES[base];
  if (!a.tools && !INHERIT_OK.has(base)) errors.push(`${label}: no tools line, so it inherits every tool. List tools explicitly.`);
  if (a.tools && lane) {
    if (lane.write.length === 0) {
      const bad = a.tools.filter((t) => WRITE_TOOLS.includes(t));
      if (bad.length) errors.push(`${label}: ${base} must not edit files but holds ${bad.join(', ')}.`);
    }
    if (lane.shell === 'none') {
      const bad = a.tools.filter((t) => SHELL_TOOLS.includes(t));
      if (bad.length) errors.push(`${label}: ${base} must not hold a shell but holds ${bad.join(', ')}.`);
    }
  }
  if (a.tools && (a.tools.includes('Task') || a.tools.includes('Agent'))) warnings.push(`${label}: helpers cannot start other helpers; the Agent tool does nothing here.`);
  if (a.body.trim().split(/\s+/).length < 80) warnings.push(`${label}: instructions are thin (<80 words).`);
  if (/\u2014/.test(a.body + a.description)) warnings.push(`${label}: contains an em dash.`);
  return { errors, warnings };
}

export function doctor(cwd, { ci = false } = {}) {
  const checks = [];
  const add = (level, area, msg) => checks.push({ level, area, msg });

  const major = Number(process.versions.node.split('.')[0]);
  add(major >= 18 ? 'ok' : 'error', 'node', `Node ${process.versions.node}${major >= 18 ? '' : ' (need 18+)'}`);
  const hasClaude = !spawnSync(process.env.OPTRIX_CLAUDE_BIN || 'claude', ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' }).error;
  add(hasClaude || ci ? 'ok' : 'warn', 'claude', hasClaude ? 'Claude Code CLI found' : 'Claude Code CLI not on PATH (needed for helper tests)');

  for (const name of allCrew()) {
    const a = findAgent(cwd, name);
    if (!a) { add('error', 'helpers', `${name}: no definition found`); continue; }
    const { errors, warnings } = lintAgentFile(a.file, name);
    if (!errors.length && !warnings.length) add('ok', 'helpers', `${name} (${a.scope})`);
    errors.forEach((e) => add('error', 'helpers', e));
    warnings.forEach((w) => add('warn', 'helpers', w));
  }

  if (exists(policyPath(cwd))) {
    try {
      readJSON(policyPath(cwd));
      const p = loadPolicy(cwd);
      const errs = validatePolicy(p);
      errs.forEach((e) => add('error', 'policy', e));
      if (!errs.length) add('ok', 'policy', `${p.rules.length} rules active (${p.rules.filter((r) => r.locked).length} locked)`);
      if (!p.trusted) add('warn', 'policy', 'policy.json changed since you last trusted it: only its tightening rules apply. Review it, then run `optrix trust` yourself.');
      for (const i of p.ignored || []) add('warn', 'policy', `ignored: ${i}`);
    } catch (e) { add('error', 'policy', e.message); }
  } else add('ok', 'policy', 'Built-in rules only (no project policy yet)');

  const settings = readJSON(path.join(cwd, '.claude', 'settings.json'), {});
  const vendored = JSON.stringify(settings.hooks || {}).includes('.optrix/runtime/hooks/');
  if (vendored) add('ok', 'guard', 'Guard hooks wired in .claude/settings.json');
  else if (exists(path.join(PKG_ROOT, 'hooks', 'hooks.json'))) add('ok', 'guard', 'Guard hooks ship with the plugin');
  else add('error', 'guard', 'No guard hooks found');
  if (!exists(ox(cwd)) && !ci) add('warn', 'guard', 'No .optrix folder here, so the guard is dormant in this project. Run: optrix init');

  const integ = verifyIntegrity(cwd);
  if (integ.problems.length) integ.problems.forEach((p) => add(ci ? 'error' : 'error', 'integrity', p));
  else add('ok', 'integrity', `Guard code matches the release (${integ.checked} files)`);

  const led = verifyLedger(cwd);
  if (led.problems.length) led.problems.slice(0, 10).forEach((p) => add('error', 'log', p));
  else if (led.lines) add('ok', 'log', `Log chain intact (${led.lines} entries in ${led.files} sessions)`);

  for (const r of listRuns(cwd)) {
    if (r.phase === 'closed') continue;
    const { errors } = validatePlan(loadPlan(cwd, r.id));
    if (errors.length) add('warn', 'runs', `${r.id}: plan has ${errors.length} problem(s). Run: optrix check ${r.id}`);
  }
  const m = loadManifest(cwd);
  if (m) add('ok', 'helpers', `Divisions on duty: ${m.divisions.join(', ')}`);

  const counts = { ok: 0, warn: 0, error: 0 };
  for (const c of checks) counts[c.level]++;
  return { checks, counts, healthy: counts.error === 0 };
}

export function lintTree(root) {
  const dir = path.join(root, 'agents');
  if (!exists(dir)) return [];
  return fs.readdirSync(dir).filter((x) => x.endsWith('.md'))
    .map((f) => ({ file: f, ...lintAgentFile(path.join(dir, f), f.replace(/\.md$/, '')) }));
}
