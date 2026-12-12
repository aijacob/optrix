// Shared helpers. Zero dependencies, Windows-safe paths.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIR = '.optrix';

/** Path inside the project's .optrix folder. */
export function ox(cwd, ...parts) {
  return path.join(cwd, DIR, ...parts);
}

/** Path inside the user's own ~/.optrix folder (trust store). Never inside a project. */
export function userDir(...parts) {
  return path.join(process.env.OPTRIX_HOME || path.join(os.homedir(), DIR), ...parts);
}

export function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

export function readJSON(p, fallback = undefined) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Could not read ${p}: ${e.message}`);
  }
}

export function writeJSON(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + '\n');
}

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function append(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.appendFileSync(p, text);
}

export function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function toPosix(p) {
  return String(p || '').replace(/\\/g, '/');
}

export function slugify(text, max = 40) {
  const s = String(text).toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim().split(/\s+/).slice(0, 6).join('-')
    .replace(/-+/g, '-');
  return (s.slice(0, max).replace(/-$/, '')) || 'goal';
}

export function today(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

// Minimal glob to RegExp: supports **, *, ?. Patterns without a slash match the basename.
export function globToRegExp(glob) {
  let re = '';
  const g = toPosix(glob);
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        re += '.*';
        i++;
        if (g[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('\\^$+.()|{}[]'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp('^' + re + '$', 'i');
}

export function relTo(cwd, filePath) {
  const abs = toPosix(path.resolve(cwd, filePath));
  return { abs, rel: toPosix(path.relative(cwd, abs)) };
}

export function matchPath(filePath, patterns, cwd = process.cwd()) {
  if (!filePath) return null;
  const { abs, rel } = relTo(cwd, filePath);
  const base = abs.split('/').pop();
  for (const pat of patterns) {
    const rx = globToRegExp(pat);
    const hasSlash = toPosix(pat).includes('/');
    if (hasSlash ? (rx.test(rel) || rx.test(abs)) : rx.test(base)) return pat;
  }
  return null;
}

/** True when filePath resolves inside dir (no ../ escapes). */
export function isInside(cwd, filePath, dir) {
  const { abs } = relTo(cwd, filePath);
  const root = toPosix(path.resolve(cwd, dir)).replace(/\/$/, '');
  return abs === root || abs.startsWith(root + '/');
}

// ---------- Shell command normalisation ----------
// Agents (or text injected into them) can dodge naive regexes with quotes, escapes and wrappers:
//   g'i't push --force    r\m -rf /    bash -c "git push -f"    $(echo git) push --force
// The guard tests rules against the raw command AND these normalised views.

export function normalizeCommand(cmd) {
  let s = String(cmd ?? '');
  s = s.replace(/\\\r?\n/g, ' ');            // line continuations
  s = s.replace(/\\(.)/g, '$1');              // backslash escapes: r\m -> rm
  s = s.replace(/(["'])\1/g, '');             // empty quotes: g''it -> git
  s = s.replace(/["'`]/g, '');                // remaining quotes and backticks
  s = s.replace(/\$\(\s*echo\s+([^)]*)\)/g, '$1'); // $(echo git) -> git
  s = s.replace(/\$\{IFS\}|\$IFS/g, ' ');     // ${IFS} as a space
  s = s.replace(/[ \t]+/g, ' ').trim();
  return s;
}

/** Split a command line into the individual commands it would run. */
export function splitSegments(cmd) {
  return String(cmd)
    .split(/\|\||&&|[;\n|&]|\$\(|\)/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function commandViews(cmd) {
  const raw = String(cmd ?? '');
  const norm = normalizeCommand(raw);
  const views = new Set([raw, norm]);
  for (const seg of splitSegments(norm)) views.add(seg);
  // Strip common wrappers so the inner command is judged on its own.
  for (const v of [...views]) {
    const inner = /^(?:sudo\s+|doas\s+|nohup\s+|time\s+|env\s+(?:\w+=\S*\s+)*)*(?:ba|z|da|k)?sh\s+-c\s+(.+)$/.exec(v)
      || /^(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-c(?:ommand)?\s+(.+)$/i.exec(v)
      || /^eval\s+(.+)$/.exec(v)
      || /^(?:sudo|doas|nohup|time)\s+(.+)$/.exec(v);
    if (inner) { views.add(inner[1].trim()); for (const s of splitSegments(inner[1])) views.add(s); }
  }
  return [...views];
}

// ---------- Frontmatter ----------

export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { data: {}, body: text, ok: false };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    data[kv[1]] = v;
  }
  return { data, body: m[2], ok: true };
}

export function listTools(toolsField) {
  if (!toolsField) return null; // null means "inherits everything"
  return toolsField.split(',').map((t) => t.trim()).filter(Boolean);
}

// ---------- Secrets ----------
// Prefixes are split so this file never contains a key-shaped literal itself.

const P = (...parts) => parts.join('');
export const SECRET_PATTERNS = [
  { id: 'aws-access-key', rx: new RegExp(P('A', 'KIA') + '[0-9A-Z]{16}', 'g') },
  { id: 'private-key', rx: new RegExp('-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?' + P('PRIV', 'ATE KEY') + '(?: BLOCK)?-----', 'g') },
  { id: 'github-token', rx: new RegExp('\\b(?:' + P('gh', 'p') + '|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\\b|\\b' + P('github', '_pat_') + '[A-Za-z0-9_]{40,}\\b', 'g') },
  { id: 'anthropic-or-openai-key', rx: new RegExp('\\b' + P('s', 'k-') + '(?:ant-|proj-|live_)?[A-Za-z0-9_-]{20,}\\b', 'g') },
  { id: 'slack-token', rx: new RegExp('\\b' + P('xo', 'x') + '[baprs]-[A-Za-z0-9-]{10,}\\b', 'g') },
  { id: 'google-api-key', rx: new RegExp('\\b' + P('AI', 'za') + '[0-9A-Za-z_-]{35}\\b', 'g') },
  { id: 'stripe-key', rx: new RegExp('\\b(?:rk|' + P('s', 'k') + ')_live_[A-Za-z0-9]{20,}\\b', 'g') },
  { id: 'sendgrid-key', rx: new RegExp('\\b' + P('S', 'G\\.') + '[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}\\b', 'g') },
  { id: 'npm-token', rx: new RegExp('\\b' + P('np', 'm_') + '[A-Za-z0-9]{36}\\b', 'g') },
  { id: 'huggingface-token', rx: new RegExp('\\b' + P('h', 'f_') + '[A-Za-z]{34}\\b', 'g') },
];

// Looks like a hard-coded credential; asked about, not denied (could be a test fixture).
export const LIKELY_SECRET = /(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*["'][^"'\s$]{12,}["']/i;

export function findSecrets(text) {
  const hits = [];
  if (!text) return hits;
  for (const { id, rx } of SECRET_PATTERNS) {
    rx.lastIndex = 0;
    if (rx.test(String(text))) hits.push(id);
  }
  return hits;
}

export function redact(text) {
  let out = String(text ?? '');
  for (const { rx } of SECRET_PATTERNS) { rx.lastIndex = 0; out = out.replace(rx, '[REDACTED]'); }
  return out;
}
