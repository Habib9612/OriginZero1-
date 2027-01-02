/**
 * Smoke test for scripts/restore-drill.sh on SQLite.
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, it} from 'node:test';

describe('Restore drill script smoke test', () => {
  it('runs scripts/restore-drill.sh cleanly against SQLite and verifies table counts', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-drill-smoke-'));
    try {
      const output = execFileSync('bash', ['scripts/restore-drill.sh'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ORIGINZERO_DATABASE_DRIVER: 'sqlite',
          ORIGINZERO_SQLITE_PATH: path.join(tmpDir, 'nonexistent-so-seed-fixture.db'),
        },
        encoding: 'utf8',
        timeout: 30_000,
      });
      assert.match(output, /PRAGMA integrity_check:\s*ok/i);
      assert.match(output, /PASS:\s*SQLite restore drill succeeded/i);
    } finally {
      fs.rmSync(tmpDir, {recursive: true, force: true});
    }
  });
});
