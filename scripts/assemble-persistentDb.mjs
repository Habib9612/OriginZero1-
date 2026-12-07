#!/usr/bin/env node
/**
 * Reconstructs server/db/persistentDb.ts from pdb_chunks/*.txt
 * (split only so GitHub tooling can push reliably).
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chunkDir = path.join(root, 'server/db/pdb_chunks');
const outFile = path.join(root, 'server/db/persistentDb.ts');

const parts = fs
  .readdirSync(chunkDir)
  .filter((f) => /^part\d+\.txt$/.test(f))
  .sort();

if (parts.length === 0) {
  console.error('No pdb_chunks found');
  process.exit(1);
}

const content = parts.map((f) => fs.readFileSync(path.join(chunkDir, f), 'utf8')).join('');
const required = ['migrateUsageLedgerSchema', 'saveApiKey', 'sir_domain_profiles', 'export const persistentDb'];
for (const marker of required) {
  if (!content.includes(marker)) {
    console.error(`Assembled persistentDb.ts missing marker: ${marker}`);
    process.exit(1);
  }
}

fs.writeFileSync(outFile, content);
console.log(`assembled ${outFile} (${content.length} bytes from ${parts.length} chunks)`);
