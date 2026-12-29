/**
 * OriginZero Phase 11 — Sovereign / No-Provider Mode & Extended MCP Tool Flag Helpers.
 *
 * All flags default to FALSE so existing behavior is unchanged when unset.
 */

export const LOCAL_PROVIDER_IDS = [
  'ollama',
  'llamafactory',
  'openai_compatible',
  'custom_http',
] as const;

export const FRONTIER_PROVIDER_IDS = [
  'openai',
  'anthropic',
  'gemini',
  'litellm',
] as const;

export type LocalProviderId = (typeof LOCAL_PROVIDER_IDS)[number];

export function isNoProviderMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ORIGINZERO_NO_PROVIDER_MODE?.trim().toLowerCase() === 'true';
}

export function isMcpExtendedToolsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ORIGINZERO_MCP_EXTENDED_TOOLS?.trim().toLowerCase() === 'true';
}

export function isLocalModelProvider(provider: string): boolean {
  return (LOCAL_PROVIDER_IDS as readonly string[]).includes(provider.trim().toLowerCase());
}

export function isFrontierModelProvider(provider: string): boolean {
  return (FRONTIER_PROVIDER_IDS as readonly string[]).includes(provider.trim().toLowerCase());
}

export function getNoProviderModeDegradedFeatures(
  env: NodeJS.ProcessEnv = process.env
): string[] {
  if (!isNoProviderMode(env)) return [];
  return [
    'frontier_model_invocation (openai, anthropic, gemini, litellm)',
    'frontier_teacher_distillation (local/self-hosted teachers only)',
    'managed_provider_finetuning (use local LLaMA-Factory instead)',
  ];
}

export function formatNoProviderModeError(feature: string): {
  error: 'NO_PROVIDER_MODE';
  code: 'NO_PROVIDER_MODE';
  message: string;
} {
  return {
    error: 'NO_PROVIDER_MODE',
    code: 'NO_PROVIDER_MODE',
    message: `${feature} is unavailable while ORIGINZERO_NO_PROVIDER_MODE=true (Sovereign Mode). Use a local or self-hosted provider (ollama, llamafactory, openai_compatible, custom_http).`,
  };
}
