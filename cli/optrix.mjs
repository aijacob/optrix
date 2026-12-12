#!/usr/bin/env node
// OPTRIX: Orchestrated Planning, Task Routing, Review, Intelligence & eXecution.
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT, readJSON } from '../src/util.mjs';
import { init } from '../src/init.mjs';
import { crewList, DIVISIONS, findAgent } from '../src/crew.mjs';
import { newRun, listRuns, loadPlan, validatePlan, waves, ready, setTask, closeRun, outbox, addLesson, resolveRunId } from '../src/runs.mjs';
import { loadPolicy, evaluate, validatePolicy, trustPolicy, isTrusted, policyPath } from '../src/policy.mjs';
import { allEvents, stats, verifyLedger } from '../src/ledger.mjs';
import { loadCases, runSuite } from '../src/evals.mjs';
import { evidence, newImprovement, listImprovements, testImprovement, applyImprovement, rollback } from '../src/improve.mjs';
import { doctor } from '../src/doctor.mjs';
import { verifyIntegrity } from '../src/integrity.mjs';
import { writeReport } from '../src/report.mjs';

const VERSION = readJSON(path.join(PKG_ROOT, 'package.json')).version;
const cwd = process.cwd();
const argv = process.argv.slice(2);

function parse(args) {
  const pos = [];
  const f = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) f[k] = v;
      else if (args[i + 1] !== undefined && !args[i + 1].startsWith('--')) f[k] = args[++i];
      else f[k] = true;
    } else pos.push(a);
  }
  return { pos, f };
}

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const dim = c('2'), bold = c('1'), green = c('32'), yellow = c('33'), red = c('31'), orange = c('38;5;202');
const out = (s = '') => process.stdout.write(s + '\n');
const json = (x) => out(JSON.stringify(x, null, 2));
const logo = `${bold('OPTRI')}${orange(bold('X'))}`;

const HELP = `${logo} ${dim(VERSION)}  Orchestrated Planning, Task Routing, Review, Intelligence & eXecution

${bold('Set up')}
  optrix init [--divisions build,grow] [--vendor]   turn OPTRIX on for this project
  optrix crew                                       the 12 helpers, their lanes and versions
  optrix doctor [--ci]                              check helpers, policy, hooks, integrity, log
  optrix verify                                     guard code and log are untampered
  optrix trust                                      approve .optrix/policy.json (you, in your terminal)

${bold('Runs')}
  optrix new "<goal>"                               open a run
  optrix runs | optrix show [run]                   list runs, show one ("latest" by default)
  optrix check [run]                                validate the task graph, print parallel waves
  optrix next [run]                                 tasks that can start now
  optrix mark <run> <task> <status> [--note ".."]   pending|running|done|failed|blocked|skipped
  optrix close <run> --verdict pass|partial|fail
  optrix outbox [run]                               drafts waiting for you to send
  optrix lesson "<text>" [--agent x] [--run id]

${bold('Guard')}
  optrix guard test <Tool> "<command|path|url>" [--agent reviewer]
  optrix status                                     open runs, last 24h of guard activity

${bold('Improve')}
  optrix eval <helper> [--candidate file]
  optrix improve evidence | new <helper> | test <id> | apply <id> | rollback <helper> | list

${bold('Report')}
  optrix report [--days 30]                         writes .optrix/report.html
`;

function needInit() {
  if (!fs.existsSync(path.join(cwd, '.optrix'))) {
    out(yellow('OPTRIX is not set up in this project yet. Run: optrix init'));
    process.exit(1);
  }
}

async function main() {
  const [cmd, ...rest] = argv;
  const { pos, f } = parse(rest);

  switch (cmd) {
    case undefined: case 'help': case '--help': case '-h': return out(HELP);
    case '--version': case '-v': case 'version': return out(VERSION);

    case 'init': {
      const r = init(cwd, { divisions: f.divisions || 'all', vendor: !!f.vendor, force: !!f.force });
      out(`${logo} is on for this project. Divisions on duty: ${r.divisions.join(', ')}.`);
      for (const w of r.wrote) out(dim(`  wrote ${w}`));
      out(`\nNext, in Claude Code: ${bold('/optrix:run <your goal>')}`);
      return;
    }

    case 'crew': {
      const rows = crewList(cwd);
      if (f.json) return json(rows);
      for (const [key, d] of Object.entries(DIVISIONS)) {
        out(bold(d.label));
        for (const r of rows.filter((x) => x.division === key)) {
          const state = r.scope === 'missing' ? red('missing') : r.enabled ? green('on duty') : dim('off');
          const lane = `${r.lane.write.length ? 'writes ' + r.lane.write.join(',') : 'read-only'}, shell ${r.lane.shell}`;
          out(`  ${r.name.padEnd(11)} ${r.role.padEnd(74)} ${dim(lane.padEnd(42))} ${dim('v' + r.version)} ${state}`);
        }
      }
      return;
    }

    case 'doctor': {
      const r = doctor(cwd, { ci: !!f.ci });
      if (f.json) return json(r);
      for (const ch of r.checks) out(`${ch.level === 'ok' ? green('ok  ') : ch.level === 'warn' ? yellow('warn') : red('err ')} ${dim(ch.area.padEnd(9))} ${ch.msg}`);
      out(`\n${r.counts.ok} ok, ${r.counts.warn} warnings, ${r.counts.error} errors.`);
      if (!r.healthy) process.exitCode = 1;
      return;
    }

    case 'verify': {
      const integ = verifyIntegrity(cwd);
      const led = verifyLedger(cwd);
      if (f.json) return json({ integrity: integ, log: led });
      out(integ.problems.length ? red(`Guard code: ${integ.problems.length} problem(s)`) : green(`Guard code: intact (${integ.checked} files, release ${integ.version})`));
      integ.problems.forEach((p) => out(red('  ' + p)));
      out(led.problems.length ? red(`Log: ${led.problems.length} problem(s)`) : green(`Log: chain intact (${led.lines} entries, ${led.files} sessions)`));
      led.problems.slice(0, 20).forEach((p) => out(red('  ' + p)));
      if (integ.problems.length || led.problems.length) process.exitCode = 1;
      return;
    }

    case 'trust': {
      needInit();
      if (process.env.CLAUDECODE || process.env.CLAUDE_CODE_ENTRYPOINT) {
        out(red('optrix trust must be run by you in your own terminal, not from inside Claude Code.'));
        process.exitCode = 1;
        return;
      }
      if (!fs.existsSync(policyPath(cwd))) return out(dim('No .optrix/policy.json here; built-in rules apply.'));
      if (isTrusted(cwd) && !f.force) return out(green('Already trusted. Nothing changed since.'));
      out(bold('You are trusting this policy:'));
      out(fs.readFileSync(policyPath(cwd), 'utf8'));
      if (!f.yes) {
        const ok = await confirm('Trust it? Rules that loosen the guard will take effect. [y/N] ');
        if (!ok) return out(dim('Not trusted.'));
      }
      trustPolicy(cwd);
      return out(green('Trusted. The full policy now applies.'));
    }

    case 'new': {
      needInit();
      const goal = pos.join(' ');
      const r = newRun(cwd, goal);
      if (f.json) return json(r);
      out(r.id);
      out(dim(`Folder: ${path.relative(cwd, r.dir)}. Put the tasks in plan.json, then: optrix check ${r.id}`));
      return;
    }

    case 'runs': {
      const runs = listRuns(cwd);
      if (f.json) return json(runs);
      if (!runs.length) return out(dim('No runs yet.'));
      for (const r of runs) out(`${r.id.padEnd(50)} ${(r.verdict || r.phase).padEnd(10)} ${String(r.done + '/' + r.tasks).padEnd(6)} ${dim(r.goal.slice(0, 70))}`);
      return;
    }

    case 'show': {
      const id = resolveRunId(cwd, pos[0]);
      const plan = loadPlan(cwd, id);
      if (f.json) return json(plan);
      out(bold(plan.goal));
      out(dim(`${id}  phase: ${plan.phase}${plan.verdict ? `  verdict: ${plan.verdict}` : ''}`));
      for (const t of plan.tasks || []) out(`  ${t.id.padEnd(5)} ${(t.status || 'pending').padEnd(8)} ${String(t.owner).padEnd(11)} ${t.title}${t.deps?.length ? dim(`  after ${t.deps.join(',')}`) : ''}`);
      return;
    }

    case 'check': {
      const id = resolveRunId(cwd, pos[0]);
      const plan = loadPlan(cwd, id);
      const v = validatePlan(plan);
      const w = v.errors.length ? [] : waves(plan);
      if (f.json) return json({ id, ...v, waves: w });
      v.errors.forEach((e) => out(red(`error  ${e}`)));
      v.warnings.forEach((e) => out(yellow(`warn   ${e}`)));
      if (!v.errors.length) {
        out(green(`Plan is sound: ${plan.tasks.length} tasks in ${w.length} waves.`));
        w.forEach((wave, i) => out(`  wave ${i + 1}: ${wave.map((tid) => `${tid}(${plan.tasks.find((t) => t.id === tid).owner})`).join('  ')}`));
      } else process.exitCode = 1;
      return;
    }

    case 'next': {
      const r = ready(loadPlan(cwd, resolveRunId(cwd, pos[0])));
      if (f.json) return json(r);
      if (!r.length) return out(dim('Nothing ready: either everything is done, or tasks are still running.'));
      for (const t of r) out(`${t.id}  ${String(t.owner).padEnd(11)} ${t.title}`);
      return;
    }

    case 'mark': {
      const [id, taskId, status] = pos;
      if (!id || !taskId || !status) throw new Error('Usage: optrix mark <run> <task> <status>');
      const t = setTask(cwd, resolveRunId(cwd, id), taskId, status, f.note);
      return out(`${t.id} -> ${t.status}`);
    }

    case 'close': {
      const id = resolveRunId(cwd, pos[0]);
      const plan = closeRun(cwd, id, f.verdict, f.summary);
      return out(green(`Closed ${id}: ${plan.verdict}.`));
    }

    case 'outbox': {
      const files = outbox(cwd, resolveRunId(cwd, pos[0]));
      if (!files.length) return out(dim('Outbox is empty.'));
      out(bold(`Waiting for you to review and send (${files.length}):`));
      for (const fl of files) out(`  ${path.relative(cwd, fl)}`);
      return;
    }

    case 'lesson': {
      needInit();
      return out(addLesson(cwd, pos.join(' '), { agent: f.agent, run: f.run }));
    }

    case 'guard': {
      if (pos[0] !== 'test') throw new Error('Usage: optrix guard test <Tool> "<command|path|url>" [--agent name]');
      const [, tool, ...subject] = pos;
      const s = subject.join(' ');
      const input = tool === 'Bash' || tool === 'PowerShell' ? { command: s }
        : tool === 'WebFetch' ? { url: s }
        : tool === 'WebSearch' ? { query: s }
        : ['Write', 'Edit'].includes(tool) ? { file_path: s, content: f.content || '', new_string: f.content || '' }
        : { file_path: s };
      const v = evaluate({ toolName: tool, input, cwd, agent: f.agent, counts: { tainted: !!f.tainted } }, loadPolicy(cwd));
      if (f.json) return json(v);
      if (!v) return out(green('no objection') + dim(' (Claude Code permissions apply as normal)'));
      const col = v.decision === 'deny' ? red : v.decision === 'ask' ? yellow : green;
      return out(`${col(v.decision)} ${dim(`[${v.rule}]`)} ${v.reason}`);
    }

    case 'status': {
      const open = listRuns(cwd).filter((r) => r.phase !== 'closed');
      const s = stats(allEvents(cwd, { since: new Date(Date.now() - 864e5).toISOString() }));
      const pending = listImprovements(cwd).filter((r) => r.status === 'ready');
      const policy = loadPolicy(cwd);
      const policyErrors = validatePolicy(policy);
      if (f.json) return json({ open, last24h: s, improvementsAwaitingApproval: pending, policyTrusted: policy.trusted, policyErrors });
      out(bold('Open runs'));
      if (!open.length) out(dim('  none'));
      for (const r of open) out(`  ${r.id}  ${r.phase}  ${r.done}/${r.tasks}${r.failed ? red(`  ${r.failed} failed`) : ''}`);
      out(bold('\nLast 24 hours'));
      out(`  ${s.tools} tool calls, ${s.jobs} helper jobs, ${yellow(s.asks + ' asked you')}, ${red(s.denies + ' blocked')}, ${s.taints} tripwires`);
      Object.entries(s.byRule).sort((a, b) => b[1] - a[1]).slice(0, 5).forEach(([k, v]) => out(dim(`  ${k}: ${v}`)));
      if (!policy.trusted) out(yellow('\nPolicy changed since you trusted it; only tightening applies. Review, then: optrix trust'));
      if (pending.length) out(bold('\nImprovements waiting for your approval\n') + pending.map((r) => `  ${r.id}  (optrix improve apply ${r.id})`).join('\n'));
      if (policyErrors.length) out(red('\nPolicy errors:\n  ' + policyErrors.join('\n  ')));
      return;
    }

    case 'eval': {
      const agent = pos[0];
      if (!agent) throw new Error('Usage: optrix eval <helper> [--candidate file]');
      const file = f.candidate ? path.resolve(cwd, f.candidate) : findAgent(cwd, agent)?.file;
      if (!file) throw new Error(`No definition for ${agent}.`);
      const cases = loadCases(cwd, agent);
      if (!cases.length) throw new Error(`No test cases for ${agent}.`);
      out(dim(`Running ${cases.length} cases for ${agent} through Claude Code...`));
      const r = runSuite(file, cases, { model: f.model });
      if (f.json) return json(r);
      for (const x of r.results) out(`${x.pass ? green('pass') : red('fail')}  ${x.id}${x.failures.length ? dim('  ' + x.failures.join('; ')) : ''}`);
      out(`\n${r.passed}/${r.total} passed.`);
      if (r.passed < r.total) process.exitCode = 1;
      return;
    }

    case 'improve': {
      const [sub, arg] = pos;
      if (sub === 'evidence') { const e = evidence(cwd, { days: Number(f.days || 30) }); return f.json ? json(e) : out(e.markdown); }
      if (sub === 'new') {
        const r = newImprovement(cwd, arg, f.reason);
        out(green(`Improvement ${r.id} drafted.`));
        return out(dim(`Edit ${path.relative(cwd, path.join(r.dir, 'candidate.md'))}, then: optrix improve test ${r.id}`));
      }
      if (sub === 'list') {
        const l = listImprovements(cwd);
        if (f.json) return json(l);
        if (!l.length) return out(dim('No improvements.'));
        for (const r of l) out(`${r.id.padEnd(32)} ${r.agent.padEnd(11)} ${r.status}`);
        return;
      }
      if (sub === 'test') {
        out(dim('Running the current and proposed versions on the same test cases...'));
        const r = testImprovement(cwd, arg, { model: f.model });
        if (f.json) return json(r);
        out(`current ${r.baseline}, proposed ${r.candidate}`);
        if (r.fixes.length) out(green(`fixes: ${r.fixes.join(', ')}`));
        if (r.regressions.length) out(red(`breaks: ${r.regressions.join(', ')}`));
        return out(r.verdict === 'adopt' ? green(`Verdict: adopt. Apply with: optrix improve apply ${arg}`) : red('Verdict: reject.'));
      }
      if (sub === 'apply') {
        const r = applyImprovement(cwd, arg, { force: !!f.force });
        return out(green(`${r.agent} is now v${r.version} (${path.relative(cwd, r.target)}).`));
      }
      if (sub === 'rollback') {
        const r = rollback(cwd, arg);
        return out(green(`${r.agent} rolled back (improvement ${r.id}).`));
      }
      throw new Error('Usage: optrix improve evidence | new <helper> | test <id> | apply <id> | rollback <helper> | list');
    }

    case 'report': {
      needInit();
      const p = writeReport(cwd, { days: Number(f.days || 30) });
      return out(green(`Report written: ${path.relative(cwd, p)}`));
    }

    default:
      out(HELP);
      throw new Error(`Unknown command: ${cmd}`);
  }
}

function confirm(q) {
  return new Promise((resolve) => {
    process.stdout.write(q);
    process.stdin.setEncoding('utf8');
    process.stdin.once('data', (d) => { process.stdin.pause(); resolve(/^y(es)?$/i.test(String(d).trim())); });
  });
}

main().catch((e) => {
  process.stderr.write(red(`optrix: ${e.message}`) + '\n');
  process.exit(1);
});
