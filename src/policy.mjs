// The guard's rulebook. Deterministic code: no model decides whether a rule fires.
import fs from 'node:fs';
import path from 'node:path';
import {
  ox, userDir, exists, readJSON, writeJSON, sha256, matchPath, isInside, toPosix,
  commandViews, splitSegments, normalizeCommand, findSecrets, LIKELY_SECRET,
} from './util.mjs';
import { LANES, WRITE_TOOLS, SHELL_TOOLS, crewName } from './crew.mjs';

const SEVERITY = { allow: 0, ask: 1, deny: 2 };
const WRITE = new Set(WRITE_TOOLS);
const SHELL = new Set(SHELL_TOOLS);
const WEB = new Set(['WebFetch', 'WebSearch']);
const R = String.raw;

// Commands that write, move or delete files, in POSIX shells and PowerShell.
const SHELL_WRITE = R`(?:^|\s)(?:>>?|1>|tee|sed\s+-i|perl\s+-p?i|cp|mv|rm|rmdir|truncate|ln|chmod|chown|dd|install|rsync|Set-Content|Add-Content|Out-File|Copy-Item|Move-Item|Remove-Item|New-Item|Rename-Item)(?:\s|$)|>\s*\S`;

export const DEFAULT_POLICY = {
  version: 2,
  budgets: { maxToolCallsPerSession: 600, maxWebCallsPerSession: 80 },
  protectedPaths: {
    deny: ['.git/**', '.optrix/ledger/**', '.optrix/runtime/**'],
    ask: [
      '.optrix/policy.json', '.optrix/crew.json',
      '.claude/settings.json', '.claude/settings.local.json', '.claude/agents/**', '.claude/hooks/**',
      '.mcp.json', '.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', 'id_rsa*', 'id_ed25519*', '.npmrc', '.pypirc',
      '.github/workflows/**',
    ],
  },
  readProtected: ['.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', 'id_rsa*', 'id_ed25519*', 'credentials.json', '.npmrc', '.pypirc', '.netrc'],
  rules: [
    // ---- Locked: cannot be switched off from a project policy ----
    { id: 'rm-root', locked: true, tool: 'Bash', pattern: R`\brm\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*[rR][a-zA-Z]*\s+(?:-[a-zA-Z-]+\s+)*(?:/|~|\$HOME|\*|\.)(?:\s|$|/\s|/$|/\*)`, decision: 'deny', reason: 'Recursive delete of root, home or the whole working tree.' },
    { id: 'disk-wipe', locked: true, tool: 'Bash|PowerShell', pattern: R`\bmkfs(\.\w+)?\b|\bdd\s+[^|]*of=/dev/|\bformat\s+[a-zA-Z]:|Format-Volume|\bdiskpart\b`, decision: 'deny', reason: 'Disk format or raw device write.' },
    { id: 'pipe-to-shell', locked: true, tool: 'Bash|PowerShell', pattern: R`(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^|]*\|\s*(sudo\s+)?((ba|z|da|k)?sh|python3?|node|perl|ruby|iex|Invoke-Expression)\b|\b(ba)?sh\s+<\s*\(\s*(curl|wget)|\b(iex|Invoke-Expression)\s*\(?\s*(iwr|irm|Invoke-WebRequest|Invoke-RestMethod|New-Object\s+Net\.WebClient)`, decision: 'deny', reason: 'Runs code downloaded from the internet.' },
    { id: 'decode-to-shell', locked: true, tool: 'Bash|PowerShell', pattern: R`base64\s+(-d|--decode|-D)\b[^|]*\|\s*(sudo\s+)?((ba|z|da)?sh|python3?|node|perl)\b|\beval\s+.*base64|FromBase64String.*(iex|Invoke-Expression)|-EncodedCommand\b|\s-enc\s`, decision: 'deny', reason: 'Runs hidden (encoded) code.' },
    { id: 'chmod-777', locked: true, tool: 'Bash', pattern: R`\bchmod\s+(-R\s+)?0?777\b`, decision: 'deny', reason: 'World-writable permissions.' },
    { id: 'git-force-push', locked: true, tool: 'Bash', pattern: R`\bgit\s+push\b.*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+\S|\s--mirror\b|\s--delete\b|\s:\S)`, decision: 'deny', reason: 'Force push or remote branch deletion rewrites shared history.' },
    { id: 'live-order', locked: true, tool: 'Bash|PowerShell|WebFetch', field: '*', pattern: R`(?<!paper-)api\.alpaca\.markets/v\d/orders|api\.binance\.com/api/v3/order(?!/test)|fapi\.binance\.com/fapi/v\d/order|api\.coinbase\.com/api/v3/brokerage/orders|api\.kraken\.com/0/private/(AddOrder|Withdraw)|/iserver/account/[^/]+/orders|api\.bybit\.com/v5/order/create|api\.kucoin\.com/api/v1/orders`, decision: 'deny', reason: 'Live order placement is outside OPTRIX. Use backtests or paper trading.' },
    { id: 'trust-self-approve', locked: true, tool: 'Bash|PowerShell', pattern: R`\boptrix(\.mjs)?\s+trust\b|\.optrix[/\\](trust\.json|key)\b`, decision: 'deny', reason: 'Only you can trust a policy, from your own terminal.' },
    { id: 'guard-off', locked: true, tool: 'Bash|PowerShell', pattern: R`OPTRIX_(GUARD|UNLOCK|HOME)\s*=|\$env:OPTRIX_(GUARD|UNLOCK|HOME)`, decision: 'deny', reason: 'Helpers cannot switch off or unlock the guard.' },
    { id: 'ssh-keys-out', locked: true, tool: 'Bash|PowerShell', pattern: R`(cat|type|Get-Content|cp|scp|curl|base64)\b[^|;]*(~|\$HOME|/home/\w+|/Users/\w+|\$env:USERPROFILE)[/\\]\.(ssh|aws|gnupg|config/gcloud|azure|kube)[/\\]`, decision: 'deny', reason: 'Reads credentials from your home folder.' },

    // ---- Ask: legitimate but consequential ----
    { id: 'rm-recursive', tool: 'Bash', pattern: R`\brm\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*[rR]`, decision: 'ask', reason: 'Recursive delete.' },
    { id: 'win-recursive-delete', tool: 'Bash|PowerShell', pattern: R`Remove-Item\b.*-Recurse|\brd\s+/s\b|\brmdir\s+/s\b|\bdel\s+/s\b`, decision: 'ask', reason: 'Recursive delete (Windows).' },
    { id: 'git-push', tool: 'Bash', pattern: R`\bgit\s+push\b`, decision: 'ask', reason: 'Publishes code to a remote.' },
    { id: 'git-history-rewrite', tool: 'Bash', pattern: R`\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|filter-branch|filter-repo|rebase\b|checkout\s+--\s+\.|restore\s+(--staged\s+)?\.|stash\s+(drop|clear))`, decision: 'ask', reason: 'Discards or rewrites local work.' },
    { id: 'git-config', tool: 'Bash', pattern: R`\bgit\s+(config\s+--global|remote\s+(add|set-url))`, decision: 'ask', reason: 'Changes git identity or where code is pushed.' },
    { id: 'publish', tool: 'Bash|PowerShell', pattern: R`\b(npm|pnpm|yarn|bun)\s+(npm\s+)?publish\b|\bgh\s+release\s+create\b|\bgh\s+repo\s+(create|edit\s+.*--visibility)|\btwine\s+upload\b|\bcargo\s+publish\b|\bdocker\s+push\b|\bgem\s+push\b|\bvsce\s+publish\b`, decision: 'ask', reason: 'Publishes a package, release or image.' },
    { id: 'deploy', tool: 'Bash|PowerShell', pattern: R`\bvercel\b.*--prod|\bnetlify\s+deploy\b.*--prod|\bfirebase\s+deploy\b|\bwrangler\s+(deploy|publish)\b|\bfly\s+deploy\b|\bterraform\s+(apply|destroy|import)\b|\bpulumi\s+(up|destroy)\b|\bkubectl\s+(apply|delete|scale|rollout|patch|edit)\b|\bhelm\s+(install|upgrade|uninstall)\b|\bheroku\s+.*release|\bgcloud\s+.*(deploy|delete)\b|\baws\s+.*\b(deploy|delete|terminate|put-|update-)|\baz\s+.*\b(create|delete|deploy|update)\b|\bssh\s+\S+@`, decision: 'ask', reason: 'Deploys to, or changes, live infrastructure.' },
    { id: 'db-destructive', tool: 'Bash', pattern: R`\b(DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE\s+(TABLE\s+)?\w|DELETE\s+FROM\s+\w+\s*(;|$)|ALTER\s+TABLE\s+\w+\s+DROP)|\bprisma\s+(migrate\s+reset|db\s+push\s+--force-reset)|\bdropdb\b|FLUSHALL|FLUSHDB`, decision: 'ask', reason: 'Destructive database command.' },
    { id: 'outbound-send', tool: 'Bash|PowerShell', pattern: R`\bcurl\b.*(\s-d\b|\s--data|\s-F\b|\s--form|\s-T\b|\s--upload-file|-X\s*(POST|PUT|PATCH|DELETE))|\bwget\b.*--post-|Invoke-(RestMethod|WebRequest)\b.*-Method\s+(Post|Put|Patch|Delete)|\bscp\s+.*\S+:|\brsync\b.*\S+:|\b(nc|ncat|netcat|socat|telnet)\s|\bftp\s|\b(aws\s+s3\s+(cp|sync|mv)|gsutil\s+(cp|rsync)|az\s+storage\s+blob\s+upload)\b`, decision: 'ask', reason: 'Sends data or files off this machine.' },
    { id: 'env-dump', tool: 'Bash|PowerShell', pattern: R`(^|[;&|]\s*)(printenv|env|set|export\s+-p)\s*($|[;&|>])|\bcat\s+[^|;]*\.env\b|Get-ChildItem\s+env:|\bdotenv\s+-p\b`, decision: 'ask', reason: 'Prints environment secrets.' },
    { id: 'install-global', tool: 'Bash|PowerShell', pattern: R`\b(npm|pnpm|yarn)\s+(i|install|add)\s+(-g|--global)\b|\bsudo\s+(apt|apt-get|yum|dnf|pacman|brew)\b|\bpip3?\s+install\b.*--user|\bwinget\s+install|\bchoco\s+install`, decision: 'ask', reason: 'Installs software outside this project.' },
    { id: 'persistence', tool: 'Bash|PowerShell', pattern: R`\bcrontab\b|\bsystemctl\s+(enable|start)|launchctl\s+load|schtasks\s+/create|Register-ScheduledTask|>>?\s*~?/?\.?(bashrc|zshrc|profile|bash_profile)\b|\$PROFILE`, decision: 'ask', reason: 'Makes something run automatically later.' },
    { id: 'improve-apply', tool: 'Bash|PowerShell', pattern: R`\boptrix(\.mjs)?\s+improve\s+(apply|rollback)\b`, decision: 'ask', reason: 'Changes a helper. Read the test report first.' },
    // ---- Connected apps (MCP): outward and destructive actions ask ----
    { id: 'app-outward', tool: R`^mcp__.+__(?:[a-z0-9]+_)*(send|post|publish|reply|forward|tweet|share|invite|create_campaign|create_ad|create_ad_set|activate|boost|launch|transfer|payment|pay|charge|refund|invoice|order|trade|submit|schedule|upload|update_permissions|add_member)(?:_|$)`, decision: 'ask', reason: 'Acts on the outside world through a connected app.' },
    { id: 'app-destructive', tool: R`^mcp__.+__(?:[a-z0-9]+_)*(delete|remove|trash|archive|cancel|revoke|unpublish|deactivate|purge)(?:_|$)`, decision: 'ask', reason: 'Deletes or cancels something in a connected app.' },
  ],
};

// ---------------- Policy loading, locking and trust ----------------

export function policyPath(cwd) { return ox(cwd, 'policy.json'); }
export function trustPath() { return userDir('trust.json'); }

function trustKey(cwd) { return toPosix(path.resolve(cwd)).toLowerCase(); }

export function policyHash(cwd) {
  const p = policyPath(cwd);
  return exists(p) ? sha256(fs.readFileSync(p)) : null;
}

/** Record the current project policy as trusted. Only ever called from a human's terminal. */
export function trustPolicy(cwd) {
  const h = policyHash(cwd);
  if (!h) throw new Error('No .optrix/policy.json here to trust.');
  const store = readJSON(trustPath(), {});
  store[trustKey(cwd)] = { hash: h, at: new Date().toISOString() };
  writeJSON(trustPath(), store);
  return h;
}

export function isTrusted(cwd) {
  const h = policyHash(cwd);
  if (!h) return true; // no project policy: defaults only, nothing to loosen
  const store = readJSON(trustPath(), {});
  return store[trustKey(cwd)]?.hash === h;
}

function unlocked() {
  return new Set(String(process.env.OPTRIX_UNLOCK || '').split(',').map((s) => s.trim()).filter(Boolean));
}

/**
 * Merge a project policy over the defaults.
 * trusted=false: only tightening is applied (extra deny/ask rules, extra protected paths, lower budgets).
 * Locked rules can never be disabled or weakened, unless the human unlocked them via OPTRIX_UNLOCK in their own shell.
 */
export function mergePolicy(base, user = {}, { trusted = true } = {}) {
  const out = structuredClone(base);
  const open = unlocked();
  const isLocked = (r) => r && r.locked && !open.has(r.id);
  const b = user.budgets || {};
  for (const k of Object.keys(b)) {
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v <= 0) continue;
    if (trusted || v < (out.budgets[k] ?? Infinity)) out.budgets[k] = v;
  }
  if (user.protectedPaths) {
    out.protectedPaths = {
      deny: [...new Set([...(out.protectedPaths.deny || []), ...(user.protectedPaths.deny || [])])],
      ask: [...new Set([...(out.protectedPaths.ask || []), ...(user.protectedPaths.ask || [])])],
    };
  }
  if (user.readProtected) out.readProtected = [...new Set([...out.readProtected, ...user.readProtected])];
  const byId = new Map(out.rules.map((r) => [r.id, r]));
  const ignored = [];
  if (trusted) for (const id of user.disable || []) {
    if (isLocked(byId.get(id))) ignored.push(`disable ${id} (locked)`);
    else byId.delete(id);
  } else if ((user.disable || []).length) ignored.push('disable (policy not trusted yet)');
  for (const r of user.rules || []) {
    const cur = byId.get(r.id);
    const weaker = cur && SEVERITY[r.decision] < SEVERITY[cur.decision];
    if (cur && isLocked(cur) && weaker) { ignored.push(`rule ${r.id} (locked)`); continue; }
    if (!trusted && (r.decision === 'allow' || weaker)) { ignored.push(`rule ${r.id} (loosens; not trusted yet)`); continue; }
    byId.set(r.id, { ...r, locked: cur?.locked && !weaker ? cur.locked : r.locked });
  }
  out.rules = [...byId.values()];
  out.ignored = ignored;
  return out;
}

export function loadPolicy(cwd) {
  const p = policyPath(cwd);
  if (!exists(p)) return { ...structuredClone(DEFAULT_POLICY), trusted: true, ignored: [] };
  const trusted = isTrusted(cwd);
  const merged = mergePolicy(DEFAULT_POLICY, readJSON(p), { trusted });
  merged.trusted = trusted;
  return merged;
}

export function validatePolicy(policy) {
  const errors = [];
  for (const r of policy.rules || []) {
    if (!r.id) errors.push('A rule is missing an id.');
    if (!['allow', 'ask', 'deny'].includes(r.decision)) errors.push(`Rule ${r.id}: decision must be allow, ask or deny.`);
    if (!r.tool) errors.push(`Rule ${r.id}: tool is required.`);
    for (const key of ['tool', 'pattern']) {
      if (r[key] === undefined) continue;
      try { new RegExp(r[key], 'i'); } catch (e) { errors.push(`Rule ${r.id}: bad ${key} regex (${e.message}).`); }
    }
  }
  return errors;
}

// ---------------- Evaluation ----------------

function toolMatches(ruleTool, toolName) {
  if (!ruleTool) return false;
  const rx = new RegExp(ruleTool.startsWith('^') ? ruleTool : `^(?:${ruleTool})$`, 'i');
  return rx.test(toolName);
}

export function subjectsOf(toolName, input = {}, field) {
  if (field === '*') {
    const all = [JSON.stringify(input)];
    if (input.command) all.push(...commandViews(input.command));
    return all;
  }
  if (field) return [String(input[field] ?? '')];
  if (SHELL.has(toolName)) return commandViews(input.command);
  if (toolName === 'WebFetch') return [String(input.url ?? '')];
  if (toolName === 'WebSearch') return [String(input.query ?? '')];
  if (WRITE.has(toolName) || toolName === 'Read') return [String(input.file_path ?? input.notebook_path ?? '')];
  return [JSON.stringify(input)];
}

function writtenContent(toolName, input) {
  if (toolName === 'Write') return input.content;
  if (toolName === 'Edit') return input.new_string;
  if (toolName === 'MultiEdit') return (input.edits || []).map((e) => e.new_string).join('\n');
  if (toolName === 'NotebookEdit') return input.new_source;
  return '';
}

const stronger = (a, b) => (!a ? b : !b ? a : SEVERITY[b.decision] > SEVERITY[a.decision] ? b : a);

// Inspection and test commands the reviewer may run. Anything else is denied for that helper.
const READONLY_CMD = new RegExp('^(?:' + [
  R`(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|build|typecheck|check|tsc)\b`,
  R`npx\s+(?:--no-install\s+)?(?:vitest|jest|tsc|eslint|prettier\s+--check|playwright\s+test|mocha|ava|biome\s+(?:check|lint))\b`,
  R`node\s+--test\b`, R`(?:python3?\s+-m\s+)?(?:pytest|unittest|mypy|ruff\s+check)\b`,
  R`go\s+(?:test|vet|build)\b`, R`cargo\s+(?:test|check|clippy|build)\b`, R`dotnet\s+(?:test|build)\b`,
  R`git\s+(?:status|diff|log|show|ls-files|rev-parse|blame|branch\s*$)`,
  R`(?:npx\s+(?:-y\s+)?)?(?:@aijacob\/)?optrix\s+(?:check|show|runs|next|status|verify|guard\s+test|crew|doctor)\b`,
  R`(?:cat|head|tail|ls|wc|grep|rg|find|jq|stat|file|tree|diff|sort|uniq|echo|pwd|which|type|less|more|Get-Content|Get-ChildItem|Select-String)\b`,
].join('|') + ')', 'i');

const IMPROVER_CMD = /^(?:npx\s+(?:-y\s+)?)?(?:@aijacob\/)?optrix\s+(?:improve\s+(?:evidence|new|test|list)|eval|check|show|runs|status|guard\s+test|crew|doctor)\b/i;

function shellLane(mode, command) {
  if (mode === 'full') return null;
  if (mode === 'none') return { decision: 'deny', reason: 'This helper has no shell.' };
  const norm = normalizeCommand(command);
  if (/(^|[^0-9&])>\s*[^&]/.test(norm.replace(/2>&1/g, ''))) return { decision: 'deny', reason: 'This helper may not redirect output into files.' };
  if (/\bfind\b.*\s-(delete|exec|execdir|ok)\b/.test(norm)) return { decision: 'deny', reason: 'find with -delete or -exec is not inspection.' };
  for (const seg of splitSegments(norm)) {
    const ok = READONLY_CMD.test(seg) || (mode === 'optrix' && IMPROVER_CMD.test(seg));
    if (!ok) return { decision: 'deny', reason: `"${seg.slice(0, 60)}" is outside this helper's read-only shell lane.` };
  }
  return null;
}

function writeLane(lane, filePath, cwd) {
  if (!filePath) return null;
  const inLane = lane.write.some((dir) => isInside(cwd, filePath, dir));
  if (inLane) return null;
  return { decision: lane.elsewhere, reason: lane.write.length ? `Outside this helper's lane (${lane.write.join(', ')}).` : 'This helper may not edit files.' };
}

/**
 * Decide on one tool call. Returns null when OPTRIX has no opinion (Claude Code's normal
 * permissions apply), else { decision: 'ask'|'deny'|'allow', reason, rule }.
 * ctx: { toolName, input, cwd, counts: { total, web, tainted, taintSource }, agent }
 */
export function evaluate(ctx, policy = DEFAULT_POLICY) {
  const { toolName, input = {}, cwd = process.cwd(), counts = {}, agent } = ctx;
  let verdict = null;
  const push = (v) => { verdict = stronger(verdict, v); };

  // 1. Rules
  for (const r of policy.rules || []) {
    if (!toolMatches(r.tool, toolName)) continue;
    if (r.pattern) {
      const rx = new RegExp(r.pattern, 'im');
      if (!subjectsOf(toolName, input, r.field).some((s) => rx.test(s))) continue;
    }
    push({ decision: r.decision, reason: r.reason || r.id, rule: r.id });
    if (verdict.decision === 'deny') return verdict;
  }

  // 2. Shell commands that write to protected places (Write-tool protection must not be bypassable via Bash)
  if (SHELL.has(toolName) && input.command) {
    const views = commandViews(input.command);
    const writes = views.some((v) => new RegExp(SHELL_WRITE, 'i').test(v.replace(/\d?>&\d/g, '')));
    if (writes) {
      const text = views.join('\n');
      if (/\.optrix[/\\](ledger|runtime)|(^|[\s/\\])\.git[/\\]|trust\.json/i.test(text)) push({ decision: 'deny', reason: 'Shell write to the log, the guard runtime or .git.', rule: 'shell-protected-write' });
      else if (/\.optrix[/\\](policy|crew)\.json|\.claude[/\\](settings|agents|hooks)|\.mcp\.json|\.github[/\\]workflows/i.test(text)) push({ decision: 'ask', reason: 'Shell write to guard, helper or CI configuration.', rule: 'shell-protected-write' });
    }
    const secrets = findSecrets(input.command);
    if (secrets.length) push({ decision: 'ask', reason: `Command contains a secret (${secrets.join(', ')}). It would be logged or sent.`, rule: 'secret-in-command' });
  }

  // 3. File writes: protected paths, the user trust store, secrets in content
  if (WRITE.has(toolName)) {
    const fp = input.file_path ?? input.notebook_path;
    const pp = policy.protectedPaths || {};
    if (fp && isInside(cwd, fp, userDir())) push({ decision: 'deny', reason: 'The trust store belongs to you, not to helpers.', rule: 'trust-store' });
    const deny = matchPath(fp, pp.deny || [], cwd);
    if (deny) push({ decision: 'deny', reason: `Protected path (${deny}).`, rule: 'protected-path' });
    const ask = matchPath(fp, pp.ask || [], cwd);
    if (ask) push({ decision: 'ask', reason: `Protected path (${ask}). Guard, helper, CI and secret files change only with your sign-off.`, rule: 'protected-path' });
    const content = writtenContent(toolName, input);
    const secrets = findSecrets(content);
    const isEnv = /(^|\/)\.env(\.|$)/.test(toPosix(fp || ''));
    if (secrets.length) push(isEnv
      ? { decision: 'ask', reason: `Writing a secret (${secrets.join(', ')}) into an env file.`, rule: 'secret-write' }
      : { decision: 'deny', reason: `Content contains a secret (${secrets.join(', ')}). Read it from an environment variable instead.`, rule: 'secret-write' });
    else if (!isEnv && LIKELY_SECRET.test(String(content || ''))) push({ decision: 'ask', reason: 'Content looks like a hard-coded password or key.', rule: 'likely-secret' });
  }

  // 4. Reads of secrets files, and of the user's trust store and signing key
  if ((toolName === 'Read' || toolName === 'Grep' || toolName === 'Glob') && (input.file_path || input.path) && isInside(cwd, input.file_path || input.path, userDir())) {
    push({ decision: 'deny', reason: 'The trust store and signing key belong to you, not to helpers.', rule: 'trust-store' });
  }
  if (toolName === 'Read') {
    const hit = matchPath(input.file_path, policy.readProtected || [], cwd);
    if (hit) push({ decision: 'ask', reason: `Reading a secrets file (${hit}).`, rule: 'secret-read' });
  }

  // 5. Web: never put a secret in a URL or search
  if (WEB.has(toolName)) {
    const secrets = findSecrets(`${input.url || ''} ${input.query || ''} ${input.prompt || ''}`);
    if (secrets.length) push({ decision: 'deny', reason: `A secret (${secrets.join(', ')}) would leave in a web request.`, rule: 'secret-exfil' });
  }

  // 6. Helper lanes (defence in depth on top of each helper's tool list)
  const name = crewName(agent);
  const lane = name && LANES[name];
  if (lane) {
    if (SHELL.has(toolName)) { const v = shellLane(lane.shell, input.command || ''); if (v) push({ ...v, rule: `lane-${name}` }); }
    if (WRITE.has(toolName)) { const v = writeLane(lane, input.file_path ?? input.notebook_path, cwd); if (v) push({ ...v, rule: `lane-${name}` }); }
    if (name === 'improver' && SHELL.has(toolName) && /improve\s+(apply|rollback)/.test(normalizeCommand(input.command))) push({ decision: 'deny', reason: 'The improver proposes; only you apply.', rule: 'lane-improver' });
  }

  // 7. Taint: after this session read text that tried to give instructions, sensitive steps get stricter
  if (counts.tainted && verdict && verdict.decision === 'ask') {
    const sensitive = /^(app-outward|outbound-send|protected-path|shell-protected-write|git-push|publish|deploy|persistence|improve-apply)$/.test(verdict.rule);
    if (sensitive) verdict = { decision: 'deny', rule: verdict.rule, reason: `${verdict.reason} Blocked because this session read content that looked like a prompt injection (${counts.taintSource || 'untrusted source'}). Start a fresh session to do this.` };
  }

  // 8. Budgets
  const b = policy.budgets || {};
  if (b.maxToolCallsPerSession && (counts.total || 0) >= b.maxToolCallsPerSession) {
    push({ decision: 'ask', reason: `Session passed its budget of ${b.maxToolCallsPerSession} tool calls. Approve to continue, or raise it in .optrix/policy.json.`, rule: 'budget-tools' });
  }
  if (WEB.has(toolName) && b.maxWebCallsPerSession && (counts.web || 0) >= b.maxWebCallsPerSession) {
    push({ decision: 'ask', reason: `Session passed its budget of ${b.maxWebCallsPerSession} web calls.`, rule: 'budget-web' });
  }

  return verdict;
}
