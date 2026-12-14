/**
 * Production must never boot with missing session secrets.
 */
export function assertProductionSessionSecret(isProduction: boolean, hasValidSessionSecret: boolean): void {
  if (isProduction && !hasValidSessionSecret) {
    const err = new Error(
      'Production startup failed: ORIGINZERO_SESSION_SECRET is required (min 16 characters).'
    );
    err.name = 'ConfigurationError';
    throw err;
  }
}
