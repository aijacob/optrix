// Shared hook plumbing.
import fs from 'node:fs';
import path from 'node:path';

export async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

/** The guard only runs in projects that opted in with a .optrix folder (or OPTRIX_GUARD=always). */
export function isActive(cwd) {
  if (process.env.OPTRIX_GUARD === 'off') return false;
  if (process.env.OPTRIX_GUARD === 'always') return true;
  try { return fs.statSync(path.join(cwd, '.optrix')).isDirectory(); } catch { return false; }
}

export function respond(obj) {
  process.stdout.write(JSON.stringify(obj));
}
