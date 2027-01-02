import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test as base, expect, type Page } from '@playwright/test';

export interface SeededTenant {
  email: string;
  password: string;
  name: string;
  orgName: string;
  userId: string;
  orgId: string;
  apiKey?: string;
}

interface E2EFixtures {
  seededTenant: SeededTenant;
  authenticatedPage: Page;
}

function getSqliteDbPath(): string {
  return process.env.ORIGINZERO_SQLITE_PATH || path.resolve(process.cwd(), 'data', 'originzero.db');
}

function markUserVerifiedInSqlite(userId: string): void {
  const dbPath = getSqliteDbPath();
  if (!userId || !fs.existsSync(dbPath)) return;
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(userId);
  } catch {
    // Ignore if schema differs or running against an external non-SQLite server
  } finally {
    db.close();
  }
}

export function cleanupTenantInSqlite(userId: string, orgId: string): void {
  const dbPath = getSqliteDbPath();
  if ((!userId && !orgId) || !fs.existsSync(dbPath)) return;
  const db = new DatabaseSync(dbPath);
  try {
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
    ).map((r) => r.name);

    const safeRun = (sql: string, ...params: string[]) => {
      try {
        db.prepare(sql).run(...params);
      } catch {
        // Ignore missing columns or FK order differences on optional tables
      }
    };

    if (orgId) {
      for (const t of [
        'tenant_onboarding',
        'mi_retrieval_runs',
        'mi_knowledge_spaces',
        'mi_raw_artifacts',
        'retrieval_history',
        'api_keys',
      ]) {
        if (tables.includes(t)) {
          safeRun(`DELETE FROM ${t} WHERE tenant_id = ?`, orgId);
        }
      }
      for (const t of ['audit_logs', 'subscriptions', 'invoices', 'projects', 'organization_members', 'organizations']) {
        if (tables.includes(t)) {
          safeRun(`DELETE FROM ${t} WHERE org_id = ?`, orgId);
        }
      }
    }

    if (userId) {
      for (const t of ['customer_sessions', 'auth_tokens']) {
        if (tables.includes(t)) {
          safeRun(`DELETE FROM ${t} WHERE user_id = ?`, userId);
        }
      }
      if (tables.includes('users')) {
        safeRun('DELETE FROM users WHERE id = ?', userId);
      }
    }
  } finally {
    db.close();
  }
}

export async function assertNoHorizontalOverflow(page: Page, width?: number): Promise<void> {
  if (width) {
    const current = page.viewportSize() || { width: 1280, height: 720 };
    await page.setViewportSize({ width, height: current.height });
    await page.waitForTimeout(150);
  }
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected (scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth})`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

export async function dismissSetupWizardIfPresent(page: Page): Promise<void> {
  const exploreBtn = page.getByRole('button', { name: 'Explore Console' });
  if (await exploreBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
    await exploreBtn.click();
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  }
}

export const test = base.extend<E2EFixtures>({
  seededTenant: async ({ context }, use) => {
    const uid = crypto.randomBytes(6).toString('hex');
    const tenant: SeededTenant = {
      email: `e2e-${uid}@originzero.test`,
      password: `E2ePass!${uid}`,
      name: `E2E User ${uid}`,
      orgName: `E2E Org ${uid}`,
      userId: '',
      orgId: '',
    };

    const res = await context.request.post('/api/auth/register', {
      data: {
        name: tenant.name,
        email: tenant.email,
        password: tenant.password,
        companyName: tenant.orgName,
      },
    });
    expect(res.ok(), `Expected test tenant registration to succeed (status ${res.status()})`).toBe(true);
    const body = (await res.json()) as {
      user?: { id?: string; defaultOrgId?: string };
      organization?: { orgId?: string };
    };
    tenant.userId = body.user?.id || '';
    tenant.orgId = body.organization?.orgId || body.user?.defaultOrgId || '';

    markUserVerifiedInSqlite(tenant.userId);

    await use(tenant);

    cleanupTenantInSqlite(tenant.userId, tenant.orgId);
  },

  authenticatedPage: async ({ page, seededTenant: _seededTenant }, use) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await use(page);

    expect(pageErrors, `Unexpected uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  },
});

export { expect };
