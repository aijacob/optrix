import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newRun, loadPlan, savePlan, validatePlan, waves, ready, setTask, closeRun, listRuns, addLesson, resolveRunId } from '../src/runs.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'optrix-runs-'));

const T = (id, owner, deps = [], extra = {}) => ({ id, title: `task ${id}`, owner, deps, acceptance: ['it works'], status: 'pending', ...extra });

test('new run creates a readable folder with unique ids', () => {
  const cwd = tmp();
  const a = newRun(cwd, 'Launch the Q1 landing page');
  const b = newRun(cwd, 'Launch the Q1 landing page');
  assert.notEqual(a.id, b.id);
  assert.ok(a.id.endsWith('launch-the-q1-landing-page'));
  for (const f of ['goal.md', 'plan.json', 'tasks', 'outbox']) assert.ok(fs.existsSync(path.join(a.dir, f)), f);
  assert.equal(loadPlan(cwd, a.id).phase, 'planning');
});

test('validation catches the usual plan mistakes', () => {
  const plan = { goal: 'x', tasks: [T('T1', 'planner'), T('T1', 'pirate', ['T9']), { id: 'T3', title: 't', owner: 'writer', deps: [] }] };
  const { errors } = validatePlan(plan);
  assert.ok(errors.some((e) => e.includes('Duplicate')));
  assert.ok(errors.some((e) => e.includes('pirate')));
  assert.ok(errors.some((e) => e.includes('unknown task T9')));
  assert.ok(errors.some((e) => e.includes('acceptance')));
});

test('cycles are detected', () => {
  const { errors } = validatePlan({ goal: 'x', tasks: [T('A', 'builder', ['C']), T('B', 'builder', ['A']), T('C', 'builder', ['B'])] });
  assert.ok(errors.some((e) => e.startsWith('Dependency cycle')));
});

test('warnings for missing review and unapproved outward tasks', () => {
  const { errors, warnings } = validatePlan({ goal: 'x', tasks: [T('T1', 'sales', [], { outward: true })] });
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((w) => w.includes('reviewer')));
  assert.ok(warnings.some((w) => w.includes('outbox')));
});

test('waves group independent work for parallel dispatch', () => {
  const plan = { goal: 'x', tasks: [
    T('T1', 'researcher'), T('T2', 'researcher'), T('T3', 'planner', ['T1', 'T2']),
    T('T4', 'builder', ['T3']), T('T5', 'writer', ['T3']), T('T6', 'reviewer', ['T4', 'T5']),
  ] };
  assert.deepEqual(waves(plan), [['T1', 'T2'], ['T3'], ['T4', 'T5'], ['T6']]);
  plan.tasks[0].status = 'done';
  assert.deepEqual(ready(plan).map((t) => t.id), ['T2']);
  plan.tasks[1].status = 'done';
  assert.deepEqual(ready(plan).map((t) => t.id), ['T3']);
});

test('task updates move the run into executing, close records the verdict', () => {
  const cwd = tmp();
  const { id } = newRun(cwd, 'x');
  const plan = loadPlan(cwd, id);
  plan.tasks = [T('T1', 'builder'), T('T2', 'reviewer', ['T1'])];
  savePlan(cwd, plan);
  setTask(cwd, id, 'T1', 'done', 'built');
  assert.equal(loadPlan(cwd, id).phase, 'executing');
  assert.throws(() => setTask(cwd, id, 'T1', 'finished'));
  assert.throws(() => setTask(cwd, id, 'T9', 'done'));
  closeRun(cwd, id, 'pass', 'shipped');
  const r = listRuns(cwd)[0];
  assert.equal(r.verdict, 'pass');
  assert.equal(r.done, 1);
  assert.equal(resolveRunId(cwd), id);
});

test('lessons append to the logbook with tags', () => {
  const cwd = tmp();
  const line = addLesson(cwd, 'Run the build before claiming the site works', { agent: 'builder', run: 'R1' });
  assert.match(line, /^- \d{4}-\d{2}-\d{2} Run the build .* \(@builder run:R1\)$/);
  assert.ok(fs.readFileSync(path.join(cwd, '.optrix/logbook/lessons.md'), 'utf8').includes('# Lessons'));
});
