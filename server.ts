/**
 * OriginZero entry — expands full server source from base64 parts (recovery).
 * Includes Ghost field memory retrieve hook (installGhostRetrieveHook).
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const partDir = path.join(root, 'server');
const generated = path.join(root, '.generated-server.ts');
const PART_COUNT = 27;

function expand(): string {
  const parts = [];
  for (let i = 0; i < PART_COUNT; i++) {
    const name = `t${String(i).padStart(2, '0')}.txt`;
    const p = path.join(partDir, name);
    if (!fs.existsSync(p)) throw new Error(`Missing server restore part: ${p}`);
    parts.push(fs.readFileSync(p, 'utf8').trim());
  }
  const code = Buffer.from(parts.join(''), 'base64').toString('utf8');
  if (!code.includes('createOriginZeroApp') || !code.includes('installGhostRetrieveHook')) {
    throw new Error('Restored server content invalid');
  }
  fs.writeFileSync(generated, code, 'utf8');
  return generated;
}

const target = expand();
await import(pathToFileURL(target).href);
