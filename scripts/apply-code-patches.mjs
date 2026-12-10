#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'server/db/code_patches');
if (!fs.existsSync(dir)) process.exit(0);

function writeDest(dest, content) {
  const out = path.join(root, dest);
  fs.mkdirSync(path.dirname(out), {recursive: true});
  fs.writeFileSync(out, content);
  console.log(`applied ${dest} (${content.length} bytes)`);
}

function fromB64File(name) {
  const p = path.join(dir, name);
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8').trim();
}

const simple = {
  'server__security__auth_ts.gz.b64': 'server/security/auth.ts',
  'server__config__env_ts.gz.b64': 'server/config/env.ts',
  '_env_example.gz.b64': '.env.example',
};

for (const [file, dest] of Object.entries(simple)) {
  const b64 = fromB64File(file);
  if (!b64) continue;
  writeDest(dest, zlib.gunzipSync(Buffer.from(b64, 'base64')).toString('utf8'));
}

let serverB64 = fromB64File('server_ts.gz.b64');
if (!serverB64) {
  const p0 = fromB64File('server_ts_p0.gz.b64') || '';
  const p1 = fromB64File('server_ts_p1.gz.b64') || '';
  serverB64 = p0 + p1;
}
if (serverB64) {
  writeDest('server.ts', zlib.gunzipSync(Buffer.from(serverB64, 'base64')).toString('utf8'));
}
