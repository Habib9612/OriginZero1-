import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockUseCustomerAuth = vi.fn();

vi.mock('@/src/contexts/CustomerAuthContext', () => ({
  CustomerAuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useCustomerAuth: () => mockUseCustomerAuth(),
}));

vi.mock('@/src/components/dashboard/ConsoleShell', () => ({
  ConsoleShell: () => <div data-testid="console-shell">Mock Console Shell</div>,
}));

vi.mock('@/src/components/auth/CustomerAuthView', () => ({
  CustomerAuthView: ({ initialMode }: { initialMode: string }) => (
    <div data-testid="auth-view">Auth mode: {initialMode}</div>
  ),
}));

import { OriginZeroRouter } from '@/src/App';
import { ThemeProvider } from '@/src/components/providers/theme-provider';

function makeAuth(overrides: Record<string, unknown> = {}) {
  return {
    ready: true,
    authenticated: false,
    user: null,
    organizations: [],
    activeOrg: null,
    onboarding: null,
    csrfToken: null,
    routePath: '/',
    navigate: vi.fn(),
    refreshAuth: vi.fn(async () => {}),
    login: vi.fn(async () => {}),
    register: vi.fn(async () => ({ verificationEmailSent: false })),
    logout: vi.fn(async () => {}),
    getDashboardHeaders: vi.fn(() => ({})),
    ...overrides,
  };
}

describe('OriginZeroRouter smoke tests', () => {
  it('renders the landing page on /', () => {
    mockUseCustomerAuth.mockReturnValue(makeAuth({ routePath: '/' }));
    render(
      <ThemeProvider>
        <OriginZeroRouter />
      </ThemeProvider>
    );
    expect(
      screen.getByRole('heading', {
        name: /Web Retrieval and Governed Data Infrastructure for AI/i,
      })
    ).toBeInTheDocument();
  });

  it('redirects unauthenticated /console requests to login view', () => {
    mockUseCustomerAuth.mockReturnValue(makeAuth({ routePath: '/console', authenticated: false }));
    render(
      <ThemeProvider>
        <OriginZeroRouter />
      </ThemeProvider>
    );
    expect(screen.getByTestId('auth-view')).toHaveTextContent('Auth mode: login');
  });

  it('renders ConsoleShell for authenticated /console/gie-ontology routes', () => {
    mockUseCustomerAuth.mockReturnValue(
      makeAuth({ routePath: '/console/gie-ontology', authenticated: true })
    );
    render(
      <ThemeProvider>
        <OriginZeroRouter />
      </ThemeProvider>
    );
    expect(screen.getByTestId('console-shell')).toBeInTheDocument();
  });

  it('renders loading state while auth session initializes on /console', () => {
    mockUseCustomerAuth.mockReturnValue(makeAuth({ routePath: '/console', ready: false }));
    render(
      <ThemeProvider>
        <OriginZeroRouter />
      </ThemeProvider>
    );
    expect(screen.getByText(/Loading OriginZero workspace/i)).toBeInTheDocument();
  });
});
