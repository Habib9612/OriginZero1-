import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiRequest = vi.fn();

vi.mock('@/src/lib/apiClient', () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
}));

import { SourceIntelligencePanel } from '@/src/components/SourceIntelligencePanel';
import { ConnectorsSection } from '@/src/components/dashboard/sections/ConnectorsSection';

describe('Gap Closure UI Panels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/auth/session') {
          return new Response(JSON.stringify({ csrfToken: 'test-csrf' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.startsWith('/api/registry/domains')) {
          return new Response(JSON.stringify({ domains: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/registry/shadow-metrics') {
          return new Response(
            JSON.stringify({
              totalShadowConsultations: 14,
              matchedRecommendations: 12,
              matchRatePct: 85.7,
              consultationLatency: { p50Ms: 2, p95Ms: 5 },
              confidenceDistribution: { high: 10, medium: 3, low: 1 },
              activeRouting: {
                mode: 'advisory',
                enabled: true,
                hintsEvaluatedCount: 14,
                hintsAppliedCount: 8,
                hintsAcceptedCount: 7,
                acceptanceRatePct: 87.5,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );
  });

  it('SourceIntelligencePanel renders read-only Active Routing block with mode, hints applied count, and acceptance rate', async () => {
    render(
      <SourceIntelligencePanel
        initSession={async () => 'test-csrf'}
        getHeaders={(token) => ({ 'X-CSRF-Token': token || 'test-csrf' })}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('sir-active-routing-status')).toBeInTheDocument();
    });

    const panel = screen.getByTestId('sir-active-routing-status');
    expect(panel).toHaveTextContent('Active Routing');
    expect(panel).toHaveTextContent('advisory');
    expect(panel).toHaveTextContent('8');
    expect(panel).toHaveTextContent('87.5%');
  });

  it('ConnectorsSection groups cards by category with license badge, rate-limit badge, and per-group empty states', async () => {
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url === '/api/model-intelligence/connectors/catalog') {
        return {
          catalog: [
            {
              connectorId: 'arxiv',
              provider: 'arxiv',
              category: 'research',
              displayName: 'arXiv',
              version: '1.0.0',
              implemented: true,
              description: 'arXiv preprints',
              authTypes: ['none'],
              defaultAuthType: 'none',
              supportsPermissionsSync: false,
              permissionNotes: 'Public',
              license: 'arXiv non-exclusive distribution',
              rateLimitInfo: { requestsPerMinute: 20, maxConcurrency: 1, requestsPerSecond: 0.33 },
              requiredConfigFields: [],
              supportedWebhookEvents: [],
            },
            {
              connectorId: 'stack_exchange',
              provider: 'stack_exchange',
              category: 'community',
              displayName: 'Stack Exchange',
              version: '1.0.0',
              implemented: false,
              featureFlag: 'ORIGINZERO_CONNECTOR_STACK_EXCHANGE_ENABLED',
              description: 'Q&A API v2.3',
              authTypes: ['none'],
              defaultAuthType: 'none',
              supportsPermissionsSync: false,
              permissionNotes: 'CC BY-SA 4.0',
              license: 'CC BY-SA 4.0',
              rateLimitInfo: { requestsPerMinute: 300, maxConcurrency: 3 },
              requiredConfigFields: [],
              supportedWebhookEvents: [],
            },
          ],
        };
      }
      if (url === '/api/model-intelligence/connectors') return { connectors: [] };
      if (url === '/api/model-intelligence/spaces') return { spaces: [] };
      if (url === '/api/model-intelligence/connectors/dead-letter') return { jobs: [] };
      return {};
    });

    render(<ConnectorsSection />);

    await waitFor(() => {
      expect(screen.getByTestId('connector-category-group-research')).toBeInTheDocument();
      expect(screen.getByTestId('connector-category-group-regulatory')).toBeInTheDocument();
      expect(screen.getByTestId('connector-category-group-community')).toBeInTheDocument();
      expect(screen.getByTestId('connector-category-group-media')).toBeInTheDocument();
    });

    // Badges rendered per card
    expect(screen.getByTestId('connector-license-badge-arxiv')).toHaveTextContent(
      'arXiv non-exclusive distribution'
    );
    expect(screen.getByTestId('connector-ratelimit-badge-arxiv')).toHaveTextContent(
      '0.33 req/s (20 rpm) · 1 conc'
    );
    expect(screen.getByTestId('connector-license-badge-stack_exchange')).toHaveTextContent(
      'CC BY-SA 4.0'
    );
    expect(screen.getByTestId('connector-ratelimit-badge-stack_exchange')).toHaveTextContent(
      '300 rpm · 3 conc'
    );

    // Empty state rendered for empty category groups
    expect(screen.getByTestId('connector-category-empty-regulatory')).toHaveTextContent(
      'No connectors available in Regulatory & Filings yet.'
    );
    expect(screen.getByTestId('connector-category-empty-media')).toHaveTextContent(
      'No connectors available in Media & Video yet.'
    );
  });
});
