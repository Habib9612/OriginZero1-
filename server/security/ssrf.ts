import dns from 'node:dns/promises';
import net from 'node:net';
import {Agent} from 'undici';

export interface SsrfValidationOptions {
  allowLoopbackForTests?: boolean;
  dnsLookup?: (hostname: string) => Promise<Array<{address: string; family: number}>>;
}

export interface PinnedResolution {
  url: URL;
  address: string;
  family: 4 | 6;
}

export class SsrfBlockedError extends Error {
  readonly code = 'SSRF_BLOCKED';
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  '169.254.169.254',
]);

const SENSITIVE_QUERY_PARAM_RE =
  /^(token|access_token|refresh_token|id_token|key|apikey|api_key|secret|client_secret|password|passwd|auth|sig|signature|x-amz-signature|x-amz-credential)$/i;

const SENSITIVE_HEADER_RE =
  /^(authorization|cookie|set-cookie|x-api-key|proxy-authorization|x-auth-token)$/i;

export function parseIpv4ToUint32(ip: string): number | null {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function isRestrictedIpv4Uint32(n: number, allowLoopback = false): boolean {
  const a = (n >>> 24) & 0xff;
  const b = (n >>> 16) & 0xff;
  const c = (n >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 127) return !allowLoopback; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return false;
}

export function parseIpv6ToBigInt(ip: string): bigint | null {
  const clean = ip.replace(/^\[|\]$/g, '').split('%')[0];
  if (!net.isIPv6(clean)) return null;

  // Handle embedded IPv4 suffix (e.g. ::ffff:127.0.0.1)
  let work = clean;
  const lastColon = work.lastIndexOf(':');
  const tail = work.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4ToUint32(tail);
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = work.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && missing < 0) return null;

  const groups = [
    ...left,
    ...Array.from({length: halves.length === 2 ? missing : 0}, () => '0'),
    ...right,
  ];
  if (groups.length !== 8) return null;

  let value = 0n;
  for (const grp of groups) {
    const num = Number.parseInt(grp, 16);
    if (Number.isNaN(num) || num < 0 || num > 0xffff) return null;
    value = (value << 16n) | BigInt(num);
  }
  return value;
}

export function isPrivateOrRestrictedIp(ip: string, options: SsrfValidationOptions = {}): boolean {
  const cleanIp = ip.trim().replace(/\.+$/, '');
  const allowLoopback = Boolean(options.allowLoopbackForTests);
  const v4 = parseIpv4ToUint32(cleanIp);
  if (v4 !== null) {
    return isRestrictedIpv4Uint32(v4, allowLoopback);
  }

  const v6 = parseIpv6ToBigInt(cleanIp);
  if (v6 !== null) {
    if (v6 === 0n) return true; // :: unspecified
    if (v6 === 1n) return !allowLoopback; // ::1 loopback

    const top16 = Number((v6 >> 112n) & 0xffffn);
    const top10 = Number((v6 >> 118n) & 0x3ffn);
    const top8 = Number((v6 >> 120n) & 0xffn);
    const top7 = Number((v6 >> 121n) & 0x7fn);

    if (top7 === 0x7e) return true; // fc00::/7 Unique Local Addresses
    if (top10 === 0x3fa) return true; // fe80::/10 Link-local
    if (top8 === 0xff) return true; // ff00::/8 Multicast

    // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
    const upper96 = v6 >> 32n;
    if (upper96 === 0xffffn || upper96 === 0n) {
      const embeddedV4 = Number(v6 & 0xffffffffn);
      return isRestrictedIpv4Uint32(embeddedV4, allowLoopback);
    }

    // NAT64 64:ff9b::/96 (embedded IPv4 in low 32 bits)
    if (v6 >> 32n === 0x0064ff9b0000000000000000n) {
      const embeddedV4 = Number(v6 & 0xffffffffn);
      return isRestrictedIpv4Uint32(embeddedV4, allowLoopback);
    }

    // 6to4 2002::/16 (bits 16..47 encode IPv4)
    if (top16 === 0x2002) {
      const embeddedV4 = Number((v6 >> 80n) & 0xffffffffn);
      if (isRestrictedIpv4Uint32(embeddedV4, allowLoopback)) return true;
    }

    // Teredo 2001:0000::/32
    if (Number((v6 >> 96n) & 0xffffffffn) === 0x20010000) {
      return true;
    }

    return false;
  }

  return true;
}

export function normalizeAndValidateUrlSyntax(
  rawUrl: string,
  options: SsrfValidationOptions = {}
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SsrfBlockedError('Enter a valid URL starting with https:// or http://.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new SsrfBlockedError('Only http:// and https:// URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('URLs with embedded credentials are not permitted.');
  }

  const rawHostname = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!rawHostname) {
    throw new SsrfBlockedError('Target URL must include a valid hostname.');
  }

  const allowLoopback = Boolean(options.allowLoopbackForTests);
  const isLoopbackHostname =
    rawHostname === 'localhost' ||
    rawHostname === '127.0.0.1' ||
    rawHostname === '::1' ||
    rawHostname.endsWith('.localhost');

  if (!allowLoopback && (BLOCKED_HOSTNAMES.has(rawHostname) || rawHostname.endsWith('.localhost'))) {
    throw new SsrfBlockedError('Private or internal hostnames are blocked.');
  }

  if (
    rawHostname.endsWith('.local') ||
    rawHostname.endsWith('.internal') ||
    rawHostname.endsWith('.arpa')
  ) {
    throw new SsrfBlockedError('Internal network hostnames are blocked.');
  }

  if (net.isIP(rawHostname)) {
    if (isPrivateOrRestrictedIp(rawHostname, options)) {
      throw new SsrfBlockedError('Private, loopback, or metadata IP addresses are blocked.');
    }
  } else if (isLoopbackHostname && !allowLoopback) {
    throw new SsrfBlockedError('Loopback hostnames are blocked.');
  }

  return parsed;
}

export function getEffectivePort(url: URL): string {
  if (url.port) return url.port;
  if (url.protocol === 'https:') return '443';
  if (url.protocol === 'http:') return '80';
  return '';
}

const RESTRICTED_SERVICE_PORTS = new Set([
  21, // FTP
  22, // SSH
  23, // Telnet
  25, // SMTP
  53, // DNS
  69, // TFTP
  110, // POP3
  111, // RPCbind
  135, // MSRPC
  137, // NetBIOS
  138,
  139,
  143, // IMAP
  161, // SNMP
  389, // LDAP
  445, // SMB
  465, // SMTPS
  512,
  513,
  514, // syslog/rsh
  587, // SMTP submission
  636, // LDAPS
  873, // rsync
  993, // IMAPS
  995, // POP3S
  1080, // SOCKS proxy
  1433, // MSSQL
  1521, // Oracle
  2049, // NFS
  2375, // Docker plaintext
  2376, // Docker TLS
  3128, // Squid
  3306, // MySQL
  3389, // RDP
  5432, // PostgreSQL
  5900, // VNC
  6379, // Redis / Valkey
  6443, // Kubernetes API
  9000, // PHP-FPM / Portainer
  9200, // Elasticsearch
  10250, // Kubelet
  11211, // Memcached
  27017, // MongoDB
]);

const TEST_BLOCKED_INFRA_PORTS = new Set([
  1433, 1521, 2049, 2375, 2376, 3306, 3389, 5432, 5900, 6379, 6443, 9200, 10250, 11211, 27017,
]);

export function assertSafePort(
  url: URL,
  options: SsrfValidationOptions = {}
): void {
  const effectivePortStr = getEffectivePort(url);
  const portNum = Number(effectivePortStr);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new SsrfBlockedError(`Target port "${effectivePortStr}" is invalid.`);
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  const isLoopback =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.localhost');

  if (options.allowLoopbackForTests && isLoopback) {
    if (TEST_BLOCKED_INFRA_PORTS.has(portNum)) {
      throw new SsrfBlockedError(`Restricted infrastructure port ${portNum} is blocked.`);
    }
    return;
  }

  if (portNum < 1024 && portNum !== 80 && portNum !== 443) {
    throw new SsrfBlockedError(`Restricted privileged port ${portNum} is blocked.`);
  }
  if (RESTRICTED_SERVICE_PORTS.has(portNum)) {
    throw new SsrfBlockedError(`Restricted service port ${portNum} is blocked.`);
  }
}

function normalizeHostForOrigin(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
}

export function isSameOrigin(a: URL, b: URL): boolean {
  if (a.protocol !== b.protocol) return false;
  if (normalizeHostForOrigin(a.hostname) !== normalizeHostForOrigin(b.hostname)) return false;
  return getEffectivePort(a) === getEffectivePort(b);
}

/**
 * Validates HTTP redirect transitions across discovery hops:
 * - Blocks protocol downgrades (https -> http) and non-HTTP(S) schemes.
 * - Allows same-origin, apex↔www, and cross-origin redirects.
 * - Cross-origin destinations are still fully re-validated by resolveAndPinPublicUrl
 *   (DNS pin + private IP checks) on every hop in the LITE layer.
 * - Allows standard http:80 -> https:443 upgrades; blocks arbitrary port switches.
 */
export function assertSafeRedirectTarget(
  fromUrl: URL,
  toUrl: URL,
  initialEffectivePort: string
): void {
  if (toUrl.protocol !== 'http:' && toUrl.protocol !== 'https:') {
    throw new SsrfBlockedError(`Redirect to unsupported protocol ${toUrl.protocol} blocked.`);
  }

  if (fromUrl.protocol === 'https:' && toUrl.protocol === 'http:') {
    throw new SsrfBlockedError('HTTPS-to-HTTP redirect downgrade is blocked.');
  }

  const fromPort = getEffectivePort(fromUrl);
  const toPort = getEffectivePort(toUrl);

  // Standard HTTP → HTTPS upgrade on default ports is always allowed.
  if (fromUrl.protocol === 'http:' && toUrl.protocol === 'https:') {
    if (fromPort === '80' && toPort === '443') {
      return;
    }
    // Non-default ports on protocol upgrade are treated cautiously.
    if (fromPort !== '80' || toPort !== '443' || initialEffectivePort !== '80') {
      throw new SsrfBlockedError(
        `Unsafe cross-port HTTP-to-HTTPS redirect (${fromPort} -> ${toPort}) is blocked.`
      );
    }
    return;
  }

  // Same protocol: allow same port or the original effective port from the first request.
  const matchesInitialOrSame =
    toPort === fromPort ||
    toPort === initialEffectivePort ||
    (toUrl.protocol === 'https:' && toPort === '443' && initialEffectivePort === '80');

  if (!matchesInitialOrSame) {
    throw new SsrfBlockedError(
      `Cross-port redirect (${fromPort} -> ${toPort}) is blocked.`
    );
  }

  // Cross-origin redirects are now permitted. Full SSRF validation (DNS pinning +
  // private-range checks) still runs on every hop via resolveAndPinPublicUrl.
}

export async function resolveAndPinPublicUrl(
  rawUrl: string,
  options: SsrfValidationOptions = {}
): Promise<PinnedResolution> {
  const parsed = normalizeAndValidateUrlSyntax(rawUrl, options);
  assertSafePort(parsed, options);
  const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '');

  const ipType = net.isIP(host);
  if (ipType === 4 || ipType === 6) {
    if (isPrivateOrRestrictedIp(host, options)) {
      throw new SsrfBlockedError('Private, loopback, or metadata IP addresses are blocked.');
    }
    return {url: parsed, address: host, family: ipType};
  }

  let records: Array<{address: string; family: number}>;
  try {
    records = options.dnsLookup
      ? await options.dnsLookup(host)
      : await dns.lookup(host, {all: true});
  } catch {
    throw new SsrfBlockedError(`Could not resolve hostname ${host}.`);
  }

  if (!records.length || records.some((r) => isPrivateOrRestrictedIp(r.address, options))) {
    throw new SsrfBlockedError('Target hostname resolves to a restricted network range.');
  }

  const preferred = records.find((r) => r.family === 4) ?? records[0];
  return {
    url: parsed,
    address: preferred.address,
    family: preferred.family === 6 ? 6 : 4,
  };
}

export function createPinnedDispatcher(pinned: PinnedResolution): Agent {
  const expectedHost = pinned.url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  return new Agent({
    connect: {
      timeout: 5000,
      lookup: (hostname, _options, callback) => {
        const clean = hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
        if (clean !== expectedHost) {
          callback(new SsrfBlockedError('Unexpected hostname during pinned socket connect.'), '', 4);
          return;
        }
        callback(null, [{address: pinned.address, family: pinned.family}]);
      },
    },
  });
}

export function redactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const [key] of parsed.searchParams.entries()) {
      if (SENSITIVE_QUERY_PARAM_RE.test(key)) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return '[invalid-url]';
  }
}

export function redactHeaders(
  headers: Record<string, string | string[] | undefined>
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!v) continue;
    clean[k] = SENSITIVE_HEADER_RE.test(k) ? '[REDACTED]' : Array.isArray(v) ? v.join(', ') : v;
  }
  return clean;
}
