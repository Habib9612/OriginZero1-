import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express, {type Request} from 'express';
import {
  ConfigurationError,
  getSanitizedConfigSummary,
  loadOriginZeroConfig,
  type OriginZeroConfig,
} from './server/config/env.ts';
import {IntelligenceEngine, mapRetrievalErrorToHttp} from './server/intelligence/routerEngine.ts';
import {installGhostRetrieveHook} from './server/memory/installGhostRetrieveHook.ts';
import {logStructured, telemetryStore} from './server/observability/telemetry.ts';
