/**
 * Production must never boot with missing session secrets.
 */
import {ConfigurationError} from './errors.ts';

export function assertProductionSessionSecret(isProduction: boolean, hasValidSessionSecret: boolean): void {
  if (isProduction && !hasValidSessionSecret) {
    throw new ConfigurationError(
      'Production startup failed: ORIGINZERO_SESSION_SECRET is required (min 16 characters).'
    );
  }
}
