import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiRequest = vi.fn();
const mockNavigate = vi.fn();
let mockRoutePath = '/console/overview';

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
    routePath: mockRoutePath,
    navigate: mockNavigate,
    logout: vi.fn(async () => {}),
    refreshAuth: vi.fn(async () => {}),
  }),
}));

import { ConsoleShell } from '@/src/components/dashboard/ConsoleShell';

describe('ConsoleShell Agent Console split test', () => {
  beforeEach(() => {
    mockApiRequest.mockReset();
    mockNavigate.mockReset();
    mockRoutePath = '/console/overview';
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url.includes('/api/projects')) return { projects: [] };
      if (url.includes('/api/commercial/subscription')) {
        return {
          subscription: { planCode: 'FREE' },
          plan: { planCode: 'FREE', displayName: 'Free' },
          effectiveLimits: { maxProjects: 3, maxApiKeys: 10 },
          usage: {},
        };
      }
      return {};
    });
    window.history.pushState({}, '', '/console/overview');
  });

  it('renders only Agent Console navigation groups and excludes Model Studio groups', async () => {
    render(<ConsoleShell />);

    expect(screen.getByText('Overview & Projects')).toBeInTheDocument();
    expect(screen.getByText('Web Intelligence')).toBeInTheDocument();
    expect(screen.getByText('Developers & Protocol')).toBeInTheDocument();
    expect(screen.getByText('Operations & Billing')).toBeInTheDocument();

    expect(screen.queryByText('AI Model Intelligence')).not.toBeInTheDocument();
    expect(screen.queryByText('Temporal Intelligence')).not.toBeInTheDocument();
    expect(screen.queryByText('Global Intelligence')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Training Studio/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ontology/i })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(mockApiRequest).toHaveBeenCalled();
    });
  });

  it('switches to /studio when clicking Models in the product switcher', async () => {
    render(<ConsoleShell />);
    fireEvent.click(screen.getByRole('button', { name: /^Models$/i }));
    expect(mockNavigate).toHaveBeenCalledWith('/studio');
  });

  it('redirects stale /console/training deep links to /studio/training', async () => {
    mockRoutePath = '/console/training';
    window.history.pushState({}, '', '/console/training');

    render(<ConsoleShell />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/studio/training');
    });
  });

  it('falls back to overview for unknown /console section ids instead of blank render', async () => {
    mockRoutePath = '/console/nonexistent-section';
    window.history.pushState({}, '', '/console/nonexistent-section');

    render(<ConsoleShell />);

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Overview$/i })).toHaveAttribute(
      'aria-current',
      'page'
    );
    await waitFor(() => {
      expect(mockApiRequest).toHaveBeenCalled();
    });
  });
});
