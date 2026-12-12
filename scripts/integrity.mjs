// Regenerates integrity.json. Run before every release: npm run integrity
import fs from 'node:fs';
import path from 'node:path';
import { computeManifest } from '../src/integrity.mjs';
import { PKG_ROOT } from '../src/util.mjs';
const { version } = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
fs.writeFileSync(path.join(PKG_ROOT, 'integrity.json'), JSON.stringify({ version, files: computeManifest() }, null, 2) + '\n');
console.log('integrity.json updated');
