// Local signing key in ~/.optrix (outside every project). Test reports are signed with it,
// so a helper that can write files cannot forge a passing report for its own change.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { userDir, exists, ensureDir } from './util.mjs';

function key() {
  const f = userDir('key');
  if (!exists(f)) {
    ensureDir(userDir());
    fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return fs.readFileSync(f, 'utf8').trim();
}

const canon = (o) => JSON.stringify(Object.keys(o).sort().reduce((a, k) => ((a[k] = o[k]), a), {}));

export function sign(fields) {
  return crypto.createHmac('sha256', key()).update(canon(fields)).digest('hex');
}

export function verifySig(fields, sig) {
  if (!sig) return false;
  const want = Buffer.from(sign(fields), 'hex');
  const got = Buffer.from(String(sig), 'hex');
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
