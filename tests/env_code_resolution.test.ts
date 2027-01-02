import assert from 'node:assert/strict';
import test from 'node:test';
import {loadOriginZeroConfig, resolveEnvironment} from '../server/config/env.ts';

test('resolveEnvironment maps aliases and falls back safely', () => {
  assert.equal(resolveEnvironment('dev', undefined), 'development');
  assert.equal(resolveEnvironment('development', undefined), 'development');
  assert.equal(resolveEnvironment('stage', undefined), 'staging');
  assert.equal(resolveEnvironment('staging', undefined), 'staging');
  assert.equal(resolveEnvironment('prod', undefined), 'production');
  assert.equal(resolveEnvironment('production', undefined), 'production');
  assert.equal(resolveEnvironment('test', undefined), 'test');

  // Case and whitespace normalization
  assert.equal(resolveEnvironment('  STAGING  ', undefined), 'staging');
  assert.equal(resolveEnvironment('PROD', undefined), 'production');

  // Unknown value falls back to NODE_ENV, then development
  assert.equal(resolveEnvironment('unknown_env', 'staging'), 'staging');
  assert.equal(resolveEnvironment('unknown_env', 'also_unknown'), 'development');
  assert.equal(resolveEnvironment(undefined, undefined), 'development');
});

test('ORIGINZERO_ENV_CODE takes precedence over NODE_ENV in loadOriginZeroConfig', () => {
  const stagingOverDev = loadOriginZeroConfig(
    {
      ORIGINZERO_ENV_CODE: 'stage',
      NODE_ENV: 'development',
    } as NodeJS.ProcessEnv,
    []
  );
  assert.equal(stagingOverDev.environment, 'staging');
  assert.equal(stagingOverDev.isProduction, false);
  assert.equal(stagingOverDev.isDevelopment, true);

  const prodOverDev = loadOriginZeroConfig(
    {
      ORIGINZERO_ENV_CODE: 'prod',
      NODE_ENV: 'development',
      ORIGINZERO_SESSION_SECRET: 'test-production-session-secret-0123456789',
      ORIGINZERO_REQUIRE_API_KEY: 'false',
    } as NodeJS.ProcessEnv,
    []
  );
  assert.equal(prodOverDev.environment, 'production');
  assert.equal(prodOverDev.isProduction, true);
  assert.equal(prodOverDev.isDevelopment, false);
  assert.equal(prodOverDev.auth.requireApiKey, true);

  const devOverStaging = loadOriginZeroConfig(
    {
      ORIGINZERO_ENV_CODE: 'dev',
      NODE_ENV: 'staging',
    } as NodeJS.ProcessEnv,
    []
  );
  assert.equal(devOverStaging.environment, 'development');

  const nodeEnvFallback = loadOriginZeroConfig(
    {
      NODE_ENV: 'staging',
    } as NodeJS.ProcessEnv,
    []
  );
  assert.equal(nodeEnvFallback.environment, 'staging');
});
