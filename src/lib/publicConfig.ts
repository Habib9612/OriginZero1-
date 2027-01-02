export interface PublicPlatformConfig {
  waitlistEnabled: boolean;
  analyticsEnabled: boolean;
}

const DEFAULT_CONFIG: PublicPlatformConfig = {
  waitlistEnabled: false,
  analyticsEnabled: true,
};

let cachedConfig: PublicPlatformConfig | null = null;
let inflight: Promise<PublicPlatformConfig> | null = null;

export async function fetchPublicConfig(): Promise<PublicPlatformConfig> {
  if (cachedConfig) return cachedConfig;
  if (inflight) return inflight;

  inflight = fetch('/api/public/config', {
    method: 'GET',
    headers: {Accept: 'application/json'},
  })
    .then(async (res) => {
      if (!res.ok) return DEFAULT_CONFIG;
      const data = (await res.json()) as Partial<PublicPlatformConfig>;
      const resolved: PublicPlatformConfig = {
        waitlistEnabled: Boolean(data.waitlistEnabled),
        analyticsEnabled: data.analyticsEnabled !== false,
      };
      cachedConfig = resolved;
      return resolved;
    })
    .catch(() => DEFAULT_CONFIG)
    .finally(() => {
      inflight = null;
    });

  return inflight;
}

export function resetPublicConfigCache(): void {
  cachedConfig = null;
  inflight = null;
}
