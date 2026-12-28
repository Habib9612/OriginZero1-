import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiRequest = vi.fn();
const mockFetchStudioCapabilities = vi.fn();

vi.mock('@/src/lib/apiClient', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status: number, code?: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  },
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
}));

vi.mock('@/src/lib/studioCapabilities', async () => {
  const actual = await vi.importActual<typeof import('@/src/lib/studioCapabilities')>(
    '@/src/lib/studioCapabilities'
  );
  return {
    ...actual,
    fetchStudioCapabilities: () => mockFetchStudioCapabilities(),
  };
});

import { TrainingStudioSection } from '@/src/components/dashboard/sections/TrainingStudioSection';
import { ModelEvaluationSection } from '@/src/components/dashboard/sections/ModelEvaluationSection';
import { ModelsSection } from '@/src/components/dashboard/sections/ModelsSection';
import { ModelOpsSection } from '@/src/components/dashboard/sections/ModelOpsSection';

const ALL_OFF_CAPS = {
  litellm: false,
  llamafactory: false,
  comparisonEval: false,
  syntheticData: false,
  finetuning: false,
  regressionThresholdPct: 5,
};

const ALL_ON_CAPS = {
  litellm: true,
  llamafactory: true,
  comparisonEval: true,
  syntheticData: true,
  finetuning: true,
  regressionThresholdPct: 5,
};

describe('Model Studio OSS Integrations UI', () => {
  beforeEach(() => {
    mockApiRequest.mockReset();
    mockFetchStudioCapabilities.mockReset();
    mockFetchStudioCapabilities.mockResolvedValue(ALL_OFF_CAPS);
  });

  it('TrainingStudioSection renders all 6 export formats, split controls, approved badge, and locks synthetic when disabled', async () => {
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url.includes('/api/model-intelligence/datasets') && !url.includes('/records') && !url.includes('/versions')) {
        return {
          datasets: [
            {
              datasetId: 'ds_1',
              name: 'Security QA',
              datasetType: 'qa',
              status: 'ready',
              approvedCount: 42,
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        };
      }
      if (url.includes('/versions')) {
        return { versions: [{ versionId: 'ver_1', versionNumber: 1, recordCount: 50 }] };
      }
      if (url.includes('/records')) {
        return {
          records: [
            {
              recordId: 'r_1',
              prompt: 'What is OriginZero?',
              completion: 'Grounded intelligence.',
              validationStatus: 'pending_review',
              generationSource: 'synthetic',
              qualityScores: { overallScore: 88, explanation: [] },
              sourceMetadata: { sourceFilename: 'synthetic:claim_backed_qa', isTrainingBlocked: false },
            },
          ],
        };
      }
      if (url.includes('/api/model-intelligence/finetuning/jobs')) {
        return {
          enabled: false,
          capabilities: { openai: false, openai_compatible: false, litellm: false, llamafactory: false },
          jobs: [],
        };
      }
      if (url.includes('/api/model-intelligence/spaces')) return { spaces: [] };
      if (url.includes('/api/model-intelligence/models')) return { models: [] };
      return {};
    });

    render(<TrainingStudioSection />);

    await waitFor(() => {
      expect(screen.getByText('Security QA')).toBeInTheDocument();
    });

    // Approved-count badge
    expect(screen.getByText(/Approved:\s*42/i)).toBeInTheDocument();

    // Open dataset detail pane
    fireEvent.click(screen.getByText('Security QA'));

    // Synthetic record badge (loads after dataset versions & records requests settle)
    await waitFor(() => {
      expect(screen.getAllByText(/synthetic/i).length).toBeGreaterThan(0);
    });

    // Explicit export buttons for all 6 formats
    for (const fmt of ['JSONL', 'Instruction', 'Chat', 'Q&A', 'Evaluation', 'Manifest']) {
      expect(screen.getByRole('button', { name: fmt })).toBeInTheDocument();
    }

    // Split controls exist
    expect(screen.getByRole('combobox', { name: /split/i })).toBeInTheDocument();
    expect(screen.getByRole('slider')).toBeInTheDocument();

    // Synthetic button is locked when SYNTHETIC_DATA_ENABLED is false
    const synthBtn = screen.getByRole('button', { name: /Generate synthetic records/i });
    expect(synthBtn).toBeDisabled();
  });

  it('ModelEvaluationSection removes hardcoded fake metrics and shows Compare delta + regression banner', async () => {
    mockFetchStudioCapabilities.mockResolvedValue(ALL_ON_CAPS);
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url.includes('/api/model-intelligence/evaluation/runs')) {
        return {
          comparisonEvalEnabled: true,
          runs: [
            {
              runId: 'run_cmp_1',
              name: 'Compare: Base vs Tuned',
              status: 'completed',
              runType: 'compare',
              regressionDetected: true,
              datasetSplit: 'val',
              modelName: 'tuned-v1',
              provider: 'llamafactory',
              avgLatencyMs: 210,
              totalCostUsd: 0.015,
              metricsSummary: {
                totalEvaluated: 10,
                passedCount: 6,
                failedCount: 4,
                passRatePct: 60,
                avgAnswerCorrectness: 62,
                avgFaithfulness: 67,
                avgContextRelevance: 88,
                avgCitationAccuracy: 90,
              },
              comparisonReport: {
                baseModelId: 'm_base',
                baseModelName: 'Base Qwen',
                tunedModelId: 'm_tuned',
                tunedModelName: 'Tuned Qwen',
                datasetId: 'ds_1',
                datasetVersionId: 'ver_1',
                datasetSplit: 'val',
                splitRatio: 0.9,
                evaluatedRecords: 10,
                regressionThresholdPct: 5,
                overallStatus: 'regressed',
                regressionDetected: true,
                regressedMetrics: ['Pass rate', 'Answer correctness'],
                baseAvgLatencyMs: 180,
                tunedAvgLatencyMs: 210,
                baseTotalCostUsd: 0.01,
                tunedTotalCostUsd: 0.015,
                metrics: [
                  {
                    key: 'passRatePct',
                    label: 'Pass rate',
                    baseValue: 80,
                    tunedValue: 60,
                    delta: -20,
                    regressed: true,
                  },
                ],
              },
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        };
      }
      if (url.includes('/api/model-intelligence/evaluation/recommendations')) {
        return { recommendations: [] };
      }
      if (url.includes('/api/model-intelligence/datasets')) return { datasets: [] };
      if (url.includes('/api/model-intelligence/models')) return { models: [] };
      return {};
    });

    render(<ModelEvaluationSection />);

    await waitFor(() => {
      expect(screen.getAllByText(/Compare: Base vs Tuned/i).length).toBeGreaterThan(0);
    });

    expect(screen.queryByText('98.4%')).not.toBeInTheDocument();
    expect(screen.queryByText('148 ms')).not.toBeInTheDocument();
    expect(screen.getByText(/regression detected/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Compare Models/i })).not.toBeDisabled();
  });

  it('ModelsSection displays provider badges and real LiteLLM spend summary', async () => {
    mockFetchStudioCapabilities.mockResolvedValue(ALL_ON_CAPS);
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url.includes('/api/model-intelligence/models/providers')) {
        return {
          providers: [
            { id: 'openai', displayName: 'OpenAI', implemented: true, enabled: true, suggestedModels: ['gpt-4o-mini'] },
            { id: 'litellm', displayName: 'LiteLLM Proxy', implemented: true, enabled: true, suggestedModels: [] },
            { id: 'llamafactory', displayName: 'LLaMA-Factory', implemented: true, enabled: false, suggestedModels: [] },
          ],
        };
      }
      if (url.includes('/api/model-intelligence/models/usage')) {
        return {
          totalRequests: 12,
          errorCount: 0,
          totalInputTokens: 1200,
          totalOutputTokens: 400,
          totalEstimatedCostUsd: 0.05,
          totalActualCostUsd: 0.0325,
          avgLatencyMs: 140,
          byProvider: [
            { provider: 'litellm', requests: 12, tokens: 1600, estimatedCostUsd: 0.05, actualCostUsd: 0.0325 },
          ],
          byModel: [
            {
              modelId: 'm_llm',
              provider: 'litellm',
              modelName: 'gpt-4o-mini',
              requests: 12,
              estimatedCostUsd: 0.05,
              actualCostUsd: 0.0325,
              avgActualCostPerRequestUsd: 0.002708,
              costSource: 'litellm',
            },
          ],
        };
      }
      if (url.includes('/api/model-intelligence/models')) {
        return {
          models: [
            {
              modelId: 'm_llm',
              provider: 'litellm',
              modelName: 'gpt-4o-mini',
              displayName: 'LiteLLM Router',
              status: 'active',
              configurationStatus: 'configured',
              hasApiKey: false,
              isDefault: true,
              isEnabled: true,
              credentialStatus: 'none',
              capabilities: { streaming: true, toolCalling: true },
              pricing: { source: 'unknown', inputPer1kUsd: null, outputPer1kUsd: null },
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        };
      }
      return {};
    });

    render(<ModelsSection />);

    await waitFor(() => {
      expect(screen.getByText('LiteLLM Router')).toBeInTheDocument();
    });

    expect(screen.getByText(/\$0\.0325/)).toBeInTheDocument();
    expect(screen.getAllByText(/litellm/i).length).toBeGreaterThan(0);
  });

  it('ModelOpsSection renders Training Observatory with failed job diagnosis hint', async () => {
    mockFetchStudioCapabilities.mockResolvedValue(ALL_ON_CAPS);
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url.includes('/api/model-intelligence/finetuning/jobs')) {
        return {
          enabled: true,
          jobs: [
            {
              jobId: 'ft_1',
              provider: 'llamafactory',
              baseModel: 'Qwen/Qwen2.5-7B-Instruct',
              status: 'failed',
              cost: 0.42,
              metrics: { trainedTokens: 1024, costSource: 'modeled' },
              errorHint: 'GPU out of memory — reduce batch size or enable QLoRA.',
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:05:00.000Z',
            },
          ],
        };
      }
      if (url.includes('/api/model-intelligence/observability/overview')) {
        return {
          overview: {
            generatedAt: '2026-01-01T00:05:00.000Z',
            systemHealth: {
              status: 'degraded',
              openAlertsCritical: 0,
              openAlertsWarning: 1,
              totalTraces24h: 5,
              traceErrorRatePct: 20,
              avgPipelineLatencyMs: 250,
            },
            connectors: { total: 0, connected: 0, failed: 0, staleCount: 0, recentJobs: [] },
            retrieval: {
              totalRuns: 0,
              cacheHitRatePct: 0,
              degradedLexicalRatePct: 0,
              avgLatencyMs: 0,
              totalChunks: 0,
              activeChunks: 0,
              missingEmbeddingsCount: 0,
              totalEvidenceRecords: 0,
            },
            dataFreshnessAndQuality: {
              latestDriftReport: null,
              temporalMonitorsCount: 0,
              temporalRecentChangesCount: 0,
              extractionFailedCount: 0,
              extractionTotalCount: 0,
              trainingBlockedDocsCount: 0,
              excludedDocsCount: 0,
            },
            models: [],
            costIntelligence: {
              totalConfiguredCostUsd: 0,
              totalEstimatedCostUsd: 0.42,
              totalInputTokens: 1000,
              totalOutputTokens: 200,
              embeddingCostUsd: 0,
              evaluationCostUsd: 0,
              byProvider: [],
            },
            recentEvaluations: [],
          },
        };
      }
      if (url.includes('/api/model-intelligence/observability/alerts')) return { alerts: [] };
      if (url.includes('/api/model-intelligence/observability/traces')) return { traces: [] };
      if (url.includes('/api/model-intelligence/observability/rules')) return { rules: [] };
      if (url.includes('/api/model-intelligence/observability/diagnostics')) return { findings: [] };
      return {};
    });

    render(<ModelOpsSection />);

    await waitFor(() => {
      expect(screen.getByText(/Training Observatory/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Qwen\/Qwen2\.5-7B-Instruct/i)).toBeInTheDocument();
    expect(screen.getByText(/GPU out of memory/i)).toBeInTheDocument();
    // Toggle does not crash
    fireEvent.click(screen.getByText(/Training Observatory/i));
  });
});
