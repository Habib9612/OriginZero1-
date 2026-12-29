import test from 'node:test';
import assert from 'node:assert/strict';

test('Dataset Lineage & Drift module types and capabilities exist', async () => {
  const datasetTypes = await import('../server/model-intelligence/datasets/types.ts');
  assert.ok(datasetTypes);

  const datasetStore = await import('../server/model-intelligence/datasets/datasetStore.ts');
  assert.ok(datasetStore.DatasetStore);

  const datasetService = await import('../server/model-intelligence/datasets/datasetService.ts');
  assert.ok(datasetService.DatasetService);

  const datasetRoutes = await import('../server/model-intelligence/datasets/routes.ts');
  assert.ok(typeof datasetRoutes.createDatasetsRouter === 'function');
});
