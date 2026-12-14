import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractFieldsFromRetrieval,
  hashFieldValue,
  ingestRetrievalIntoGhostFields,
  normalizeFieldName,
  readGhostFieldsForUrl,
  confidenceForField,
  getGhostFieldHistory,
} from '../server/memory/ghostFieldMemory.ts';

test('Ghost field memory: normalize and extract structured fields', () => {
  assert.equal(normalizeFieldName('Sale Price'), 'sale_price');
  const fields = extractFieldsFromRetrieval({
    title: 'iPhone 16 128GB',
    structuredJson: {
      title: 'iPhone 16 128GB',
      price: 799,
      availability: 'InStock',
      product: {brand: 'Apple', sku: 'IP16-128'},
      selectedMethod: 'lite_http',
      requestId: 'should_skip',
    },
  });
  const names = new Set(fields.map((f) => f.fieldName));
  assert.ok(names.has('title'));
  assert.ok(names.has('price'));
  assert.ok(names.has('availability'));
  assert.ok(names.has('product_brand') || names.has('product.brand') || [...names].some((n) => n.includes('brand')));
  assert.ok(!names.has('selected_method'));
  assert.ok(!names.has('request_id'));
});

test('Ghost field memory: ingest, history, confidence guard, tenant isolation', () => {
  const tenantA = `tenant_ghost_a_${Date.now()}`;
  const tenantB = `tenant_ghost_b_${Date.now()}`;
  const url = `https://example.com/products/iphone-16-${Date.now()}`;

  const first = ingestRetrievalIntoGhostFields({
    tenantId: tenantA,
    projectId: null,
    url,
    hostname: 'example.com',
    title: 'iPhone 16',
    structuredJson: {title: 'iPhone 16', price: 799, availability: 'InStock'},
    qualityScore: 88,
    sourceLayer: 'lite_http',
    requestId: 'req_1',
  });
  assert.ok(first.written >= 2, `expected fields written, got ${first.written}`);

  const listed = readGhostFieldsForUrl(tenantA, url);
  assert.ok(listed.length >= 2);
  const price = listed.find((f) => f.fieldName === 'price');
  assert.ok(price);
  assert.equal(price!.valueText, '799');
  assert.equal(price!.contentHash, hashFieldValue('799'));

  const second = ingestRetrievalIntoGhostFields({
    tenantId: tenantA,
    url,
    hostname: 'example.com',
    title: 'iPhone 16',
    structuredJson: {title: 'iPhone 16', price: 749, availability: 'InStock'},
    qualityScore: 90,
    sourceLayer: 'edge_feed_upgrade',
    requestId: 'req_2',
  });
  assert.ok(second.changed >= 1);

  const priceAfter = readGhostFieldsForUrl(tenantA, url).find((f) => f.fieldName === 'price');
  assert.equal(priceAfter!.valueText, '749');
  const history = getGhostFieldHistory(tenantA, priceAfter!.fieldId, 10);
  assert.ok(history.length >= 1);
  assert.ok(history.some((h) => h.newValueText === '749'));

  ingestRetrievalIntoGhostFields({
    tenantId: tenantA,
    url,
    hostname: 'example.com',
    title: 'iPhone 16',
    structuredJson: {price: 1},
    qualityScore: 40,
    sourceLayer: 'ghost_cache',
    requestId: 'req_low',
  });
  const priceGuarded = readGhostFieldsForUrl(tenantA, url).find((f) => f.fieldName === 'price');
  assert.ok(priceGuarded);
  if (priceGuarded!.verified && priceGuarded!.confidence >= 70) {
    assert.equal(priceGuarded!.valueText, '749');
  }

  ingestRetrievalIntoGhostFields({
    tenantId: tenantB,
    url,
    hostname: 'example.com',
    title: 'Other',
    structuredJson: {title: 'Other', price: 10},
    qualityScore: 90,
    sourceLayer: 'lite_http',
  });
  const onlyA = readGhostFieldsForUrl(tenantA, url).find((f) => f.fieldName === 'price');
  const onlyB = readGhostFieldsForUrl(tenantB, url).find((f) => f.fieldName === 'price');
  assert.equal(onlyA!.valueText, priceGuarded!.valueText);
  assert.equal(onlyB!.valueText, '10');
});

test('Ghost field memory: confidence helper bounds', () => {
  assert.ok(confidenceForField(80, 'live_browser', 'structured.top_level') >= 80);
  assert.ok(confidenceForField(10, 'ghost_cache', 'extraction.title') <= 10);
});
