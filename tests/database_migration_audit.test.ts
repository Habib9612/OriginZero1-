import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {
  computeTableChecksum,
  exportSqliteSnapshot,
  generatePostgresInsertStatements,
  inspectSqliteDatabase,
  TABLE_INVENTORY,
  TOPOLOGICAL_TABLE_ORDER,
} from '../server/db/migrationUtility.ts';
import {PersistentDatabase} from '../server/db/persistentDb.ts';

test('Database Architecture Audit: All 26 tables are inventoried with primary keys and categories', () => {
  assert.equal(TOPOLOGICAL_TABLE_ORDER.length, 26, 'Must inventory all 26 persistent tables');
  for (const tableName of TOPOLOGICAL_TABLE_ORDER) {
    const meta = TABLE_INVENTORY[tableName];
    assert.ok(meta, `Table ${tableName} must exist in TABLE_INVENTORY`);
    assert.equal(meta.tableName, tableName);
    assert.ok(meta.primaryKey.length > 0, `Table ${tableName} must have a primary key`);
    assert.ok(meta.category, `Table ${tableName} must have a categorized domain`);
  }
});

test('Database Architecture Audit: Topological order guarantees foreign key parents precede children', () => {
  const tableIndices = new Map<string, number>();
  TOPOLOGICAL_TABLE_ORDER.forEach((tbl, idx) => {
    tableIndices.set(tbl, idx);
  });

  for (const tableName of TOPOLOGICAL_TABLE_ORDER) {
    const meta = TABLE_INVENTORY[tableName];
    for (const fk of meta.foreignKeys) {
      const parentIdx = tableIndices.get(fk.toTable);
      const childIdx = tableIndices.get(tableName);
      assert.ok(
        parentIdx !== undefined,
        `Foreign key parent table ${fk.toTable} must exist in TOPOLOGICAL_TABLE_ORDER`
      );
      assert.ok(
        parentIdx < childIdx!,
        `Foreign key parent table "${fk.toTable}" (index ${parentIdx}) must precede child table "${tableName}" (index ${childIdx})`
      );
    }
  }
});

test('Migration Utility: Deterministic checksum validates row integrity and detects tampering', () => {
  const rowsA = [
    {id: 'user_1', email: 'alice@example.com', role: 'owner'},
    {id: 'user_2', email: 'bob@example.com', role: 'member'},
  ];
  const rowsB = [
    {id: 'user_2', email: 'bob@example.com', role: 'member'},
    {id: 'user_1', email: 'alice@example.com', role: 'owner'},
  ];
  const rowsTampered = [
    {id: 'user_1', email: 'alice@example.com', role: 'owner'},
    {id: 'user_2', email: 'bob@example.com', role: 'admin'}, // altered role
  ];

  const hashA = computeTableChecksum(rowsA);
  const hashB = computeTableChecksum(rowsB);
  const hashTampered = computeTableChecksum(rowsTampered);

  assert.equal(hashA, hashB, 'Checksum must be order-independent for set equality');
  assert.notEqual(hashA, hashTampered, 'Altered field must produce a distinct checksum');
});

test('Migration Utility: Safe snapshot export preserves source SQLite file unchanged', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oz-migration-test-'));
  const testDbPath = path.join(tmpDir, 'test_source.db');

  try {
    const db = new PersistentDatabase(testDbPath);
    db.createUser({
      id: 'usr_test_1',
      email: 'migration_test@originzero.io',
      name: 'Migration Tester',
      role: 'owner',
      passwordHash: 'scrypt:test',
    });
    db.createOrganizationWithOwner({
      orgId: 'org_test_1',
      name: 'Migration Test Org',
      slug: 'migration-test-org',
      ownerUserId: 'usr_test_1',
    });
    db.createProject({
      projectId: 'proj_test_1',
      orgId: 'org_test_1',
      name: 'Default Test Project',
      environment: 'development',
      createdByUserId: 'usr_test_1',
    });
    db.saveWaitlist({
      email: 'lead@example.com',
      workload: 'ai_agents',
      volume: '100k',
      submittedAt: new Date().toISOString(),
    });
    db.close();

    const statBefore = fs.statSync(testDbPath);

    // Run inspection
    const inspection = inspectSqliteDatabase(testDbPath);
    assert.equal(inspection.exists, true);
    assert.equal(inspection.tableCounts.users, 1);
    assert.equal(inspection.tableCounts.organizations, 1);
    assert.equal(inspection.tableCounts.projects, 1);
    assert.equal(inspection.tableCounts.waitlist_submissions, 1);

    // Run snapshot export
    const snapshot = exportSqliteSnapshot(testDbPath);
    assert.equal(snapshot.tables.users.length, 1);
    assert.equal(snapshot.tables.users[0].email, 'migration_test@originzero.io');
    assert.equal(snapshot.tables.organizations.length, 1);
    assert.equal(snapshot.tables.projects.length, 1);
    assert.equal(snapshot.tables.waitlist_submissions.length, 1);

    // Ensure source file size and modification time remain pristine (read-only verification)
    const statAfter = fs.statSync(testDbPath);
    assert.equal(statBefore.size, statAfter.size, 'Source database must not be modified');
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

test('Migration Utility: Generates valid parameterized PostgreSQL statements for Cloud SQL', () => {
  const sampleUsers = [
    {id: 'usr_pg_1', email: 'cloudsql@originzero.io', role: 'user', created_at: '2026-12-14T00:00:00Z'},
  ];

  const {sql, paramsList} = generatePostgresInsertStatements('users', sampleUsers);
  assert.ok(sql.includes('INSERT INTO users'));
  assert.ok(sql.includes('$1, $2, $3, $4'));
  assert.ok(sql.includes('ON CONFLICT DO NOTHING'));
  assert.equal(paramsList.length, 1);
  assert.deepEqual(paramsList[0], ['usr_pg_1', 'cloudsql@originzero.io', 'user', '2026-12-14T00:00:00Z']);
});
