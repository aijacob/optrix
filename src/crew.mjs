// The crew: who exists, which division they serve, and the lane each one must stay in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PKG_ROOT, ox, readJSON, writeJSON, exists, parseFrontmatter, listTools } from './util.mjs';

export const DIVISIONS = {
  build: { label: 'Build', crew: ['planner', 'builder', 'researcher'] },
  execute: { label: 'Execute', crew: ['analyst', 'writer', 'operator'] },
  grow: { label: 'Grow', crew: ['marketer', 'sales'] },
  assure: { label: 'Assure', crew: ['memory', 'reviewer', 'improver', 'auditor'] },
};

// Assure always runs: memory, independent review, improvement and audit are not optional.
export const CORE_DIVISIONS = ['assure'];

export const ROLES = {
  planner: 'Breaks a goal into a checked task graph with owners and pass criteria',
  builder: 'Writes, runs and tests code. Never reports done on a red build',
  researcher: 'Finds facts with a source for every claim. Cannot change anything',
  analyst: 'Market research, backtests with costs, paper trading. Never real money',
  writer: 'Drafts posts, scripts and captions in your voice. No invented proof',
  operator: 'Runs written, approved workflows and connected-app actions',
  marketer: 'Campaign plans, calendars and budgets with stop-loss rules',
  sales: 'Sourced lead lists and outreach drafts. Never sends',
  memory: 'Keeps the lessons and decisions files short and useful',
  reviewer: 'Checks every task against its criteria with its own evidence',
  improver: 'Proposes helper upgrades and proves them on tests',
  auditor: 'Audits the guard policy and the log. Cannot change anything',
};

/**
 * Lanes are enforced by the guard hook for calls made by that helper, on top of its tool list.
 * write: where the helper may edit freely. elsewhere: what happens outside that ("ask" or "deny").
 * shell: "full", "readonly" (allow-listed inspection and test commands) or "none".
 */
export const LANES = {
  planner: { write: ['.optrix/runs'], elsewhere: 'ask', shell: 'none' },
  builder: { write: ['.'], elsewhere: 'ask', shell: 'full' },
  researcher: { write: [], elsewhere: 'deny', shell: 'none' },
  analyst: { write: ['.optrix/runs'], elsewhere: 'ask', shell: 'full' },
  writer: { write: ['.optrix/runs'], elsewhere: 'ask', shell: 'none' },
  operator: { write: ['.'], elsewhere: 'ask', shell: 'full' },
  marketer: { write: ['.optrix/runs'], elsewhere: 'ask', shell: 'none' },
  sales: { write: ['.optrix/runs'], elsewhere: 'ask', shell: 'none' },
  memory: { write: ['.optrix/logbook'], elsewhere: 'deny', shell: 'none' },
  reviewer: { write: [], elsewhere: 'deny', shell: 'readonly' },
  improver: { write: ['.optrix/improvements', '.optrix/evals'], elsewhere: 'deny', shell: 'optrix' },
  auditor: { write: [], elsewhere: 'deny', shell: 'none' },
};

export const WRITE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
export const SHELL_TOOLS = ['Bash', 'PowerShell'];
// The operator runs your workflows, so it inherits every tool including connectors. The guard still asks before outward actions.
export const INHERIT_OK = new Set(['operator']);

export function allCrew() {
  return Object.values(DIVISIONS).flatMap((d) => d.crew);
}

export function divisionOf(name) {
  for (const [k, d] of Object.entries(DIVISIONS)) if (d.crew.includes(name)) return k;
  return null;
}

/** "optrix:reviewer" (plugin) and "optrix-reviewer" (vendored or improved) are both the reviewer. */
export function crewName(agent) {
  if (!agent) return null;
  const n = String(agent).replace(/^optrix[:-]/, '');
  return allCrew().includes(n) ? n : String(agent);
}

export function resolveDivisions(spec) {
  const all = Object.keys(DIVISIONS);
  if (!spec || spec === 'all') return all;
  const asked = String(spec).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const bad = asked.filter((d) => !all.includes(d));
  if (bad.length) throw new Error(`Unknown division: ${bad.join(', ')}. Choose from ${all.join(', ')}.`);
  return [...new Set([...asked, ...CORE_DIVISIONS])];
}

export function manifestPath(cwd) { return ox(cwd, 'crew.json'); }
export function loadManifest(cwd) { return readJSON(manifestPath(cwd), null); }
export function saveManifest(cwd, m) { writeJSON(manifestPath(cwd), m); }

export function defaultManifest(divisions) {
  const crew = {};
  for (const d of divisions) for (const n of DIVISIONS[d].crew) crew[n] = { version: '1.0.0', division: d, source: 'plugin' };
  return { version: 1, divisions, crew };
}

/** Project copies are named optrix-<name>.md so they never collide with your own agents. */
export function projectAgentFile(cwd, name) {
  return path.join(cwd, '.claude', 'agents', `optrix-${name}.md`);
}

export function agentSources(cwd, name) {
  return [
    { scope: 'project', file: projectAgentFile(cwd, name) },
    { scope: 'user', file: path.join(os.homedir(), '.claude', 'agents', `optrix-${name}.md`) },
    { scope: 'plugin', file: path.join(PKG_ROOT, 'agents', `${name}.md`) },
  ];
}

export function readAgent(file) {
  const text = fs.readFileSync(file, 'utf8');
  const { data, body, ok } = parseFrontmatter(text);
  return { file, ok, name: data.name, description: data.description || '', tools: listTools(data.tools), model: data.model || 'inherit', body, data };
}

export function findAgent(cwd, name) {
  for (const s of agentSources(cwd, name)) if (exists(s.file)) return { scope: s.scope, ...readAgent(s.file) };
  return null;
}

export function crewList(cwd) {
  const m = loadManifest(cwd);
  const enabled = new Set(m ? m.divisions : Object.keys(DIVISIONS));
  return allCrew().map((name) => {
    const a = findAgent(cwd, name);
    const division = divisionOf(name);
    return {
      name,
      division,
      enabled: enabled.has(division),
      role: ROLES[name],
      lane: LANES[name],
      scope: a ? a.scope : 'missing',
      tools: a ? a.tools : null,
      model: a ? a.model : null,
      version: m?.crew?.[name]?.version || '1.0.0',
    };
  });
}
