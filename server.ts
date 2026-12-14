/**
 * OriginZero entry — restores full server.ts from last known-good commit,
 * injects Ghost field memory retrieve hook, re-exports createOriginZeroApp, then boots.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const generated = path.join(root, '.generated-server.ts');
const GOOD_COMMIT = 'e11e5e3ea6b22804942eb78824679be44e87c27d';
const RAW_URL = `https://raw.githubusercontent.com/Habib9612/OriginZero1-/${GOOD_COMMIT}/server.ts`;

async function expand(): Promise<string> {
  if (fs.existsSync(generated)) {
    const existing = fs.readFileSync(generated, 'utf8');
    if (
      existing.includes('createOriginZeroApp') &&
      existing.includes('installGhostRetrieveHook(engine)')
    ) {
      return generated;
    }
  }

  const res = await fetch(RAW_URL);
  if (!res.ok) {
    throw new Error(`Failed to download good server.ts (${res.status}) from ${RAW_URL}`);
  }
  let text = await res.text();
  if (!text.includes('createOriginZeroApp')) {
    throw new Error('Downloaded server.ts is invalid (missing createOriginZeroApp)');
  }

  const importLine =
    "import {IntelligenceEngine, mapRetrievalErrorToHttp} from './server/intelligence/routerEngine.ts';";
  const hookImport =
    "import {installGhostRetrieveHook} from './server/memory/installGhostRetrieveHook.ts';";
  if (!text.includes('installGhostRetrieveHook')) {
    if (!text.includes(importLine)) {
      throw new Error('Could not locate IntelligenceEngine import for hook injection');
    }
    text = text.replace(importLine, `${importLine}\n${hookImport}`, 1);
    const needle = '  const engine = new IntelligenceEngine({config, registry});';
    if (!text.includes(needle)) {
      throw new Error('Could not locate IntelligenceEngine construction for hook injection');
    }
    text = text.replace(needle, `${needle}\n  installGhostRetrieveHook(engine);`, 1);
  }

  fs.writeFileSync(generated, text, 'utf8');
  return generated;
}

const target = await expand();
const mod = await import(pathToFileURL(target).href);

/** Re-export for tests and tooling that import from server.ts */
export const createOriginZeroApp = mod.createOriginZeroApp;
