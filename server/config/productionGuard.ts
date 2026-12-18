/**
 * Enforce explicit session secrets in strict production setups
 * (when ORIGINZERO_REQUIRE_SESSION_SECRET=true).
 * Otherwise, env.ts falls back to an in-memory CSPRNG secret (`crypto.randomBytes(32)`).
 */
import {ConfigurationError} from './errors.ts';

export function assertProductionSessionSecret(
  isProduction: boolean,
  hasValidSessionSecret: boolean,
  requireExplicit = false
): void {
  if (isProduction && requireExplicit && !hasValidSessionSecret) {
    throw new ConfigurationError(
      'Production startup failed: ORIGINZERO_SESSION_SECRET must be set and at least 16 characters when ORIGINZERO_REQUIRE_SESSION_SECRET=true.'
    );
  }
}
