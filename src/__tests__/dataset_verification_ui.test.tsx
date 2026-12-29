import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiRequest = vi.fn();
const mockFetchStudioCapabilities = vi.fn();

vi.mock('@/src/lib/apiClient', () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
}));

vi.mock('@/src/lib/studioCapabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/lib/studioCapabilities')>();
  return {
    ...actual,
    fetchStudioCapabilities: (...args: unknown[]) => mockFetchStudioCapabilities(...args),
  };
});

import { TrainingStudioSection } from '@/src/components/dashboard/sections/TrainingStudioSection';
import { DEFAULT_STUDIO_CAPABILITIES } from '@/src/lib/studioCapabilities';

function setupBaseMocks(overrides?: {
  capabilities?: Partial<typeof DEFAULT_STUDIO_CAPABILITIES>;
  freshnessScore?: number;
  staleCount?: number;
  verified?: boolean;
}) {
  const caps = {
    ...DEFAULT_STUDIO_CAPABILITIES,
    ...overrides?.capabilities,
  };
  mockFetchStudioCapabilities.mockResolvedValue(caps);

  const freshnessScore = overrides?.freshnessScore ?? 50;
  const staleCount = overrides?.staleCount ?? 1;
  const verified = overrides?.verified ?? false;

  mockApiRequest.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/model-intelligence/datasets') {
      return {
        datasets: [
          {
            datasetId: 'ds_verified_1',
            name: 'Production Policy KB',
            description: 'Verified compliance data',
            datasetType: 'qa',
            status: 'ready',
            latestVersionNumber: 1,
            recordCount: 2,
            approvedCount: 1,
            ...(caps.datasetFreshness ? { freshnessScore } : {}),
            ...(caps.verifiedDatasets && verified ? { verifiedAt: '2026-12-01T00:00:00.000Z' } : {}),
          },
        ],
      };
    }
    if (url === '/api/model-intelligence/spaces') return { spaces: [] };
    if (url === '/api/model-intelligence/models') return { models: [] };
    if (url === '/api/model-intelligence/evaluation/runs') return { runs: [] };
    if (url === '/api/model-intelligence/evaluation/recommendations') return { recommendations: [] };
    if (url === '/api/model-intelligence/finetuning/jobs') {
      return { enabled: false, jobs: [], compatibleModels: [] };
    }
    if (url === '/api/model-intelligence/datasets/ds_verified_1') {
      return {
        dataset: {
          datasetId: 'ds_verified_1',
          name: 'Production Policy KB',
          description: 'Verified compliance data',
          datasetType: 'qa',
          status: 'ready',
          latestVersionNumber: 1,
          recordCount: 2,
          approvedCount: 1,
        },
        versions: [{ versionId: 'ver_1', versionNumber: 1, recordCount: 2, createdAt: '2026-12-01T00:00:00.000Z' }],
        ...(caps.datasetFreshness
          ? {
              freshness: {
                score: freshnessScore,
                staleCount,
                totalCount: 2,
                oldestRecordAge: 3600,
                oldestStaleSince: staleCount > 0 ? '2026-12-10T00:00:00.000Z' : null,
                lastComputedAt: '2026-12-12T00:00:00.000Z',
              },
            }
          : {}),
        ...(caps.licenseTracking
          ? {
              licenseSummary: { MIT: 1, unknown: 1 },
            }
          : {}),
        ...(caps.verifiedDatasets
          ? {
              verification: {
                verified,
                verifiedAt: verified ? '2026-12-01T00:00:00.000Z' : null,
                qualityThreshold: 70,
                criteria: {
                  freshness: { met: freshnessScore >= 80, detail: `Freshness score ${freshnessScore}/100` },
                  provenance: { met: true, detail: 'All 2 records have provenance' },
                  licensing: { met: false, detail: 'License unknown on 1 record' },
                  governance: { met: false, detail: '1 record not approved (1 pending_review)' },
                  quality: { met: true, detail: 'Average quality score 92/100' },
                },
              },
            }
          : {}),
      };
    }
    if (url.startsWith('/api/model-intelligence/datasets/ds_verified_1/records?')) {
      return {
        records: [
          {
            recordId: 'rec_1',
            externalId: 'ext_1',
            prompt: 'Prompt 1',
            completion: 'Completion 1',
            context: null,
            sourceMetadata: { sourceFilename: 'a.html', governanceState: 'INCLUDED', isTrainingBlocked: false },
            qualityScores: { overallScore: 92, explanation: [] },
            validationStatus: 'approved',
            sourceLicense: 'MIT',
            licenseSource: 'declared',
          },
          {
            recordId: 'rec_2',
            externalId: 'ext_2',
            prompt: 'Prompt 2',
            completion: 'Completion 2',
            context: null,
            sourceMetadata: { sourceFilename: 'b.html', governanceState: 'INCLUDED', isTrainingBlocked: false },
            qualityScores: { overallScore: 92, explanation: [] },
            validationStatus: 'pending_review',
            sourceLicense: null,
            licenseSource: 'unknown',
          },
        ],
      };
    }
    if (url === '/api/model-intelligence/datasets/ds_verified_1/records/set-license' && init?.method === 'POST') {
      return { updatedCount: 2, licenseSummary: { 'Apache-2.0': 2, unknown: 0 } };
    }
    if (url === '/api/model-intelligence/datasets/ds_verified_1/re-retrieve' && init?.method === 'POST') {
      return { refreshedCount: 1, refreshedUrls: ['https://example.com'], totalRecords: 2 };
    }
    return {};
  });
}

describe('TrainingStudioSection Phase 12 (Freshness, License Tracking, Verified Badge)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hides all Phase 12 chips, badges, and panels when flags are off', async () => {
    setupBaseMocks({
      capabilities: {
        datasetFreshness: false,
        licenseTracking: false,
        verifiedDatasets: false,
      },
      verified: true,
      freshnessScore: 95,
    });

    render(<TrainingStudioSection />);

    await waitFor(() => {
      expect(screen.getByText('Production Policy KB')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('freshness-score-chip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('verified-dataset-badge')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Production Policy KB'));

    await waitFor(() => {
      expect(screen.getByText('Dataset Workspace')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('dataset-verification-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dataset-freshness-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dataset-license-panel')).not.toBeInTheDocument();
  });

  it('renders freshness chip, verified badge, criteria checklist, SPDX dropdowns, and re-retrieve when flags are on', async () => {
    setupBaseMocks({
      capabilities: {
        datasetFreshness: true,
        licenseTracking: true,
        verifiedDatasets: true,
      },
      freshnessScore: 50,
      staleCount: 1,
      verified: true,
    });

    render(<TrainingStudioSection />);

    await waitFor(() => {
      expect(screen.getByTestId('freshness-score-chip')).toHaveTextContent('Freshness: 50%');
      expect(screen.getByTestId('verified-dataset-badge')).toHaveTextContent('Verified');
    });

    fireEvent.click(screen.getByText('Production Policy KB'));

    await waitFor(() => {
      expect(screen.getByTestId('dataset-verification-panel')).toBeInTheDocument();
      expect(screen.getByTestId('dataset-freshness-panel')).toBeInTheDocument();
      expect(screen.getByTestId('dataset-license-panel')).toBeInTheDocument();
    });

    expect(screen.getByText(/1 record stale/i)).toBeInTheDocument();
    expect(screen.getByText(/License unknown on 1 record/i)).toBeInTheDocument();

    // Re-retrieve button calls API
    fireEvent.click(screen.getByRole('button', { name: /Re-retrieve stale records/i }));
    await waitFor(() => {
      expect(mockApiRequest).toHaveBeenCalledWith(
        '/api/model-intelligence/datasets/ds_verified_1/re-retrieve',
        { method: 'POST' }
      );
    });

    // Bulk SPDX license dropdown & Apply button
    const bulkSelect = screen.getByLabelText('Bulk SPDX license');
    fireEvent.change(bulkSelect, { target: { value: 'Apache-2.0' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply to all/i }));

    await waitFor(() => {
      expect(mockApiRequest).toHaveBeenCalledWith(
        '/api/model-intelligence/datasets/ds_verified_1/records/set-license',
        {
          method: 'POST',
          body: JSON.stringify({ sourceLicense: 'Apache-2.0' }),
        }
      );
    });
  });
});
