/**
 * OriginZero Model Intelligence — Shared HTTP & Filename Helpers for Connectors.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import {safeConnectorFetch, type ConnectorGuardOptions} from '../connectorGuard.ts';
import {ConnectorError, type ConnectorSecretPayload} from '../types.ts';

const ALLOWED_VAULT_EXTS = new Set([
  'pdf',
  'docx',
  'xlsx',
  'pptx',
  'csv',
  'txt',
  'md',
  'markdown',
  'json',
  'xml',
  'html',
]);

export function sanitizeBaseUrl(raw: string, fallback: string): string {
  const value = (raw || fallback).trim().replace(/\/+$/, '');
  return value || fallback;
}

export function buildSafeFilename(rawName: string, defaultExt = 'txt'): string {
  const cleaned = String(rawName ?? 'document')
    .replace(/[\\/\0<>:"|?*]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120) || 'document';
  const ext = path.extname(cleaned).slice(1).toLowerCase();
  if (ext && ALLOWED_VAULT_EXTS.has(ext)) {
    return cleaned;
  }
  const safeExt = ALLOWED_VAULT_EXTS.has(defaultExt.toLowerCase()) ? defaultExt.toLowerCase() : 'txt';
  return `${cleaned}.${safeExt}`;
}

export function mimeForExtension(filename: string): string {
  const ext = path.extname(filename).slice(1).toLowerCase();
  switch (ext) {
    case 'pdf': return 'application/pdf';
    case 'docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xlsx': return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'pptx': return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'csv': return 'text/csv';
    case 'md':
    case 'markdown': return 'text/markdown';
    case 'json': return 'application/json';
    case 'xml': return 'application/xml';
    case 'html': return 'text/html';
    default: return 'text/plain';
  }
}

export function formatJsonBytes(payload: unknown): Buffer {
  return Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
}

export function extractBearerSecret(secret: ConnectorSecretPayload): string | null {
  return secret.accessToken?.trim() || secret.apiToken?.trim() || null;
}

export function buildAuthHeaders(secret: ConnectorSecretPayload, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...extra,
  };
  const bearer = extractBearerSecret(secret);
  if (bearer) {
    headers.Authorization = `Bearer ${bearer}`;
  } else if (secret.username && secret.password !== undefined) {
    const basic = Buffer.from(`${secret.username}:${secret.password}`, 'utf8').toString('base64');
    headers.Authorization = `Basic ${basic}`;
  }
  return headers;
}

export function checkHttpOk(status: number, provider: string, bodySnippet?: string): void {
  if (status >= 200 && status < 300) return;
  if (status === 401 || status === 403) {
    throw new ConnectorError(
      `${provider} authentication or permission denied (HTTP ${status}).`,
      status,
      'CONNECTOR_AUTH_FAILED',
      false
    );
  }
  if (status === 404) {
    throw new ConnectorError(
      `${provider} resource not found (HTTP 404).`,
      404,
      'RESOURCE_NOT_FOUND',
      false
    );
  }
  if (status >= 500) {
    throw new ConnectorError(
      `${provider} upstream error (HTTP ${status}).`,
      502,
      'UPSTREAM_ERROR',
      true
    );
  }
  const safeDetail = bodySnippet ? ` ${bodySnippet.replace(/\s+/g, ' ').slice(0, 120)}` : '';
  throw new ConnectorError(
    `${provider} request failed (HTTP ${status}).${safeDetail}`,
    status,
    'CONNECTOR_HTTP_ERROR',
    false
  );
}

export function sha256Hex(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function exchangeOAuthFormToken(input: {
  tokenUrl: string;
  body: Record<string, string>;
  allowedHosts?: string[];
  guardOptions?: ConnectorGuardOptions;
  provider: string;
  extraHeaders?: Record<string, string>;
}): Promise<ConnectorSecretPayload> {
  const encoded = new URLSearchParams(input.body).toString();
  const res = await safeConnectorFetch({
    url: input.tokenUrl,
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      ...(input.extraHeaders ?? {}),
    },
    body: encoded,
    allowedHosts: input.allowedHosts,
    guardOptions: input.guardOptions,
  });
  checkHttpOk(res.status, input.provider);
  const data = res.json<Record<string, any>>();
  if (data.error || !data.access_token) {
    throw new ConnectorError(
      `${input.provider} OAuth token exchange failed: ${String(data.error_description || data.error || 'missing access_token')}`,
      401,
      'OAUTH_EXCHANGE_FAILED',
      false
    );
  }
  const expiresInSec = Number(data.expires_in ?? 0);
  return {
    accessToken: String(data.access_token),
    refreshToken: data.refresh_token ? String(data.refresh_token) : undefined,
    tokenType: data.token_type ? String(data.token_type) : 'Bearer',
    expiresAt: expiresInSec > 0 ? new Date(Date.now() + expiresInSec * 1000).toISOString() : undefined,
    scopes: typeof data.scope === 'string' ? data.scope.split(/[,\s]+/).filter(Boolean) : undefined,
  };
}
