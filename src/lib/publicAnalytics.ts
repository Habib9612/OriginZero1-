/**
 * Cookie-free first-party public pageview beacon.
 * Sends only pathname (no query string) and referrer hostname — zero cookies,
 * zero localStorage IDs, zero fingerprinting.
 */
import {fetchPublicConfig} from './publicConfig';

let lastRecordedPath: string | null = null;

const PUBLIC_PATH_PREFIXES = [
  '/',
  '/docs',
  '/pricing',
  '/features',
  '/security',
  '/trust',
  '/mcp',
  '/benchmarks',
  '/legal',
  '/privacy',
  '/terms',
  '/refunds',
  '/acceptable-use',
  '/signup',
  '/login',
];

function isPublicTrackablePath(pathname: string): boolean {
  if (pathname === '/') return true;
  if (pathname.startsWith('/console') || pathname.startsWith('/studio')) return false;
  return PUBLIC_PATH_PREFIXES.some((prefix) => prefix !== '/' && pathname.startsWith(prefix));
}

export async function recordFirstPartyPageview(rawPath: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const pathname = (rawPath || window.location.pathname).split('?')[0].split('#')[0] || '/';
  if (!isPublicTrackablePath(pathname)) return;
  if (lastRecordedPath === pathname) return;
  lastRecordedPath = pathname;

  try {
    const cfg = await fetchPublicConfig();
    if (!cfg.analyticsEnabled) return;
    const payload = JSON.stringify({
      path: pathname,
      referrer: typeof document !== 'undefined' && document.referrer ? document.referrer : null,
    });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], {type: 'application/json'});
      navigator.sendBeacon('/api/public/pageview', blob);
      return;
    }
    await fetch('/api/public/pageview', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: payload,
      keepalive: true,
    });
  } catch {
    // Analytics must never interrupt navigation
  }
}
