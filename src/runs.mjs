// Goals, plans and the task graph. A run is a folder you can read, diff and commit.
import fs from 'node:fs';
import path from 'node:path';
import { ox, exists, readJSON, writeJSON, ensureDir, slugify, today, append } from './util.mjs';
import { allCrew } from './crew.mjs';

export const TASK_STATES = ['pending', 'running', 'done', 'failed', 'blocked', 'skipped'];
export const PHASES = ['planning', 'executing', 'reviewing', 'closed'];

export function runsDir(cwd) { return ox(cwd, 'runs'); }
export function runDir(cwd, id) { return path.join(runsDir(cwd), id); }
export function planPath(cwd, id) { return path.join(runDir(cwd, id), 'plan.json'); }

export function newRun(cwd, goal, { now = new Date() } = {}) {
  if (!goal || !String(goal).trim()) throw new Error('A run needs a goal.');
  ensureDir(runsDir(cwd));
  const base = `${today(now)}-${slugify(goal)}`;
  let id = base;
  for (let n = 2; exists(runDir(cwd, id)); n++) id = `${base}-${n}`;
  const dir = ensureDir(runDir(cwd, id));
  ensureDir(path.join(dir, 'tasks'));
  ensureDir(path.join(dir, 'outbox'));
  fs.writeFileSync(path.join(dir, 'goal.md'), `# Goal\n\n${String(goal).trim()}\n\nIssued: ${now.toISOString()}\n`);
  const plan = {
    id,
    goal: String(goal).trim(),
    phase: 'planning',
    created: now.toISOString(),
    constraints: [],
    tasks: [],
  };
  writeJSON(planPath(cwd, id), plan);
  return { id, dir, plan };
}

export function loadPlan(cwd, id) {
  const p = planPath(cwd, id);
  if (!exists(p)) throw new Error(`No run called ${id}. Try: optrix runs`);
  return readJSON(p);
}

export function savePlan(cwd, plan) { writeJSON(planPath(cwd, plan.id), plan); }

export function listRuns(cwd) {
  const d = runsDir(cwd);
  if (!exists(d)) return [];
  return fs.readdirSync(d)
    .filter((n) => exists(planPath(cwd, n)))
    .map((n) => {
      const p = readJSON(planPath(cwd, n), null);
      if (!p) return null;
      const t = p.tasks || [];
      return {
        id: n,
        goal: p.goal,
        phase: p.phase,
        verdict: p.verdict || null,
        created: p.created,
        tasks: t.length,
        done: t.filter((x) => x.status === 'done').length,
        failed: t.filter((x) => x.status === 'failed').length,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.created < b.created ? 1 : -1));
}

export function resolveRunId(cwd, idOrLatest) {
  if (idOrLatest && idOrLatest !== 'latest') return idOrLatest;
  const open = listRuns(cwd).find((r) => r.phase !== 'closed') || listRuns(cwd)[0];
  if (!open) throw new Error('No runs yet. Start one with: optrix new "<goal>"');
  return open.id;
}

/** Validate a plan. Returns { errors, warnings }. */
export function validatePlan(plan, crew = allCrew()) {
  const errors = [];
  const warnings = [];
  const tasks = plan.tasks || [];
  if (!plan.goal) errors.push('Plan has no goal.');
  if (!tasks.length) errors.push('Plan has no tasks.');
  const ids = new Set();
  for (const t of tasks) {
    if (!t.id) { errors.push('A task is missing its id.'); continue; }
    if (ids.has(t.id)) errors.push(`Duplicate task id ${t.id}.`);
    ids.add(t.id);
    if (!t.title) errors.push(`${t.id}: missing title.`);
    if (!t.owner) errors.push(`${t.id}: missing owner.`);
    else if (!crew.includes(t.owner) && t.owner !== 'orchestrator') errors.push(`${t.id}: owner "${t.owner}" is not on the crew (${crew.join(', ')}).`);
    if (!Array.isArray(t.acceptance) || !t.acceptance.length) errors.push(`${t.id}: needs at least one acceptance criterion, so the reviewer has something to check.`);
    if (t.status && !TASK_STATES.includes(t.status)) errors.push(`${t.id}: unknown status ${t.status}.`);
    if (t.outward && !t.approval) warnings.push(`${t.id}: outward action without "approval": "required". It will be staged in the outbox only.`);
  }
  for (const t of tasks) {
    for (const d of t.deps || []) if (!ids.has(d)) errors.push(`${t.id}: depends on unknown task ${d}.`);
    if ((t.deps || []).includes(t.id)) errors.push(`${t.id}: depends on itself.`);
  }
  if (!errors.length) {
    const cyc = findCycle(tasks);
    if (cyc) errors.push(`Dependency cycle: ${cyc.join(' -> ')}.`);
  }
  if (tasks.length > 15) warnings.push(`${tasks.length} tasks. Large plans drift; consider splitting the goal.`);
  if (tasks.length && !tasks.some((t) => t.owner === 'reviewer')) warnings.push('No reviewer task. Every run should end with an independent review.');
  return { errors, warnings };
}

function findCycle(tasks) {
  const deps = new Map(tasks.map((t) => [t.id, t.deps || []]));
  const state = new Map();
  const stack = [];
  const visit = (id) => {
    state.set(id, 1); stack.push(id);
    for (const d of deps.get(id) || []) {
      if (state.get(d) === 1) return [...stack.slice(stack.indexOf(d)), d];
      if (!state.get(d)) { const c = visit(d); if (c) return c; }
    }
    state.set(id, 2); stack.pop();
    return null;
  };
  for (const t of tasks) if (!state.get(t.id)) { const c = visit(t.id); if (c) return c; }
  return null;
}

/** Group unfinished tasks into waves that can run in parallel. */
export function waves(plan) {
  const tasks = plan.tasks || [];
  const settled = new Set(tasks.filter((t) => t.status === 'done' || t.status === 'skipped').map((t) => t.id));
  const remaining = tasks.filter((t) => !settled.has(t.id));
  const out = [];
  const placed = new Set(settled);
  let guard = 0;
  while (remaining.some((t) => !placed.has(t.id)) && guard++ < 1000) {
    const wave = remaining.filter((t) => !placed.has(t.id) && (t.deps || []).every((d) => placed.has(d)));
    if (!wave.length) break;
    out.push(wave.map((t) => t.id));
    for (const t of wave) placed.add(t.id);
  }
  return out;
}

/** Tasks that can start right now. */
export function ready(plan) {
  const done = new Set((plan.tasks || []).filter((t) => t.status === 'done' || t.status === 'skipped').map((t) => t.id));
  return (plan.tasks || []).filter((t) => (t.status || 'pending') === 'pending' && (t.deps || []).every((d) => done.has(d)));
}

export function setTask(cwd, id, taskId, status, note) {
  if (!TASK_STATES.includes(status)) throw new Error(`Status must be one of ${TASK_STATES.join(', ')}.`);
  const plan = loadPlan(cwd, id);
  const t = (plan.tasks || []).find((x) => x.id === taskId);
  if (!t) throw new Error(`Run ${id} has no task ${taskId}.`);
  t.status = status;
  t.updated = new Date().toISOString();
  if (note) t.note = note;
  if (plan.phase === 'planning' && status !== 'pending') plan.phase = 'executing';
  savePlan(cwd, plan);
  return t;
}

export function closeRun(cwd, id, verdict, summary) {
  if (!['pass', 'partial', 'fail'].includes(verdict)) throw new Error('Verdict must be pass, partial or fail.');
  const plan = loadPlan(cwd, id);
  plan.phase = 'closed';
  plan.verdict = verdict;
  plan.closed = new Date().toISOString();
  if (summary) plan.summary = summary;
  savePlan(cwd, plan);
  return plan;
}

export function outbox(cwd, id) {
  const d = path.join(runDir(cwd, id), 'outbox');
  if (!exists(d)) return [];
  return fs.readdirSync(d).filter((f) => !f.startsWith('.')).map((f) => path.join(d, f));
}

export function addLesson(cwd, text, { agent, run } = {}) {
  if (!text || !String(text).trim()) throw new Error('A lesson needs text.');
  const tags = [agent && `@${agent}`, run && `run:${run}`].filter(Boolean).join(' ');
  const line = `- ${today()} ${String(text).trim().replace(/\s+/g, ' ')}${tags ? ` (${tags})` : ''}\n`;
  const f = ox(cwd, 'logbook', 'lessons.md');
  if (!exists(f)) append(f, '# Lessons\n\nWhat the fleet has learned. Newest last. The memory helper keeps it short.\n\n');
  append(f, line);
  return line.trim();
}
