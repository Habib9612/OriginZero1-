import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiRequest = vi.fn();

vi.mock('@/src/lib/apiClient', () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
}));

import {
  ModelConnectionWizard,
  type WizardProviderDescriptor,
} from '@/src/components/dashboard/sections/ModelConnectionWizard';

const PROVIDERS: WizardProviderDescriptor[] = [
  {
    id: 'openai',
    displayName: 'OpenAI',
    implemented: true,
    enabled: true,
    requiresApiKey: true,
    requiresEndpointUrl: false,
    defaultEndpointUrl: 'https://api.openai.com/v1',
    authHeaderType: 'bearer',
    supportsStreaming: true,
    supportsToolCalling: true,
    suggestedModels: ['gpt-4o-mini'],
    notes: 'OpenAI cloud API',
  },
  {
    id: 'openai_compatible',
    displayName: 'OpenAI-Compatible',
    implemented: true,
    enabled: true,
    requiresApiKey: false,
    requiresEndpointUrl: true,
    defaultEndpointUrl: null,
    authHeaderType: 'optional_bearer',
    supportsStreaming: true,
    supportsToolCalling: 'unknown',
    suggestedModels: [],
    notes: 'Any OpenAI-compatible server',
  },
  {
    id: 'ollama',
    displayName: 'Ollama (Self-Hosted)',
    implemented: true,
    enabled: true,
    requiresApiKey: false,
    requiresEndpointUrl: true,
    defaultEndpointUrl: 'http://127.0.0.1:11434',
    authHeaderType: 'none',
    supportsStreaming: true,
    supportsToolCalling: 'unknown',
    suggestedModels: [],
    notes: 'Local Ollama server',
  },
  {
    id: 'custom_http',
    displayName: 'Custom HTTP Endpoint',
    implemented: true,
    enabled: true,
    requiresApiKey: false,
    requiresEndpointUrl: true,
    defaultEndpointUrl: null,
    authHeaderType: 'optional_bearer',
    supportsStreaming: false,
    supportsToolCalling: 'unknown',
    suggestedModels: [],
    notes: 'Universal HTTP model adapter',
  },
];

describe('ModelConnectionWizard (Phase 9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows honest message when local auto-discovery is disabled', async () => {
    mockApiRequest.mockResolvedValueOnce({ servers: [], discoveryEnabled: false });

    render(
      <ModelConnectionWizard
        providers={PROVIDERS}
        localEndpointsAllowed={false}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    expect(screen.getByText(/How is your model hosted\?/i)).toBeInTheDocument();
    expect(screen.getByText('Universal')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Auto-detect on this network/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Auto-discovery requires OriginZero to run on the same network/i)
      ).toBeInTheDocument();
    });
  });

  it('walks discovered Ollama server through model dropdown and passing Step 3 test', async () => {
    const onSaved = vi.fn();
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url === '/api/model-intelligence/models/discover') {
        return {
          discoveryEnabled: true,
          servers: [
            {
              providerId: 'ollama',
              displayName: 'Ollama',
              endpointUrl: 'http://127.0.0.1:11434',
              reachable: true,
              models: [{ id: 'llama3.2:latest' }, { id: 'qwen2.5:7b' }],
              suggestedAuth: 'none',
              notes: '2 models installed',
            },
          ],
        };
      }
      if (url === '/api/model-intelligence/models') {
        return { model: { modelId: 'mdl_ollama_1' } };
      }
      if (url === '/api/model-intelligence/models/mdl_ollama_1/test') {
        return { ok: true, latencyMs: 42, preview: 'pong' };
      }
      return {};
    });

    render(
      <ModelConnectionWizard
        providers={PROVIDERS}
        localEndpointsAllowed={true}
        onCancel={vi.fn()}
        onSaved={onSaved}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Auto-detect on this network/i }));
    await waitFor(() => {
      expect(screen.getByText(/llama3\.2:latest, qwen2\.5:7b/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Ollama.*Detected/i }));

    // Step 2: model dropdown populated (no typing needed)
    const select = await screen.findByLabelText('Discovered model');
    expect(select).toHaveValue('llama3.2:latest');
    fireEvent.change(select, { target: { value: 'qwen2.5:7b' } });

    fireEvent.click(screen.getByRole('button', { name: /Test & connect/i }));

    // Step 3: green check + latency + Finish enabled
    await waitFor(() => {
      expect(screen.getByText(/Connection passed in 42 ms/i)).toBeInTheDocument();
    });
    const finishBtn = screen.getByRole('button', { name: 'Finish' });
    expect(finishBtn).not.toBeDisabled();
    fireEvent.click(finishBtn);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('supports custom_http template defaults and Save anyway when test fails', async () => {
    const onSaved = vi.fn();
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url === '/api/model-intelligence/models') {
        return { model: { modelId: 'mdl_custom_1' } };
      }
      if (url === '/api/model-intelligence/models/mdl_custom_1/test') {
        return { ok: false, latencyMs: 18, error: 'Response path "response" not found' };
      }
      return {};
    });

    render(
      <ModelConnectionWizard
        providers={PROVIDERS}
        localEndpointsAllowed={true}
        onCancel={vi.fn()}
        onSaved={onSaved}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Custom HTTP endpoint/i }));

    // Pre-filled defaults
    expect(screen.getByDisplayValue('{"prompt": "{{prompt}}"}')).toBeInTheDocument();
    expect(screen.getByDisplayValue('response')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/model-name|my-model/i), {
      target: { value: 'flask-llm' },
    });
    fireEvent.change(screen.getByPlaceholderText(/your-model\.example\.com/i), {
      target: { value: 'http://127.0.0.1:5000/predict' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Test & connect/i }));

    await waitFor(() => {
      expect(screen.getByText(/Connection test failed/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Finish' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('reveals all catalog provider cards under Configure manually and supports custom auth header mode', async () => {
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url === '/api/model-intelligence/models') {
        return { model: { modelId: 'mdl_custom_hdr' } };
      }
      if (url === '/api/model-intelligence/models/mdl_custom_hdr/test') {
        return { ok: true, latencyMs: 14, preview: 'ok' };
      }
      return {};
    });

    render(
      <ModelConnectionWizard
        providers={PROVIDERS}
        localEndpointsAllowed={true}
        onCancel={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Configure manually/i }));
    const picker = screen.getByTestId('manual-provider-picker');
    expect(picker).toHaveTextContent('OpenAI-Compatible');
    expect(picker).toHaveTextContent('Custom HTTP Endpoint');

    const customCards = screen.getAllByRole('button', { name: /Custom HTTP Endpoint/i });
    fireEvent.click(customCards[customCards.length - 1]!);
    const authSelect = await screen.findByLabelText(/Authentication header/i);
    fireEvent.change(authSelect, { target: { value: 'custom_header' } });
    expect(screen.getByPlaceholderText('X-API-Key')).toBeInTheDocument();
  });
});
