/**
 * Safe credential detection.
 * Checks for presence of environment variables and secrets without exposing raw values.
 */

export interface CredentialPresence {
  name: string;
  present: boolean;
  maskedHint?: string;
}

export function detectEnvironmentCredential(name: string): CredentialPresence {
  const value = process.env[name]?.trim();
  if (!value) {
    return { name, present: false };
  }

  // Safe hint: show first 3 and last 2 characters if length > 8, otherwise just boolean
  let maskedHint = 'configured';
  if (value.length > 8) {
    maskedHint = `${value.slice(0, 3)}...${value.slice(-2)} (len: ${value.length})`;
  }

  return {
    name,
    present: true,
    maskedHint,
  };
}

export function inspectIntegrationCredentials(required: string[], optional: string[] = []): {
  allRequiredPresent: boolean;
  missingRequired: string[];
  presentCredentials: string[];
  presenceMap: Record<string, CredentialPresence>;
} {
  const presenceMap: Record<string, CredentialPresence> = {};
  const missingRequired: string[] = [];
  const presentCredentials: string[] = [];

  for (const envKey of required) {
    const res = detectEnvironmentCredential(envKey);
    presenceMap[envKey] = res;
    if (res.present) {
      presentCredentials.push(envKey);
    } else {
      missingRequired.push(envKey);
    }
  }

  for (const envKey of optional) {
    const res = detectEnvironmentCredential(envKey);
    presenceMap[envKey] = res;
    if (res.present) {
      presentCredentials.push(envKey);
    }
  }

  return {
    allRequiredPresent: missingRequired.length === 0,
    missingRequired,
    presentCredentials,
    presenceMap,
  };
}
