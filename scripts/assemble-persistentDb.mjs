#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(root, 'server/db/persistentDb.ts');
const b64Dir = path.join(root, 'server/db/pdb_b64');

const parts = fs.readdirSync(b64Dir).filter((f) => f.endsWith('.b64')).sort();
if (!parts.length) {
  console.error('No pdb_b64 parts found');
  process.exit(1);
}
const b64 = parts.map((f) => fs.readFileSync(path.join(b64Dir, f), 'utf8').trim()).join('');
const content = zlib.gunzipSync(Buffer.from(b64, 'base64')).toString('utf8');
for (const m of ['migrateUsageLedgerSchema', 'saveApiKey', 'sir_domain_profiles', 'export const persistentDb']) {
  if (!content.includes(m)) {
    console.error('Missing', m);
    process.exit(1);
  }
}
fs.writeFileSync(outFile, content);
console.log(`assembled ${content.length} bytes from ${parts.length} parts`);
