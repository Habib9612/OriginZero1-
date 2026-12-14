import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, 'server/config/env.ts');
let text = fs.readFileSync(envPath, 'utf8');
let changed = false;

if (!text.includes("from './productionGuard.ts'")) {
  text = text.replace(
    "import crypto from 'node:crypto';",
    "import crypto from 'node:crypto';\nimport {assertProductionSessionSecret} from './productionGuard.ts';\nimport {ConfigurationError} from './errors.ts';\nexport {ConfigurationError} from './errors.ts';"
  );
  changed = true;
}
if (!text.includes('assertProductionSessionSecret(isProduction')) {
  text = text.replace(
    'const hasValidSessionSecret = Boolean(envSessionSecret && envSessionSecret.length >= 16);\n\n  const sessionSecret',
    'const hasValidSessionSecret = Boolean(envSessionSecret && envSessionSecret.length >= 16);\n\n  assertProductionSessionSecret(isProduction, hasValidSessionSecret);\n\n  const sessionSecret'
  );
  changed = true;
}
// Remove duplicate class if present
if (text.includes('export class ConfigurationError extends Error')) {
  text = text.replace(
    /export class ConfigurationError extends Error \{[\s\S]*?^\}\n\n/m,
    ''
  );
  changed = true;
}
if (changed) {
  fs.writeFileSync(envPath, text);
  console.log('[originzero] Applied production session-secret fail-closed patch to env.ts');
}
