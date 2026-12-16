/**
 * Production must never boot with missing session secrets.
 */
import crypto from 'node:crypto';
import {ConfigurationError} from './errors.ts';

export function assertProductionSessionSecret(isProduction: boolean, hasValidSessionSecret: boolean): void {
  if (isProduction && !hasValidSessionSecret) {
    throw new ConfigurationError(
      'Production startup failed: ORIGINZERO_SESSION_SECRET must be set and at least 16 characters.'
    );
  }
}
