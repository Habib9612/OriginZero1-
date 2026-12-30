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

vi.mock('@/src/components/studio/StudioShell', () => ({
  StudioShell: () => <div data-testid="studio-shell">Mock Studio Shell</div>,
}));

vi.mock('@/src/components/auth/CustomerAuthView', () => ({
  CustomerAuthView: ({
    initialMode,
    defaultProduct,
  }: {
    initialMode: string;
    defaultProduct?: string;
  }) => (
    <div data-testid="auth-view">
      Auth mode: {initialMode}
      {defaultProduct ? ` product: ${defaultProduct}` : ''}
    </div>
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
    login: vi.fn(async () => ({ organizations: [] })),
    register: vi.fn(async () => ({ verificationEmailSent: false, productIntent: null })),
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
        name: /One platform\.\s*Live web data for your AI agents\.\s*Governed training data for your AI models\./i,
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

  it('redirects unauthenticated /studio requests to models-themed login view', () => {
    mockUseCustomerAuth.mockReturnValue(makeAuth({ routePath: '/studio', authenticated: false }));
    render(
      <ThemeProvider>
        <OriginZeroRouter />
      </ThemeProvider>
    );
    expect(screen.getByTestId('auth-view')).toHaveTextContent('Auth mode: login product: models');
  });

  it('renders ConsoleShell for authenticated /console/overview routes', () => {
    mockUseCustomerAuth.mockReturnValue(
      makeAuth({ routePath: '/console/overview', authenticated: true })
    );
    render(
      <ThemeProvider>
        <OriginZeroRouter />
      </ThemeProvider>
    );
    expect(screen.getByTestId('console-shell')).toBeInTheDocument();
  });

  it('renders StudioShell for authenticated /studio/training routes', () => {
    mockUseCustomerAuth.mockReturnValue(
      makeAuth({ routePath: '/studio/training', authenticated: true })
    );
    render(
      <ThemeProvider>
        <OriginZeroRouter />
      </ThemeProvider>
    );
    expect(screen.getByTestId('studio-shell')).toBeInTheDocument();
  });

  it('renders register auth view on /signup?product=models', () => {
    window.history.pushState({}, '', '/signup?product=models');
    mockUseCustomerAuth.mockReturnValue(makeAuth({ routePath: '/signup', authenticated: false }));
    render(
      <ThemeProvider>
        <OriginZeroRouter />
      </ThemeProvider>
    );
    expect(screen.getByTestId('auth-view')).toHaveTextContent('Auth mode: register');
    window.history.pushState({}, '', '/');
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
