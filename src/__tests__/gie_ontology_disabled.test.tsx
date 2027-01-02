import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockApiRequest, MockApiError } = vi.hoisted(() => {
  class HoistedApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status: number, code?: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
  return {
    mockApiRequest: vi.fn(),
    MockApiError: HoistedApiError,
  };
});

vi.mock('@/src/lib/apiClient', () => ({
  ApiError: MockApiError,
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
}));

import { GieOntologySection } from '@/src/components/dashboard/sections/GieOntologySection';

describe('GieOntologySection disabled empty state', () => {
  beforeEach(() => {
    mockApiRequest.mockReset();
  });

  it('renders disabled empty state explaining ORIGINZERO_GIE_ENABLED=true when status.enabled is false', async () => {
    mockApiRequest.mockResolvedValue({ enabled: false });

    render(<GieOntologySection />);

    await waitFor(() => {
      expect(screen.getByText(/Opt-in Beta · Disabled/i)).toBeInTheDocument();
    });
    expect(screen.getAllByText('ORIGINZERO_GIE_ENABLED=true').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Re-check status/i })).toBeInTheDocument();
  });

  it('renders disabled empty state when status endpoint returns 503 GIE_DISABLED', async () => {
    mockApiRequest.mockRejectedValue(
      new MockApiError('Global Intelligence Engine is disabled.', 503, 'GIE_DISABLED')
    );

    render(<GieOntologySection />);

    await waitFor(() => {
      expect(screen.getByText(/Opt-in Beta · Disabled/i)).toBeInTheDocument();
    });
    expect(screen.getAllByText('ORIGINZERO_GIE_ENABLED=true').length).toBeGreaterThan(0);
  });
});
