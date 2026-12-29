import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiRequest = vi.fn();

vi.mock('@/src/lib/apiClient', () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
}));

import { DistillationSection } from '@/src/components/dashboard/sections/DistillationSection';
import { DEFAULT_STUDIO_CAPABILITIES } from '@/src/lib/studioCapabilities';

const DATASETS = [
  { datasetId: 'ds_1', name: 'Support KB', recordCount: 40, approvedCount: 35 },
];
const SPACES = [{ spaceId: 'spc_1', name: 'Docs Space' }];
const MODELS = [
  { modelId: 'mdl_ollama', displayName: 'Local Llama', provider: 'ollama' },
  { modelId: 'mdl_openai', displayName: 'GPT-4o Mini', provider: 'openai' },
];

describe('DistillationSection (Phase 10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows locked state with explanation when ORIGINZERO_DISTILLATION_ENABLED is off', () => {
    render(
      <DistillationSection
        capabilities={{ ...DEFAULT_STUDIO_CAPABILITIES, distillation: false }}
        datasets={DATASETS}
        spaces={SPACES}
        models={MODELS}
      />
    );

    expect(screen.getByText(/Distillation Bridge is disabled/i)).toBeInTheDocument();
    expect(screen.getByText(/ORIGINZERO_DISTILLATION_ENABLED=true/i)).toBeInTheDocument();
    expect(mockApiRequest).not.toHaveBeenCalled();
  });

  it('renders empty state when flag is on and there are no jobs', async () => {
    mockApiRequest.mockResolvedValueOnce({ jobs: [] });

    render(
      <DistillationSection
        capabilities={{ ...DEFAULT_STUDIO_CAPABILITIES, distillation: true }}
        datasets={DATASETS}
        spaces={SPACES}
        models={MODELS}
      />
    );

    await waitFor(() => {
      expect(
        screen.getByText(/No distillation jobs yet — turn verified data into a model you own\./i)
      ).toBeInTheDocument();
    });
  });

  it('navigates all 4 steps of the New Distillation Job wizard', async () => {
    mockApiRequest.mockResolvedValueOnce({ jobs: [] });

    render(
      <DistillationSection
        capabilities={{
          ...DEFAULT_STUDIO_CAPABILITIES,
          distillation: true,
          llamafactory: false,
          datasetLineage: true,
        }}
        datasets={DATASETS}
        spaces={SPACES}
        models={MODELS}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /New Distillation Job/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole('button', { name: /New Distillation Job/i })[0]);

    // Step 1: Source
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument();
    expect(screen.getByText('Lineage tracked')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    // Step 2: Teacher
    expect(screen.getByText('Step 2 of 4')).toBeInTheDocument();
    expect(screen.getByText(/Zero licensing risk/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    // Step 3: Task
    expect(screen.getByText('Step 3 of 4')).toBeInTheDocument();
    expect(screen.getByText(/Target record count/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    // Step 4: Options (autoTrain disabled when llamafactory off)
    expect(screen.getByText('Step 4 of 4')).toBeInTheDocument();
    const autoTrainCheckbox = screen.getByLabelText(/Auto-train student via LLaMA-Factory/i);
    expect(autoTrainCheckbox).toBeDisabled();
  });

  it('renders comparison table and retention summary for a completed eval job', async () => {
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url === '/api/model-intelligence/distillation/jobs') {
        return {
          jobs: [
            {
              jobId: 'dst_123',
              teacherModelId: 'mdl_ollama',
              teacherType: 'local',
              studentName: 'support-student-v1',
              sourceSpaceId: null,
              sourceDatasetId: 'ds_1',
              taskType: 'instruction',
              targetRecordCount: 100,
              qualityThreshold: 60,
              templateVersion: '1.0.0',
              autoTrain: true,
              autoEval: true,
              status: 'completed',
              generatedCount: 100,
              acceptedCount: 92,
              rejectedCount: 5,
              duplicateCount: 3,
              teacherCostCents: 12.5,
              datasetId: 'ds_distilled_1',
              datasetVersionId: 'ver_1',
              finetuneJobId: 'ftj_1',
              studentModelId: 'mdl_student_1',
              evalRunId: 'eval_student',
              teacherEvalRunId: 'eval_teacher',
              error: null,
              createdAt: '2026-12-29T10:00:00.000Z',
              completedAt: '2026-12-29T10:15:00.000Z',
              staleSourceCount: 2,
              staleMessage: '2 source records changed since this dataset was generated',
            },
          ],
        };
      }
      if (url === '/api/model-intelligence/distillation/jobs/dst_123/comparison') {
        return {
          comparison: {
            available: true,
            jobId: 'dst_123',
            studentModelId: 'mdl_student_1',
            teacherModelId: 'mdl_ollama',
            evalRunId: 'eval_student',
            teacherEvalRunId: 'eval_teacher',
            overallRetentionPct: 91.5,
            summaryLine: 'Student retains 91.5% of teacher quality',
            metrics: [
              {
                key: 'passRatePct',
                label: 'Pass Rate (%)',
                teacherScore: 90,
                studentScore: 82,
                delta: -8,
                retentionPct: 91.1,
              },
            ],
            studentLatencyMs: 85,
            teacherLatencyMs: 420,
            studentCostUsd: 0.001,
            teacherCostUsd: 0.05,
          },
        };
      }
      return {};
    });

    render(
      <DistillationSection
        capabilities={{ ...DEFAULT_STUDIO_CAPABILITIES, distillation: true, llamafactory: true }}
        datasets={DATASETS}
        spaces={SPACES}
        models={MODELS}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Student retains 91.5% of teacher quality')).toBeInTheDocument();
    });
    expect(screen.getByText('Pass Rate (%)')).toBeInTheDocument();
    expect(screen.getByText('91.1%')).toBeInTheDocument();
    expect(
      screen.getAllByText(/2 source records changed since this dataset was generated/i).length
    ).toBeGreaterThanOrEqual(1);
  });
});
