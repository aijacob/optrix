// The run report as one self-contained HTML page. Real numbers from the log, nothing invented.
import fs from 'node:fs';
import path from 'node:path';
import { ox, PKG_ROOT } from './util.mjs';
import { allEvents, stats } from './ledger.mjs';
import { listRuns, loadPlan } from './runs.mjs';
import { listImprovements } from './improve.mjs';
import { crewList } from './crew.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function buildReport(cwd, { days = 30 } = {}) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const events = allEvents(cwd, { since });
  const s = stats(events);
  const runs = listRuns(cwd).filter((r) => r.created >= since);
  const improvements = listImprovements(cwd);
  const crew = crewList(cwd);
  const guardEvents = events.filter((e) => e.ev === 'tool' && (e.decision === 'deny' || e.decision === 'ask')).slice(-25).reverse();
  const project = path.basename(cwd);

  const bar = (n, max) => `<span class="bar"><i style="width:${max && n ? Math.max(2, Math.round((n / max) * 100)) : 0}%"></i></span>`;
  const agentMax = Math.max(0, ...Object.values(s.byAgent));

  const mark = (f) => { try { return fs.readFileSync(path.join(PKG_ROOT, 'assets', f), 'utf8').replace(/<\?xml[^>]*>/, '').replace('<svg ', '<svg class="wm" '); } catch { return '<b>OPTRIX</b>'; } };
  const runRows = runs.map((r) => {
    const plan = loadPlan(cwd, r.id);
    const chips = (plan.tasks || []).map((t) => `<span class="chip ${esc(t.status || 'pending')}" title="${esc(t.title)}">${esc(t.id)} ${esc(t.owner)}</span>`).join('');
    return `<tr><td class="mono">${esc(r.id)}</td><td>${esc(r.goal)}</td><td><span class="tag ${esc(r.verdict || r.phase)}">${esc(r.verdict || r.phase)}</span></td><td class="num">${r.done}/${r.tasks}</td><td>${chips}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="empty">No runs in this window. Start one with /optrix:run.</td></tr>';

  const crewRows = crew.map((c) => `<tr class="${c.enabled ? '' : 'off'}"><td class="mono">${esc(c.name)}</td><td>${esc(c.division)}</td><td>${esc(c.role)}</td><td class="mono">${esc(c.version)}</td><td class="num">${s.byAgent[c.name] || 0}</td><td>${bar(s.byAgent[c.name] || 0, agentMax)}</td></tr>`).join('');

  const guardRows = guardEvents.map((e) => `<tr><td class="mono">${esc(e.ts.slice(0, 16).replace('T', ' '))}</td><td><span class="tag ${esc(e.decision)}">${esc(e.decision)}</span></td><td class="mono">${esc(e.rule)}</td><td class="mono">${esc(e.tool)}</td><td class="mono small">${esc(e.summary)}</td></tr>`).join('')
    || '<tr><td colspan="5" class="empty">The guard has not had to step in.</td></tr>';

  const improveRows = improvements.map((r) => `<tr><td class="mono">${esc(r.id)}</td><td>${esc(r.agent)}</td><td><span class="tag ${esc(r.status)}">${esc(r.status)}</span></td><td class="mono">${esc(r.version || '')}</td></tr>`).join('')
    || '<tr><td colspan="4" class="empty">No improvements yet.</td></tr>';

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OPTRIX report: ${esc(project)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Unbounded:wght@700&family=JetBrains+Mono:wght@400;500&family=Inter:wght@400;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#f4f1ea;--ink:#0b0f19;--muted:#5d6470;--line:#ddd6c8;--card:#fbf9f4;--navy:#0b0f19;--brass:#ff5a1f;--ok:#22804f;--warn:#b5650d;--bad:#c2341f}
@media (prefers-color-scheme:dark){:root{--bg:#0b0f19;--ink:#f4f1ea;--muted:#98a0ab;--line:#222a3a;--card:#111725;--navy:#f4f1ea;--brass:#ff6a33;--ok:#5cbf86;--warn:#f0a050;--bad:#ff7a66}}
.wm{height:34px;width:auto;display:block}.wm-dark{display:none}@media (prefers-color-scheme:dark){.wm-light{display:none}.wm-dark{display:block}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 Inter,system-ui,sans-serif}
.wrap{max-width:1120px;margin:0 auto;padding:40px 16px 64px}
header{display:flex;justify-content:space-between;align-items:end;gap:16px;flex-wrap:wrap;border-bottom:2px solid var(--navy);padding-bottom:14px}
h1{font:700 30px/1.1 'Unbounded',sans-serif;letter-spacing:0;margin:0;color:var(--navy)}
h2{font:700 18px/1.2 'Unbounded',sans-serif;margin:36px 0 10px;color:var(--navy)}
.mono{font-family:'JetBrains Mono',ui-monospace,monospace}.small{font-size:12px;color:var(--muted)}
.meta{color:var(--muted);font-family:'JetBrains Mono',monospace;font-size:13px;text-align:right}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:20px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:12px 14px}
.kpi b{display:block;font:700 28px/1.1 'Unbounded',sans-serif}.kpi span{color:var(--muted);font-size:13px}
.scroll{overflow-x:auto;border:1px solid var(--line);border-radius:6px;background:var(--card)}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font:600 12px 'JetBrains Mono',monospace;color:var(--muted);text-transform:none}tr:last-child td{border-bottom:0}
.num{text-align:right;font-variant-numeric:tabular-nums}.empty{color:var(--muted);text-align:center;padding:18px}
tr.off td{opacity:.45}
.bar{display:inline-block;width:120px;height:6px;background:var(--line);border-radius:3px;overflow:hidden}.bar i{display:block;height:100%;background:var(--brass)}
.tag,.chip{display:inline-block;font:12px 'JetBrains Mono',monospace;padding:1px 7px;border-radius:3px;border:1px solid var(--line);margin:1px 2px 1px 0;white-space:nowrap}
.pass,.done,.applied,.ready{color:var(--ok);border-color:currentColor}
.fail,.failed,.deny,.rejected,.blocked{color:var(--bad);border-color:currentColor}
.ask,.partial,.running,.executing,.reviewing{color:var(--warn);border-color:currentColor}
footer{margin-top:40px;color:var(--muted);font-size:13px}
</style></head><body><div class="wrap">
<header><div><span class="wm-light">${mark('optrix-wordmark.svg')}</span><span class="wm-dark">${mark('optrix-wordmark-dark.svg')}</span><h1 style="margin-top:14px">${esc(project)}</h1></div>
<div class="meta">last ${days} days<br>generated ${esc(new Date().toISOString().slice(0, 16).replace('T', ' '))} UTC</div></header>
<div class="kpis">
<div class="kpi"><b>${runs.length}</b><span>runs</span></div>
<div class="kpi"><b>${runs.filter((r) => r.verdict === 'pass').length}</b><span>reviewed and passed</span></div>
<div class="kpi"><b>${s.tools}</b><span>tool calls logged</span></div>
<div class="kpi"><b>${s.jobs}</b><span>helper jobs finished</span></div>
<div class="kpi"><b>${s.asks}</b><span>times it asked you</span></div>
<div class="kpi"><b>${s.denies}</b><span>actions blocked</span></div>
<div class="kpi"><b>${s.taints}</b><span>injection tripwires</span></div>
</div>
<h2>Runs</h2><div class="scroll"><table><tr><th>run</th><th>goal</th><th>status</th><th class="num">tasks</th><th>crew</th></tr>${runRows}</table></div>
<h2>Helpers</h2><div class="scroll"><table><tr><th>helper</th><th>division</th><th>role</th><th>version</th><th class="num">calls</th><th></th></tr>${crewRows}</table></div>
<h2>Guard activity</h2><div class="scroll"><table><tr><th>when</th><th>decision</th><th>rule</th><th>tool</th><th>what</th></tr>${guardRows}</table></div>
<h2>Improvements</h2><div class="scroll"><table><tr><th>id</th><th>helper</th><th>status</th><th>version</th></tr>${improveRows}</table></div>
<footer>Every number on this page is counted from .optrix/ledger and .optrix/runs. Nothing is estimated.</footer>
</div></body></html>`;
  return html;
}

export function writeReport(cwd, opts) {
  const out = ox(cwd, 'report.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buildReport(cwd, opts));
  return out;
}

