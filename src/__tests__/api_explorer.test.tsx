import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  API_EXPLORER_ENDPOINTS,
  EXPLORER_GROUPS,
  findExplorerEndpoint,
} from '@/src/data/apiExplorer';
import {
  generateCurlCode,
  generatePythonCode,
  generateTypeScriptCode,
} from '@/src/components/api-explorer/codeGen';
import { stripApiKeyFromText } from '@/src/lib/apiClient';

const mockUseCustomerAuth = vi.fn();

vi.mock('@/src/contexts/CustomerAuthContext', () => ({
  useCustomerAuth: () => mockUseCustomerAuth(),
}));

import { ApiExplorer } from '@/src/components/api-explorer/ApiExplorer';

function makeAuth(overrides: Record<string, unknown> = {}) {
  return {
    ready: true,
    authenticated: false,
    user: null,
    organizations: [],
    activeOrg: null,
    onboarding: null,
    csrfToken: null,
    routePath: '/api',
    navigate: vi.fn(),
    refreshAuth: vi.fn(async () => {}),
    login: vi.fn(async () => ({ organizations: [] })),
    register: vi.fn(async () => ({ verificationEmailSent: false, productIntent: null })),
    logout: vi.fn(async () => {}),
    getDashboardHeaders: vi.fn(() => ({})),
    ...overrides,
  };
}

describe('API Explorer registry, codegen, and component', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUseCustomerAuth.mockReturnValue(makeAuth());
  });

  it('registers all 15 curated endpoints across the three platform groups', () => {
    expect(API_EXPLORER_ENDPOINTS.length).toBe(15);
    const groups = new Set(API_EXPLORER_ENDPOINTS.map((ep) => ep.group));
    expect(Array.from(groups).sort()).toEqual([...EXPLORER_GROUPS].sort());

    for (const ep of API_EXPLORER_ENDPOINTS) {
      expect(ep.path.startsWith('/')).toBe(true);
      expect(['GET', 'POST', 'DELETE']).toContain(ep.method);
      expect(ep.sampleResponse).toBeTruthy();
    }

    expect(findExplorerEndpoint('retrieve').path).toBe('/api/retrieve');
    expect(findExplorerEndpoint('unknown-id').id).toBe('retrieve');
  });

  it('generates clean cURL, TypeScript SDK, and Python SDK code without raw secrets', () => {
    const retrieve = findExplorerEndpoint('retrieve');
    const curl = generateCurlCode({
      endpoint: retrieve,
      baseUrl: 'http://localhost:3000',
      pathValues: {},
      queryValues: {},
      bodyValues: { url: 'https://example.org', policy: 'balanced' },
    });
    const ts = generateTypeScriptCode({
      endpoint: retrieve,
      baseUrl: 'http://localhost:3000',
      pathValues: {},
      queryValues: {},
      bodyValues: { url: 'https://example.org', policy: 'balanced' },
    });
    const py = generatePythonCode({
      endpoint: retrieve,
      baseUrl: 'http://localhost:3000',
      pathValues: {},
      queryValues: {},
      bodyValues: { url: 'https://example.org', policy: 'balanced' },
    });

    expect(curl).toContain('http://localhost:3000/api/retrieve');
    expect(curl).toContain('$ORIGINZERO_API_KEY');
    expect(ts).toContain('client.retrieveUrl(');
    expect(py).toContain('client.retrieve_url(');
  });

  it('redacts raw API keys and bearer tokens from text', () => {
    const leaked = 'Failed using Bearer oz_live_SecretToken12345 in debug log';
    const clean = stripApiKeyFromText(leaked, 'oz_live_SecretToken12345');
    expect(clean).not.toContain('oz_live_SecretToken12345');
    expect(clean).toContain('[REDACTED_KEY]');
  });

  it('validates required inputs and displays sanitized 401 errors on bad keys', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: 'Invalid key oz_live_badkey123456',
          code: 'UNAUTHORIZED',
        }),
        { status: 401, statusText: 'Unauthorized', headers: { 'content-type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<ApiExplorer initialEndpointId="retrieve" syncUrlQuery={false} />);

    const keyInput = screen.getByLabelText('API Key') as HTMLInputElement;
    expect(keyInput.type).toBe('password');

    // Submit empty key -> validation error prevents fetch
    fireEvent.click(screen.getByRole('button', { name: /Send Request/i }));
    expect(await screen.findByText(/Enter an API key/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    // Enter bad key -> executes fetch, returns 401 banner and masks secret
    fireEvent.change(keyInput, { target: { value: 'oz_live_badkey123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Send Request/i }));

    expect(await screen.findByText(/401 CLIENT ERROR/i)).toBeInTheDocument();
    expect(screen.getByText(/Request failed \(HTTP 401\)/i)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('oz_live_badkey123456');
  });

  it('shows workspace key selector masked by prefix when signed in and disables GIE endpoints when flag is off', async () => {
    mockUseCustomerAuth.mockReturnValue(makeAuth({ authenticated: true }));

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/keys')) {
        return new Response(
          JSON.stringify({
            keys: [
              {
                keyId: 'key_1',
                label: 'Prod Agent Key',
                keyPrefix: 'oz_live_ab12',
                isRevoked: false,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/gie/status')) {
        return new Response(JSON.stringify({ enabled: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<ApiExplorer initialEndpointId="gie-ontologies" syncUrlQuery={false} />);

    expect(await screen.findByText(/Prod Agent Key \(oz_live_ab12/i)).toBeInTheDocument();
    expect(
      await screen.findByText(/ORIGINZERO_GIE_ENABLED\) is disabled on this server/i)
    ).toBeInTheDocument();

    const sendBtn = screen.getByRole('button', { name: /Send Request/i });
    expect(sendBtn).toBeDisabled();
  });
});
