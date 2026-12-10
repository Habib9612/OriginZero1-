#!/usr/bin/env node
/** Apply gzip+base64 code patches (used when large files cannot be pushed intact). */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'server/db/code_patches');
if (!fs.existsSync(dir)) process.exit(0);

const map = {
  'server__security__auth_ts.gz.b64': 'server/security/auth.ts',
  'server__config__env_ts.gz.b64': 'server/config/env.ts',
  'server_ts.gz.b64': 'server.ts',
  '_env_example.gz.b64': '.env.example',
};

for (const [file, dest] of Object.entries(map)) {
  const p = path.join(dir, file);
  if (!fs.existsSync(p)) continue;
  const b64 = fs.readFileSync(p, 'utf8').trim();
  const content = zlib.gunzipSync(Buffer.from(b64, 'base64')).toString('utf8');
  const out = path.join(root, dest);
  fs.mkdirSync(path.dirname(out), {recursive: true});
  fs.writeFileSync(out, content);
  console.log(`applied ${dest} (${content.length} bytes)`);
}
