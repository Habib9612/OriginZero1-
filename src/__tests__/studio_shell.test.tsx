import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiRequest = vi.fn();
const mockNavigate = vi.fn();
let mockRoutePath = '/studio/model-intelligence';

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
      id: 'usr_studio',
      email: 'studio@originzero.test',
      name: 'Studio Operator',
      role: 'owner',
      emailVerified: true,
      defaultOrgId: 'org_studio',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    activeOrg: {
      orgId: 'org_studio',
      name: 'Studio Org',
      slug: 'studio-org',
      role: 'owner',
      productIntent: 'models',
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

import { STUDIO_NAV_GROUPS, StudioShell } from '@/src/components/studio/StudioShell';

describe('StudioShell Model Studio test', () => {
  beforeEach(() => {
    mockApiRequest.mockReset();
    mockNavigate.mockReset();
    mockRoutePath = '/studio/model-intelligence';
    mockApiRequest.mockImplementation(async (url: string) => {
      if (url.includes('/api/projects')) return { projects: [] };
      if (url.includes('/api/commercial/subscription')) {
        return {
          subscription: { planCode: 'FREE' },
          plan: { planCode: 'FREE', displayName: 'Free' },
          effectiveLimits: {
            maxConnectors: 2,
            maxSpaces: 3,
            maxEvalRuns: 20,
            maxMonitoringRules: 5,
          },
          usage: {
            resourceCounts: {
              connectors: 2,
              spaces: 1,
              evalRuns: 0,
              monitoringRules: 0,
            },
          },
        };
      }
      if (url.includes('/api/v1/gie/status')) return { enabled: false };
      return {};
    });
    window.history.pushState({}, '', '/studio/model-intelligence');
  });

  it('renders all four Model Studio nav groups and every lifecycle item', async () => {
    render(<StudioShell />);

    expect(screen.getByText('Your data & models')).toBeInTheDocument();
    expect(screen.getByText('Models & training')).toBeInTheDocument();
    expect(screen.getByText('History & verification')).toBeInTheDocument();
    expect(screen.getByText('Operations & Billing')).toBeInTheDocument();

    for (const group of STUDIO_NAV_GROUPS) {
      for (const item of group.items) {
        expect(screen.getByRole('button', { name: new RegExp(item.label, 'i') })).toBeInTheDocument();
      }
    }

    // Soft gating badges render on FREE plan & at-limit connectors
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /^(Pro|Upgrade)$/i }).length).toBeGreaterThan(0);
    });
  });

  it('switches to /console when clicking Agents in the product switcher', () => {
    render(<StudioShell />);
    fireEvent.click(screen.getByRole('button', { name: /^Agents$/i }));
    expect(mockNavigate).toHaveBeenCalledWith('/console');
  });

  it('redirects /studio/playground deep links to /console/playground', async () => {
    mockRoutePath = '/studio/playground';
    window.history.pushState({}, '', '/studio/playground');

    render(<StudioShell />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/console/playground');
    });
  });

  it('falls back to model-intelligence for unknown /studio section ids', async () => {
    mockRoutePath = '/studio/unknown-page';
    window.history.pushState({}, '', '/studio/unknown-page');

    render(<StudioShell />);

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: /^Overview: your data Core$/i })
    ).toHaveAttribute('aria-current', 'page');
  });
});
