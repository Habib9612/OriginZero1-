import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRegister = vi.fn();
const mockLogin = vi.fn();
const mockNavigate = vi.fn();

vi.mock('@/src/lib/apiClient', () => ({
  apiRequest: vi.fn(async () => ({})),
}));

vi.mock('@/src/contexts/CustomerAuthContext', () => ({
  useCustomerAuth: () => ({
    authenticated: false,
    user: null,
    login: mockLogin,
    register: mockRegister,
    navigate: mockNavigate,
    refreshAuth: vi.fn(async () => {}),
  }),
}));

import { CustomerAuthView } from '@/src/components/auth/CustomerAuthView';

describe('CustomerAuthView product-aware flows', () => {
  beforeEach(() => {
    mockRegister.mockReset();
    mockLogin.mockReset();
    mockNavigate.mockReset();
  });

  it('themes signup for ?product=models, submits productIntent: models, and routes to /studio', async () => {
    window.history.pushState({}, '', '/signup?product=models');
    mockRegister.mockResolvedValue({ verificationEmailSent: false, productIntent: 'models' });

    render(<CustomerAuthView initialMode="register" />);

    expect(
      screen.getByRole('heading', { name: /Start building with OriginZero Model Studio/i })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Ada Model' } });
    fireEvent.change(screen.getByLabelText(/Work Email/i), { target: { value: 'ada@studio.test' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'StrongPass!2026' } });
    fireEvent.click(screen.getByLabelText(/Terms of Service/i));
    fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));

    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Ada Model',
          email: 'ada@studio.test',
          productIntent: 'models',
          acceptedTerms: true,
        })
      );
      expect(mockNavigate).toHaveBeenCalledWith('/studio');
    });
  });

  it('themes signup for ?product=agents, submits productIntent: agents, and routes to /console', async () => {
    window.history.pushState({}, '', '/signup?product=agents');
    mockRegister.mockResolvedValue({ verificationEmailSent: false, productIntent: 'agents' });

    render(<CustomerAuthView initialMode="register" />);

    expect(
      screen.getByRole('heading', { name: /Start retrieving with OriginZero Agents/i })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Grace Agent' } });
    fireEvent.change(screen.getByLabelText(/Work Email/i), { target: { value: 'grace@agent.test' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'StrongPass!2026' } });
    fireEvent.click(screen.getByLabelText(/Terms of Service/i));
    fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));

    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith(
        expect.objectContaining({
          productIntent: 'agents',
          acceptedTerms: true,
        })
      );
      expect(mockNavigate).toHaveBeenCalledWith('/console');
    });
  });

  it('blocks signup and shows an error when Terms & Privacy consent is unchecked', async () => {
    window.history.pushState({}, '', '/signup?product=agents');
    render(<CustomerAuthView initialMode="register" />);

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'No Consent' } });
    fireEvent.change(screen.getByLabelText(/Work Email/i), { target: { value: 'noconsent@agent.test' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'StrongPass!2026' } });
    const termsCheckbox = screen.getByLabelText(/Terms of Service/i);
    expect(termsCheckbox).toBeRequired();
    fireEvent.submit(screen.getByRole('button', { name: /Create Account/i }).closest('form')!);

    await waitFor(() => {
      expect(
        screen.getByText(/You must accept the Terms of Service and Privacy Policy/i)
      ).toBeInTheDocument();
    });
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('routes login to /studio when returned org has productIntent: models', async () => {
    window.history.pushState({}, '', '/login');
    mockLogin.mockResolvedValue({
      user: { defaultOrgId: 'org_1' },
      organizations: [{ orgId: 'org_1', name: 'Studio Org', slug: 'studio', productIntent: 'models' }],
    });

    render(<CustomerAuthView initialMode="login" />);

    fireEvent.change(screen.getByLabelText(/Work Email/i), { target: { value: 'ada@studio.test' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'StrongPass!2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/studio');
    });
  });

  it('prefers explicit ?product=models on login over first-org agents intent', async () => {
    window.history.pushState({}, '', '/login?product=models');
    mockLogin.mockResolvedValue({
      user: { defaultOrgId: 'org_agents' },
      organizations: [
        { orgId: 'org_agents', name: 'Agents Org', slug: 'agents', productIntent: 'agents' },
      ],
    });

    render(<CustomerAuthView initialMode="login" />);

    fireEvent.change(screen.getByLabelText(/Work Email/i), { target: { value: 'ada@multi.test' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'StrongPass!2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/studio');
    });
  });

  it('uses user.defaultOrgId org intent instead of organizations[0] on login', async () => {
    window.history.pushState({}, '', '/login');
    mockLogin.mockResolvedValue({
      user: { defaultOrgId: 'org_models' },
      organizations: [
        { orgId: 'org_agents', name: 'Agents Org', slug: 'agents', productIntent: 'agents' },
        { orgId: 'org_models', name: 'Models Org', slug: 'models', productIntent: 'models' },
      ],
    });

    render(<CustomerAuthView initialMode="login" />);

    fireEvent.change(screen.getByLabelText(/Work Email/i), { target: { value: 'ada@multi.test' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'StrongPass!2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/studio');
    });
  });

  it('falls back to organizations[0].productIntent when user.defaultOrgId is absent, and /console when empty', async () => {
    window.history.pushState({}, '', '/login');
    mockLogin.mockResolvedValueOnce({
      user: { defaultOrgId: null },
      organizations: [
        { orgId: 'org_first', name: 'First Models', slug: 'first', productIntent: 'models' },
      ],
    });

    const { unmount } = render(<CustomerAuthView initialMode="login" />);

    fireEvent.change(screen.getByLabelText(/Work Email/i), { target: { value: 'fallback@studio.test' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'StrongPass!2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/studio');
    });

    unmount();
    mockNavigate.mockReset();
    mockLogin.mockResolvedValueOnce({
      user: { defaultOrgId: null },
      organizations: [],
    });

    render(<CustomerAuthView initialMode="login" />);
    fireEvent.change(screen.getByLabelText(/Work Email/i), { target: { value: 'empty@console.test' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'StrongPass!2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/console');
    });
  });
});
