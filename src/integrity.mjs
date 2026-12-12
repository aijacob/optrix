// Integrity: the guard is only as good as its code. Hash the shipped hook and library files,
// and check both the installed package and any vendored runtime against that list.
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT, ox, exists, readJSON, sha256 } from './util.mjs';

export const GUARDED = ['hooks', 'src'];

export function computeManifest(root = PKG_ROOT) {
  const files = {};
  for (const d of GUARDED) {
    const dir = path.join(root, d);
    if (!exists(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.mjs')).sort()) {
      files[`${d}/${f}`] = sha256(fs.readFileSync(path.join(dir, f)).toString('utf8').replace(/\r\n/g, '\n'));
    }
  }
  return files;
}

export function shippedManifest() {
  return readJSON(path.join(PKG_ROOT, 'integrity.json'), null);
}

function diff(expected, actual, label) {
  const problems = [];
  for (const [f, h] of Object.entries(expected)) {
    if (!(f in actual)) problems.push(`${label}: ${f} is missing`);
    else if (actual[f] !== h) problems.push(`${label}: ${f} was modified`);
  }
  for (const f of Object.keys(actual)) if (!(f in expected)) problems.push(`${label}: ${f} is not part of OPTRIX`);
  return problems;
}

export function verifyIntegrity(cwd) {
  const expected = shippedManifest();
  if (!expected) return { checked: 0, problems: ['integrity.json is missing from the package'] };
  const problems = diff(expected.files, computeManifest(PKG_ROOT), 'package');
  let checked = Object.keys(expected.files).length;
  const rt = ox(cwd, 'runtime');
  if (exists(rt)) {
    problems.push(...diff(expected.files, computeManifest(rt), 'project runtime'));
    checked *= 2;
  }
  return { checked, version: expected.version, problems };
}
