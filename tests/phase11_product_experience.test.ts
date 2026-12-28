import test from 'node:test';
import assert from 'node:assert/strict';
import { headerNavGroups, footerNav } from '../src/config/navigation.ts';
import { pricingTiers } from '../src/config/pricing.ts';
import { siteConfig } from '../src/config/site.ts';

test('Phase 11: Navigation and Marketing Configuration Integrity', async (t) => {
  await t.test('headerNavGroups contains Product, Developers, and Resources with complete routes', () => {
    assert.strictEqual(headerNavGroups.length, 3);
    const productGroup = headerNavGroups.find((g) => g.label === 'Product');
    assert.ok(productGroup, 'Product group must be present in navigation');

    const expectedProductRoutes = [
      '/product/model-intelligence',
      '/product/web-intelligence',
      '/product/temporal-intelligence',
      '/product/connectors',
      '/product/data-vault',
      '/product/knowledge-spaces',
      '/product/retrieval-engine',
      '/product/ai-workspace',
      '/product/training-studio',
      '/product/evaluation',
      '/product/model-ops',
    ];

    for (const route of expectedProductRoutes) {
      const item = productGroup.items.find((i) => i.href === route);
      assert.ok(item, `Expected navigation item for route ${route}`);
      assert.ok(item.label.length > 0, `Item for ${route} must have a label`);
      assert.ok(item.description && item.description.length > 0, `Item for ${route} must have a description`);
    }

    const devGroup = headerNavGroups.find((g) => g.label === 'Developers');
    assert.ok(devGroup, 'Developers group must be present in navigation');
    assert.ok(devGroup.items.some((i) => i.href === '/developers/typescript-sdk'));
    assert.ok(devGroup.items.some((i) => i.href === '/developers/python-sdk'));
    assert.ok(devGroup.items.some((i) => i.href === '/developers/api-explorer'));
  });

  await t.test('footerNav covers all intelligence engines, capabilities, and developer SDKs', () => {
    assert.strictEqual(footerNav.length, 5);
    const engineGroup = footerNav.find((g) => g.title === 'Intelligence Engines');
    assert.ok(engineGroup);
    assert.ok(engineGroup.items.some((i) => i.href === '/product/model-intelligence'));
    assert.ok(engineGroup.items.some((i) => i.href === '/product/web-intelligence'));
    assert.ok(engineGroup.items.some((i) => i.href === '/product/temporal-intelligence'));
  });

  await t.test('pricingTiers reflects 5 database commercial plans with exact tokens and storage specs', () => {
    assert.strictEqual(pricingTiers.length, 5);
    const planCodes = pricingTiers.map((t) => t.planCode);
    assert.deepStrictEqual(planCodes, ['FREE', 'DEVELOPER', 'PRO', 'BUSINESS', 'ENTERPRISE']);

    const freeTier = pricingTiers.find((t) => t.planCode === 'FREE')!;
    assert.strictEqual(freeTier.monthlyPrice, '$0');
    assert.strictEqual(freeTier.specs.monthlyTokens, '10,000');
    assert.strictEqual(freeTier.specs.vaultStorage, '50 MB');

    const devTier = pricingTiers.find((t) => t.planCode === 'DEVELOPER')!;
    assert.strictEqual(devTier.monthlyPrice, '$29');
    assert.strictEqual(devTier.specs.monthlyTokens, '1,000,000');
    assert.strictEqual(devTier.specs.vaultStorage, '2 GB');

    const proTier = pricingTiers.find((t) => t.planCode === 'PRO')!;
    assert.strictEqual(proTier.monthlyPrice, '$79');
    assert.strictEqual(proTier.specs.monthlyTokens, '5,000,000');
    assert.strictEqual(proTier.specs.vaultStorage, '10 GB');

    const bizTier = pricingTiers.find((t) => t.planCode === 'BUSINESS')!;
    assert.strictEqual(bizTier.monthlyPrice, '$249');
    assert.strictEqual(bizTier.specs.monthlyTokens, '25,000,000');
    assert.strictEqual(bizTier.specs.vaultStorage, '50 GB');

    const entTier = pricingTiers.find((t) => t.planCode === 'ENTERPRISE')!;
    assert.strictEqual(entTier.monthlyPrice, 'Custom');
  });

  await t.test('siteConfig tagline defines core infrastructure value proposition', () => {
    assert.ok(siteConfig.tagline.toLowerCase().includes('web access'));
  });
});
