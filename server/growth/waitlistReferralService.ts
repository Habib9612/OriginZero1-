/**
 * OriginZero Waitlist & Referral Service.
 *
 * - Waitlist mode (ORIGINZERO_WAITLIST_ENABLED): position tracking + admin invite tokens
 *   (SHA-256 hashed at rest, 24h expiry, strictly single-use).
 * - Referral codes: tenant_id-derived HMAC code (unguessable, never leaks tenant_id).
 * - Dual SQLite + PostgreSQL parity.
 */
import crypto from 'node:crypto';
import type {OriginZeroConfig} from '../config/env.ts';
import {getActiveDatabaseDriver, getDatabase, getPostgresAdapter} from '../db/index.ts';
import type {ResendEmailService} from '../email/resendService.ts';
import {renderWaitlistInviteEmail} from '../email/templates/index.ts';

export interface WaitlistEntryDto {
  entryId: string;
  email: string;
  position: number;
  status: 'waiting' | 'invited' | 'joined';
  workload: string | null;
  volume: string | null;
  referralCode: string | null;
  invitedAt: string | null;
  inviteExpiresAt: string | null;
  inviteUsedAt: string | null;
  createdAt: string;
}

type SqliteLike = {
  exec: (sql: string) => void;
  prepare: (sql: string) => {
    all: (...args: unknown[]) => unknown[];
    get: (...args: unknown[]) => unknown;
    run: (...args: unknown[]) => {changes: number};
  };
};

let initializedSqliteDbs = new WeakSet<object>();

function getSqliteRaw(): SqliteLike {
  return (getDatabase() as unknown as {db: SqliteLike}).db;
}

function ensureSqliteTables(): void {
  const db = getSqliteRaw();
  if (initializedSqliteDbs.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS waitlist_entries (
      entry_id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      position INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'waiting',
      workload TEXT,
      volume TEXT,
      referral_code TEXT,
      invite_token_hash TEXT,
      invite_expires_at TEXT,
      invite_used_at TEXT,
      invited_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_waitlist_entries_position ON waitlist_entries(position);
    CREATE INDEX IF NOT EXISTS idx_waitlist_entries_status ON waitlist_entries(status);
    CREATE INDEX IF NOT EXISTS idx_waitlist_entries_token_hash ON waitlist_entries(invite_token_hash);

    CREATE TABLE IF NOT EXISTS referral_codes (
      tenant_id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
  `);
  initializedSqliteDbs.add(db);
}

export function resetGrowthSqliteCache(): void {
  initializedSqliteDbs = new WeakSet<object>();
}

function hashInviteToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function rowToEntry(row: Record<string, unknown>): WaitlistEntryDto {
  return {
    entryId: String(row.entry_id),
    email: String(row.email),
    position: Number(row.position),
    status: (String(row.status || 'waiting') as WaitlistEntryDto['status']),
    workload: row.workload ? String(row.workload) : null,
    volume: row.volume ? String(row.volume) : null,
    referralCode: row.referral_code ? String(row.referral_code) : null,
    invitedAt: row.invited_at ? String(row.invited_at) : null,
    inviteExpiresAt: row.invite_expires_at ? String(row.invite_expires_at) : null,
    inviteUsedAt: row.invite_used_at ? String(row.invite_used_at) : null,
    createdAt: String(row.created_at),
  };
}

export class WaitlistReferralService {
  private readonly config: OriginZeroConfig;
  private readonly emailService: ResendEmailService;

  constructor(deps: {config: OriginZeroConfig; emailService: ResendEmailService}) {
    this.config = deps.config;
    this.emailService = deps.emailService;
  }

  private getBaseUrl(): string {
    if (this.config.billing.appPublicUrl) {
      return this.config.billing.appPublicUrl.replace(/\/+$/, '');
    }
    return `http://localhost:${this.config.server.port}`;
  }

  async joinWaitlist(input: {
    email: string;
    workload?: string | null;
    volume?: string | null;
    referralCode?: string | null;
  }): Promise<{entry: WaitlistEntryDto; alreadyJoined: boolean}> {
    const email = input.email.trim().toLowerCase();
    const workload = input.workload?.trim().slice(0, 120) || null;
    const volume = input.volume?.trim().slice(0, 64) || null;
    const referralCode = input.referralCode?.trim().slice(0, 32) || null;
    const now = new Date().toISOString();

    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) throw new Error('Database adapter unavailable.');
      const existing = await pg.executeQuery(
        `SELECT * FROM waitlist_entries WHERE email = $1 LIMIT 1`,
        [email]
      );
      if (existing.rows.length > 0) {
        return {entry: rowToEntry(existing.rows[0] as Record<string, unknown>), alreadyJoined: true};
      }
      const posRes = await pg.executeQuery(
        `SELECT COALESCE(MAX(position), 0)::int AS max_pos FROM waitlist_entries`
      );
      const nextPos = Number((posRes.rows[0] as {max_pos?: number})?.max_pos ?? 0) + 1;
      const entryId = `wl_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      await pg.executeQuery(
        `INSERT INTO waitlist_entries (entry_id, email, position, status, workload, volume, referral_code, created_at)
         VALUES ($1, $2, $3, 'waiting', $4, $5, $6, $7)`,
        [entryId, email, nextPos, workload, volume, referralCode, now]
      );
      const inserted = await pg.executeQuery(`SELECT * FROM waitlist_entries WHERE entry_id = $1`, [entryId]);
      return {entry: rowToEntry(inserted.rows[0] as Record<string, unknown>), alreadyJoined: false};
    }

    ensureSqliteTables();
    const db = getSqliteRaw();
    const existing = db
      .prepare(`SELECT * FROM waitlist_entries WHERE email = ? LIMIT 1`)
      .get(email) as Record<string, unknown> | undefined;
    if (existing) {
      return {entry: rowToEntry(existing), alreadyJoined: true};
    }
    const maxRow = db
      .prepare(`SELECT COALESCE(MAX(position), 0) AS max_pos FROM waitlist_entries`)
      .get() as {max_pos?: number} | undefined;
    const nextPos = Number(maxRow?.max_pos ?? 0) + 1;
    const entryId = `wl_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    db.prepare(
      `INSERT INTO waitlist_entries (entry_id, email, position, status, workload, volume, referral_code, created_at)
       VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?)`
    ).run(entryId, email, nextPos, workload, volume, referralCode, now);
    const created = db.prepare(`SELECT * FROM waitlist_entries WHERE entry_id = ?`).get(entryId) as Record<string, unknown>;
    return {entry: rowToEntry(created), alreadyJoined: false};
  }

  async listWaitlist(limit = 200): Promise<WaitlistEntryDto[]> {
    const safeLimit = Math.min(500, Math.max(1, Math.trunc(limit)));
    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) return [];
      const res = await pg.executeQuery(
        `SELECT * FROM waitlist_entries ORDER BY position ASC LIMIT $1`,
        [safeLimit]
      );
      return (res.rows as Array<Record<string, unknown>>).map(rowToEntry);
    }
    ensureSqliteTables();
    const rows = getSqliteRaw()
      .prepare(`SELECT * FROM waitlist_entries ORDER BY position ASC LIMIT ?`)
      .all(safeLimit) as Array<Record<string, unknown>>;
    return rows.map(rowToEntry);
  }

  async issueWaitlistInvite(entryId: string): Promise<
    | {ok: true; entry: WaitlistEntryDto; inviteUrl: string; inviteToken: string; emailSent: boolean}
    | {ok: false; code: string; error: string}
  > {
    const rawToken = `ozw_${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = hashInviteToken(rawToken);
    const now = new Date();
    const invitedAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

    let updatedRow: Record<string, unknown> | undefined;

    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) return {ok: false, code: 'DB_UNAVAILABLE', error: 'Database unavailable.'};
      const res = await pg.executeQuery(
        `UPDATE waitlist_entries
         SET status = 'invited', invite_token_hash = $1, invite_expires_at = $2, invite_used_at = NULL, invited_at = $3
         WHERE entry_id = $4
         RETURNING *`,
        [tokenHash, expiresAt, invitedAt, entryId]
      );
      updatedRow = res.rows[0] as Record<string, unknown> | undefined;
    } else {
      ensureSqliteTables();
      const db = getSqliteRaw();
      const info = db
        .prepare(
          `UPDATE waitlist_entries
           SET status = 'invited', invite_token_hash = ?, invite_expires_at = ?, invite_used_at = NULL, invited_at = ?
           WHERE entry_id = ?`
        )
        .run(tokenHash, expiresAt, invitedAt, entryId);
      if (info.changes > 0) {
        updatedRow = db
          .prepare(`SELECT * FROM waitlist_entries WHERE entry_id = ? LIMIT 1`)
          .get(entryId) as Record<string, unknown> | undefined;
      }
    }

    if (!updatedRow) {
      return {ok: false, code: 'NOT_FOUND', error: 'Waitlist entry not found.'};
    }

    const entry = rowToEntry(updatedRow);
    const inviteUrl = `${this.getBaseUrl()}/signup?invite=${encodeURIComponent(rawToken)}`;

    let emailSent = false;
    if (this.emailService.isConfigured()) {
      const tpl = renderWaitlistInviteEmail({email: entry.email, inviteUrl, expiresHours: 24});
      const res = await this.emailService.sendRawEmail({
        to: entry.email,
        subject: tpl.subject,
        html: tpl.html,
        text: tpl.text,
        idempotencyKey: `wl-invite-${entry.entryId}-${invitedAt}`,
      });
      emailSent = res.sent;
    }

    return {ok: true, entry, inviteUrl, inviteToken: rawToken, emailSent};
  }

  async consumeWaitlistInviteToken(
    rawToken: string,
    email: string
  ): Promise<{ok: true; entryId: string; referralCode: string | null} | {ok: false; code: string; error: string}> {
    const trimmed = rawToken.trim();
    if (!trimmed) {
      return {ok: false, code: 'WAITLIST_TOKEN_REQUIRED', error: 'An invite token is required while waitlist mode is active.'};
    }
    const tokenHash = hashInviteToken(trimmed);
    const nowIso = new Date().toISOString();
    const normalizedEmail = email.trim().toLowerCase();

    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) return {ok: false, code: 'DB_UNAVAILABLE', error: 'Database unavailable.'};
      const existing = await pg.executeQuery(
        `SELECT * FROM waitlist_entries WHERE invite_token_hash = $1 LIMIT 1`,
        [tokenHash]
      );
      const row = existing.rows[0] as Record<string, unknown> | undefined;
      if (!row) {
        return {ok: false, code: 'INVALID_INVITE_TOKEN', error: 'Invite token is invalid.'};
      }
      if (String(row.email).toLowerCase() !== normalizedEmail) {
        return {ok: false, code: 'INVITE_EMAIL_MISMATCH', error: 'This invite token is assigned to a different email address.'};
      }
      if (row.invite_used_at) {
        return {ok: false, code: 'INVITE_TOKEN_USED', error: 'This invite token has already been used.'};
      }
      if (!row.invite_expires_at || String(row.invite_expires_at) < nowIso) {
        return {ok: false, code: 'INVITE_TOKEN_EXPIRED', error: 'This invite token has expired.'};
      }
      const upd = await pg.executeQuery(
        `UPDATE waitlist_entries
         SET status = 'joined', invite_used_at = $1
         WHERE entry_id = $2 AND invite_used_at IS NULL`,
        [nowIso, String(row.entry_id)]
      );
      if ((upd.rowCount ?? 0) === 0) {
        return {ok: false, code: 'INVITE_TOKEN_USED', error: 'This invite token has already been used.'};
      }
      return {
        ok: true,
        entryId: String(row.entry_id),
        referralCode: row.referral_code ? String(row.referral_code) : null,
      };
    }

    ensureSqliteTables();
    const db = getSqliteRaw();
    const row = db
      .prepare(`SELECT * FROM waitlist_entries WHERE invite_token_hash = ? LIMIT 1`)
      .get(tokenHash) as Record<string, unknown> | undefined;
    if (!row) {
      return {ok: false, code: 'INVALID_INVITE_TOKEN', error: 'Invite token is invalid.'};
    }
    if (String(row.email).toLowerCase() !== normalizedEmail) {
      return {ok: false, code: 'INVITE_EMAIL_MISMATCH', error: 'This invite token is assigned to a different email address.'};
    }
    if (row.invite_used_at) {
      return {ok: false, code: 'INVITE_TOKEN_USED', error: 'This invite token has already been used.'};
    }
    if (!row.invite_expires_at || String(row.invite_expires_at) < nowIso) {
      return {ok: false, code: 'INVITE_TOKEN_EXPIRED', error: 'This invite token has expired.'};
    }
    const info = db
      .prepare(
        `UPDATE waitlist_entries
         SET status = 'joined', invite_used_at = ?
         WHERE entry_id = ? AND invite_used_at IS NULL`
      )
      .run(nowIso, String(row.entry_id));
    if (info.changes === 0) {
      return {ok: false, code: 'INVITE_TOKEN_USED', error: 'This invite token has already been used.'};
    }
    return {
      ok: true,
      entryId: String(row.entry_id),
      referralCode: row.referral_code ? String(row.referral_code) : null,
    };
  }

  deriveReferralCode(tenantId: string): string {
    const digest = crypto
      .createHmac('sha256', this.config.auth.sessionSecret)
      .update(`referral:${tenantId}`)
      .digest('hex')
      .slice(0, 12);
    return `ozr_${digest}`;
  }

  async getOrCreateReferralCode(tenantId: string): Promise<{code: string; referralUrl: string; referralCount: number}> {
    const derived = this.deriveReferralCode(tenantId);
    const now = new Date().toISOString();
    let code = derived;
    let referralCount = 0;

    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (pg) {
        await pg.executeQuery(
          `INSERT INTO referral_codes (tenant_id, code, created_at)
           VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id) DO NOTHING`,
          [tenantId, derived, now]
        );
        const row = await pg.executeQuery(
          `SELECT code FROM referral_codes WHERE tenant_id = $1 LIMIT 1`,
          [tenantId]
        );
        if (row.rows[0]) code = String((row.rows[0] as {code: string}).code);

        const cnt = await pg.executeQuery(
          `SELECT COUNT(*)::int AS cnt FROM analytics_events WHERE tenant_id = $1 AND event = 'referral_signup'`,
          [tenantId]
        );
        referralCount = Number((cnt.rows[0] as {cnt?: number})?.cnt ?? 0);
      }
    } else {
      ensureSqliteTables();
      const db = getSqliteRaw();
      db.prepare(
        `INSERT OR IGNORE INTO referral_codes (tenant_id, code, created_at) VALUES (?, ?, ?)`
      ).run(tenantId, derived, now);
      const row = db
        .prepare(`SELECT code FROM referral_codes WHERE tenant_id = ? LIMIT 1`)
        .get(tenantId) as {code?: string} | undefined;
      if (row?.code) code = row.code;

      try {
        const cnt = db
          .prepare(`SELECT COUNT(*) AS cnt FROM analytics_events WHERE tenant_id = ? AND event = 'referral_signup'`)
          .get(tenantId) as {cnt?: number} | undefined;
        referralCount = Number(cnt?.cnt ?? 0);
      } catch {
        referralCount = 0;
      }
    }

    return {
      code,
      referralUrl: `${this.getBaseUrl()}/signup?ref=${encodeURIComponent(code)}`,
      referralCount,
    };
  }

  async resolveReferrerTenantId(code: string | null | undefined): Promise<string | null> {
    const trimmed = code?.trim();
    if (!trimmed || !/^ozr_[a-f0-9]{12}$/i.test(trimmed)) return null;
    if (getActiveDatabaseDriver() === 'postgres') {
      const pg = getPostgresAdapter();
      if (!pg) return null;
      const res = await pg.executeQuery(
        `SELECT tenant_id FROM referral_codes WHERE code = $1 LIMIT 1`,
        [trimmed.toLowerCase()]
      );
      return res.rows[0] ? String((res.rows[0] as {tenant_id: string}).tenant_id) : null;
    }
    ensureSqliteTables();
    const row = getSqliteRaw()
      .prepare(`SELECT tenant_id FROM referral_codes WHERE code = ? LIMIT 1`)
      .get(trimmed.toLowerCase()) as {tenant_id?: string} | undefined;
    return row?.tenant_id ?? null;
  }
}
