// init: bring a project under OPTRIX. Idempotent: safe to run twice.
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT, ox, exists, readJSON, writeJSON, ensureDir } from './util.mjs';
import { DIVISIONS, resolveDivisions, defaultManifest, loadManifest, saveManifest, projectAgentFile } from './crew.mjs';
import { asProjectAgent } from './improve.mjs';

const GITIGNORE = ['.optrix/ledger/', '.optrix/report.html', '.optrix/runtime/'];

const POLICY_STARTER = {
  $comment: 'Project rules for the OPTRIX guard, merged over the built-in ones. Same id replaces a rule; ids under "disable" switch one off (locked rules cannot be). Tightening applies at once; loosening applies only after you run `optrix trust` in your own terminal.',
  budgets: { maxToolCallsPerSession: 600, maxWebCallsPerSession: 80 },
  disable: [],
  rules: [],
  protectedPaths: { deny: [], ask: [] },
};

function copyDir(src, dst, filter = () => true) {
  ensureDir(dst);
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d, filter);
    else if (filter(e.name)) fs.copyFileSync(s, d);
  }
}

export function init(cwd, { divisions: spec = 'all', vendor = false, force = false } = {}) {
  const wrote = [];
  const divisions = resolveDivisions(spec);
  for (const sub of ['runs', 'logbook', 'ledger/sessions', 'evals', 'improvements']) ensureDir(ox(cwd, sub));

  if (!exists(ox(cwd, 'policy.json')) || force) { writeJSON(ox(cwd, 'policy.json'), POLICY_STARTER); wrote.push('.optrix/policy.json'); }

  const existing = loadManifest(cwd);
  if (!existing || force || spec !== 'all') {
    const m = defaultManifest(divisions);
    if (existing) for (const [k, v] of Object.entries(existing.crew || {})) if (m.crew[k]) m.crew[k] = { ...m.crew[k], ...v };
    saveManifest(cwd, m);
    wrote.push('.optrix/crew.json');
  }

  const lessons = ox(cwd, 'logbook', 'lessons.md');
  if (!exists(lessons)) {
    fs.writeFileSync(lessons, '# Lessons\n\nWhat OPTRIX has learned in this project. Newest last. The memory helper keeps it short.\n\n');
    wrote.push('.optrix/logbook/lessons.md');
  }

  const gi = path.join(cwd, '.gitignore');
  const cur = exists(gi) ? fs.readFileSync(gi, 'utf8') : '';
  const missing = GITIGNORE.filter((l) => !cur.split(/\r?\n/).includes(l));
  if (missing.length) {
    fs.writeFileSync(gi, cur + (cur && !cur.endsWith('\n') ? '\n' : '') + (cur.includes('# optrix') ? '' : '# optrix\n') + missing.join('\n') + '\n');
    wrote.push('.gitignore');
  }
  if (vendor) wrote.push(...vendorInto(cwd, divisions));
  return { divisions, wrote };
}

/** For use without the plugin: copy helpers, skill, commands and guard hooks into the project. */
export function vendorInto(cwd, divisions) {
  const wrote = [];
  for (const n of divisions.flatMap((d) => DIVISIONS[d].crew)) {
    const src = path.join(PKG_ROOT, 'agents', `${n}.md`);
    const dst = projectAgentFile(cwd, n);
    if (exists(src) && !exists(dst)) {
      ensureDir(path.dirname(dst));
      fs.writeFileSync(dst, asProjectAgent(fs.readFileSync(src, 'utf8'), n));
      wrote.push(`.claude/agents/optrix-${n}.md`);
    }
  }
  copyDir(path.join(PKG_ROOT, 'skills', 'optrix'), path.join(cwd, '.claude', 'skills', 'optrix'));
  wrote.push('.claude/skills/optrix/');
  copyDir(path.join(PKG_ROOT, 'commands'), path.join(cwd, '.claude', 'commands', 'optrix'));
  wrote.push('.claude/commands/optrix/');

  const rt = ox(cwd, 'runtime');
  copyDir(path.join(PKG_ROOT, 'src'), path.join(rt, 'src'), (n) => n.endsWith('.mjs'));
  copyDir(path.join(PKG_ROOT, 'hooks'), path.join(rt, 'hooks'), (n) => n.endsWith('.mjs'));
  wrote.push('.optrix/runtime/ (guard code; checked by optrix verify)');

  const sp = path.join(cwd, '.claude', 'settings.json');
  const settings = readJSON(sp, {});
  settings.hooks = settings.hooks || {};
  const cmd = (f) => `node "$CLAUDE_PROJECT_DIR/.optrix/runtime/hooks/${f}"`;
  const want = {
    PreToolUse: { matcher: '*', hooks: [{ type: 'command', command: cmd('guard.mjs'), timeout: 10 }] },
    PostToolUse: { matcher: 'WebFetch|WebSearch|mcp__.*', hooks: [{ type: 'command', command: cmd('tripwire.mjs'), timeout: 10 }] },
    SessionStart: { hooks: [{ type: 'command', command: cmd('session-start.mjs'), timeout: 10 }] },
    SubagentStop: { hooks: [{ type: 'command', command: cmd('job-done.mjs'), timeout: 10 }] },
  };
  for (const [ev, entry] of Object.entries(want)) {
    const list = settings.hooks[ev] = settings.hooks[ev] || [];
    if (!JSON.stringify(list).includes('.optrix/runtime/hooks/')) list.push(entry);
  }
  writeJSON(sp, settings);
  wrote.push('.claude/settings.json (guard hooks)');
  return wrote;
}
