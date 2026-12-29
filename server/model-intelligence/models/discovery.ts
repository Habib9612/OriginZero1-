/**
 * OriginZero Model Intelligence — Local Model Server Auto-Discovery (Phase 9).
 *
 * Security invariants:
 *  - Fixed allowlist ONLY (no port scanning, no arbitrary user-supplied hosts).
 *  - Short-circuits without probing when ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS != 'true'.
 *  - Every probe validates via `endpointGuard` (`validateModelEndpointUrl` / `safeProviderFetch`).
 *  - Read-only GET list endpoints only (never invokes a model).
 *  - 3-second timeout per probe, executed in parallel via Promise.allSettled.
 */
import {
  readBoundedText,
  safeProviderFetch,
  validateModelEndpointUrl,
  type EndpointGuardOptions,
} from './endpointGuard.ts';
import type {ProviderId} from './types.ts';

export const DISCOVERY_TIMEOUT_MS = 3_000;
const DISCOVERY_MAX_BYTES = 512 * 1024; // 512 KB

export interface DiscoveredModelEntry {
  id: string;
  sizeBytes?: number;
  modifiedAt?: string;
}

export type DiscoveryProviderId = 'ollama' | 'openai_compatible' | 'llamafactory' | 'litellm';

export interface DiscoveredModelServer {
  providerId: DiscoveryProviderId;
  displayName: string;
  endpointUrl: string;
  reachable: boolean;
  models: DiscoveredModelEntry[];
  suggestedAuth: 'none' | 'bearer' | 'optional_bearer';
  notes?: string;
}

export interface DiscoveryResult {
  servers: DiscoveredModelServer[];
  discoveryEnabled: boolean;
}

interface AllowlistedServerSpec {
  providerId: DiscoveryProviderId;
  displayName: string;
  endpointUrl: string;
  probePath: string;
  protocol: 'ollama_tags' | 'openai_models';
  suggestedAuth: 'none' | 'bearer' | 'optional_bearer';
}

export function buildDiscoveryAllowlist(env: NodeJS.ProcessEnv = process.env): AllowlistedServerSpec[] {
  const list: AllowlistedServerSpec[] = [
    {
      providerId: 'ollama',
      displayName: 'Ollama',
      endpointUrl: 'http://127.0.0.1:11434',
      probePath: '/api/tags',
      protocol: 'ollama_tags',
      suggestedAuth: 'none',
    },
    {
      providerId: 'openai_compatible',
      displayName: 'LM Studio',
      endpointUrl: 'http://127.0.0.1:1234',
      probePath: '/v1/models',
      protocol: 'openai_models',
      suggestedAuth: 'optional_bearer',
    },
    {
      providerId: 'openai_compatible',
      displayName: 'vLLM',
      endpointUrl: 'http://127.0.0.1:8000',
      probePath: '/v1/models',
      protocol: 'openai_models',
      suggestedAuth: 'optional_bearer',
    },
    {
      providerId: 'openai_compatible',
      displayName: 'llama.cpp',
      endpointUrl: 'http://127.0.0.1:8080',
      probePath: '/v1/models',
      protocol: 'openai_models',
      suggestedAuth: 'optional_bearer',
    },
  ];

  const llamaFactoryUrl = (env.LLAMAFACTORY_URL || env.LLAMAFACTORY_API_URL || '').trim();
  if (llamaFactoryUrl) {
    list.push({
      providerId: 'llamafactory',
      displayName: 'LLaMA-Factory',
      endpointUrl: llamaFactoryUrl.replace(/\/+$/, ''),
      probePath: '/v1/models',
      protocol: 'openai_models',
      suggestedAuth: 'optional_bearer',
    });
  }

  const litellmUrl = (env.LITELLM_PROXY_URL || '').trim();
  if (litellmUrl) {
    list.push({
      providerId: 'litellm',
      displayName: 'LiteLLM proxy',
      endpointUrl: litellmUrl.replace(/\/+$/, ''),
      probePath: '/v1/models',
      protocol: 'openai_models',
      suggestedAuth: 'optional_bearer',
    });
  }

  return list;
}

function parseDiscoveredModels(
  protocol: 'ollama_tags' | 'openai_models',
  rawText: string
): DiscoveredModelEntry[] {
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }

  if (protocol === 'ollama_tags') {
    const items = Array.isArray(parsed?.models) ? parsed.models : [];
    return items
      .map((item: any): DiscoveredModelEntry | null => {
        const id = typeof item?.name === 'string' ? item.name.trim() : '';
        if (!id) return null;
        const entry: DiscoveredModelEntry = {id};
        if (typeof item?.size === 'number' && Number.isFinite(item.size)) {
          entry.sizeBytes = item.size;
        }
        if (typeof item?.modified_at === 'string' && item.modified_at.trim()) {
          entry.modifiedAt = item.modified_at.trim();
        }
        return entry;
      })
      .filter((x: DiscoveredModelEntry | null): x is DiscoveredModelEntry => x !== null);
  }

  const data = Array.isArray(parsed?.data) ? parsed.data : [];
  return data
    .map((item: any): DiscoveredModelEntry | null => {
      const id = typeof item?.id === 'string' ? item.id.trim() : '';
      if (!id) return null;
      return {id};
    })
    .filter((x: DiscoveredModelEntry | null): x is DiscoveredModelEntry => x !== null);
}

export type SafeProbeFetch = typeof safeProviderFetch;

export interface DiscoverModelsOptions {
  env?: NodeJS.ProcessEnv;
  allowLocalEndpoints?: boolean;
  timeoutMs?: number;
  guardOptions?: EndpointGuardOptions;
  /**
   * Optional test seam for mocking HTTP transport. Even when supplied,
   * `validateModelEndpointUrl` (endpointGuard) is ALWAYS executed first.
   */
  probeFetch?: SafeProbeFetch;
  validateEndpoint?: typeof validateModelEndpointUrl;
}

export function isLocalDiscoveryEnabled(options?: DiscoverModelsOptions): boolean {
  if (typeof options?.allowLocalEndpoints === 'boolean') {
    return options.allowLocalEndpoints;
  }
  const env = options?.env ?? process.env;
  return env.ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS === 'true';
}

export async function discoverLocalModelServers(
  options: DiscoverModelsOptions = {}
): Promise<DiscoveryResult> {
  if (!isLocalDiscoveryEnabled(options)) {
    return {
      servers: [],
      discoveryEnabled: false,
    };
  }

  const env = options.env ?? process.env;
  const allowlist = buildDiscoveryAllowlist(env);
  const timeoutMs = Math.max(200, Math.min(DISCOVERY_TIMEOUT_MS, options.timeoutMs ?? DISCOVERY_TIMEOUT_MS));
  const guardOpts: EndpointGuardOptions = {
    ...(options.guardOptions ?? {}),
    allowLocalEndpoints: true,
  };
  const validateFn = options.validateEndpoint ?? validateModelEndpointUrl;
  const fetchFn = options.probeFetch ?? safeProviderFetch;

  const settled = await Promise.allSettled(
    allowlist.map(async (spec): Promise<DiscoveredModelServer> => {
      const probeUrl = `${spec.endpointUrl.replace(/\/+$/, '')}${spec.probePath}`;

      // Mandatory SSRF boundary check even if a test mock probeFetch is provided
      await validateFn(spec.providerId as ProviderId, probeUrl, guardOpts);

      const {response, cleanup} = await fetchFn({
        provider: spec.providerId as ProviderId,
        url: probeUrl,
        method: 'GET',
        headers: {accept: 'application/json'},
        timeoutMs,
        guardOptions: guardOpts,
      });

      try {
        if (!response.ok) {
          return {
            providerId: spec.providerId,
            displayName: spec.displayName,
            endpointUrl: spec.endpointUrl,
            reachable: false,
            models: [],
            suggestedAuth: spec.suggestedAuth,
            notes: `Probe returned HTTP ${response.status}`,
          };
        }
        const text = await readBoundedText(
          response.body as ReadableStream<Uint8Array> | null,
          DISCOVERY_MAX_BYTES
        );
        const models = parseDiscoveredModels(spec.protocol, text);
        return {
          providerId: spec.providerId,
          displayName: spec.displayName,
          endpointUrl: spec.endpointUrl,
          reachable: true,
          models,
          suggestedAuth: spec.suggestedAuth,
          notes:
            models.length === 0
              ? 'Server reachable, no models installed'
              : models.length === 1
                ? '1 model installed'
                : `${models.length} models installed`,
        };
      } finally {
        cleanup();
      }
    })
  );

  const servers: DiscoveredModelServer[] = settled.map((result, idx) => {
    if (result.status === 'fulfilled') {
      return result.value;
    }
    const spec = allowlist[idx]!;
    const reason =
      result.reason instanceof Error ? result.reason.message : 'Unable to reach server';
    return {
      providerId: spec.providerId,
      displayName: spec.displayName,
      endpointUrl: spec.endpointUrl,
      reachable: false,
      models: [],
      suggestedAuth: spec.suggestedAuth,
      notes: reason.slice(0, 160),
    };
  });

  return {
    servers,
    discoveryEnabled: true,
  };
}
