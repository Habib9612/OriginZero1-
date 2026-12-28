import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiRequest = vi.fn();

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

vi.mock('@/src/contexts/CustomerAuthContext', () => ({
  useCustomerAuth: () => ({
    user: {
      id: 'usr_test',
      email: 'dev@originzero.test',
      name: 'Test Operator',
      role: 'owner',
      emailVerified: true,
      defaultOrgId: 'org_test',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    activeOrg: {
      orgId: 'org_test',
      name: 'Test Org',
      slug: 'test-org',
      role: 'owner',
    },
    onboarding: {
      hasProject: true,
      hasApiKey: true,
      hasSuccessfulRequest: true,
      completed: true,
    },
    routePath: '/console/gie-ontology',
    navigate: vi.fn(),
    logout: vi.fn(async () => {}),
    refreshAuth: vi.fn(async () => {}),
  }),
}));

import { ConsoleShell } from '@/src/components/dashboard/ConsoleShell';

describe('ConsoleShell navigation smoke test', () => {
  beforeEach(() => {
    mockApiRequest.mockReset();
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url.includes('/api/projects')) return { projects: [] };
      if (url.includes('/api/v1/gie/status')) return { enabled: false };
      return {};
    });
    window.history.pushState({}, '', '/console/gie-ontology');
  });

  it('renders Global Intelligence navigation group with all four sections', async () => {
    render(<ConsoleShell />);

    expect(screen.getByText('Global Intelligence')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ontology/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Entity Resolution/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Knowledge Graph/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Verification/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(mockApiRequest).toHaveBeenCalled();
    });
  });
});
