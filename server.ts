/**
 * OriginZero entry — expands embedded full server source from base64 parts.
 * This recovers from a truncated push; parts are the source of truth until
 * a normal full server.ts is committed again.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const partDir = path.join(root, 'server');
const generated = path.join(root, '.generated-server.ts');

function expand(): string {
  const parts = [0, 1, 2, 3].map((i) => {
    const p = path.join(partDir, `server.b64.p${i}.txt`);
    if (!fs.existsSync(p)) {
      throw new Error(`Missing server restore part: ${p}`);
    }
    return fs.readFileSync(p, 'utf8').trim();
  });
  const code = Buffer.from(parts.join(''), 'base64').toString('utf8');
  if (!code.includes('createOriginZeroApp')) {
    throw new Error('Restored server.ts content is invalid (missing createOriginZeroApp)');
  }
  fs.writeFileSync(generated, code, 'utf8');
  return generated;
}

const target = expand();
await import(pathToFileURL(target).href);
