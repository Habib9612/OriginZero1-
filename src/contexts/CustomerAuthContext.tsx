import React, {createContext, useCallback, useContext, useEffect, useState} from 'react';
import {
  apiRequest,
  getApiCsrfToken,
  getApiSessionToken,
  setApiCsrfToken,
  setApiSessionToken,
} from '@/src/lib/apiClient';

export interface CustomerUser {
  id: string;
  email: string;
  name: string;
  role: string;
  emailVerified: boolean;
  defaultOrgId: string | null;
  termsAcceptedAt?: string | null;
  createdAt: string;
}

export type ProductIntent = 'agents' | 'models';

export interface CustomerOrg {
  orgId: string;
  name: string;
  slug: string;
  role?: string;
  productIntent?: ProductIntent | null;
  createdAt?: string;
}

export interface OnboardingProgress {
  hasProject: boolean;
  hasApiKey: boolean;
  hasSuccessfulRequest: boolean;
  completed: boolean;
}

interface CustomerAuthContextValue {
  ready: boolean;
  authenticated: boolean;
  user: CustomerUser | null;
  organizations: CustomerOrg[];
  activeOrg: CustomerOrg | null;
  onboarding: OnboardingProgress | null;
  csrfToken: string | null;
  routePath: string;
  navigate: (to: string) => void;
  refreshAuth: () => Promise<void>;
  login: (
    email: string,
    password: string
  ) => Promise<{ user: CustomerUser | null; organizations: CustomerOrg[] }>;
  register: (input: {
    name: string;
    email: string;
    password: string;
    organizationName?: string;
    productIntent?: ProductIntent;
    acceptedTerms?: boolean;
    referralCode?: string;
    inviteToken?: string;
  }) => Promise<{ verificationEmailSent: boolean; productIntent: ProductIntent | null }>;
  logout: () => Promise<void>;
  deleteAccount: (input: { confirmDelete: 'DELETE'; password: string }) => Promise<void>;
  getDashboardHeaders: () => Record<string, string>;
}

const CustomerAuthContext = createContext<CustomerAuthContextValue | null>(null);

export function CustomerAuthProvider({children}: {children: React.ReactNode}) {
  const [ready, setReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [user, setUser] = useState<CustomerUser | null>(null);
  const [organizations, setOrganizations] = useState<CustomerOrg[]>([]);
  const [activeOrg, setActiveOrg] = useState<CustomerOrg | null>(null);
  const [onboarding, setOnboarding] = useState<OnboardingProgress | null>(null);
  const [csrfToken, setCsrfToken] = useState<string | null>(null);
  const [routePath, setRoutePath] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  const navigate = useCallback((to: string) => {
    if (typeof window === 'undefined') return;
    if (to.startsWith('#')) {
      if (window.location.pathname !== '/') {
        window.history.pushState({}, '', `/${to}`);
        setRoutePath('/');
        setTimeout(() => {
          document.getElementById(to.slice(1))?.scrollIntoView({behavior: 'smooth'});
        }, 60);
      } else {
        window.history.pushState({}, '', to);
        document.getElementById(to.slice(1))?.scrollIntoView({behavior: 'smooth'});
      }
      return;
    }
    const targetUrl = new URL(to, window.location.origin);
    const samePath = window.location.pathname === targetUrl.pathname;
    window.history.pushState({}, '', targetUrl.pathname + targetUrl.search + targetUrl.hash);
    setRoutePath(targetUrl.pathname);
    if (targetUrl.hash) {
      const targetId = targetUrl.hash.slice(1);
      setTimeout(() => {
        document.getElementById(targetId)?.scrollIntoView({behavior: 'smooth'});
      }, samePath ? 0 : 60);
    } else {
      window.scrollTo({top: 0, behavior: 'auto'});
    }
  }, []);

  useEffect(() => {
    const onPop = () => setRoutePath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const applyMeResponse = useCallback((data: any) => {
    const token = data?.csrfToken || null;
    setApiCsrfToken(token);
    setCsrfToken(token);
    setAuthenticated(true);
    setUser(data.user || null);
    setOrganizations(Array.isArray(data.organizations) ? data.organizations : []);
    setActiveOrg(data.activeOrg || data.organizations?.[0] || null);
    setOnboarding(data.onboarding || null);
  }, []);

  const clearAuth = useCallback(() => {
    setApiCsrfToken(null);
    setApiSessionToken(null);
    setCsrfToken(null);
    setAuthenticated(false);
    setUser(null);
    setOrganizations([]);
    setActiveOrg(null);
    setOnboarding(null);
  }, []);

  const refreshAuthInternal = useCallback(async (): Promise<boolean> => {
    try {
      const data = await apiRequest<any>('/api/auth/me');
      if (data?.authenticated) {
        applyMeResponse(data);
        return true;
      } else {
        clearAuth();
        return false;
      }
    } catch {
      clearAuth();
      return false;
    } finally {
      setReady(true);
    }
  }, [applyMeResponse, clearAuth]);

  const refreshAuth = useCallback(async (): Promise<void> => {
    await refreshAuthInternal();
  }, [refreshAuthInternal]);

  useEffect(() => {
    void refreshAuthInternal();
  }, [refreshAuthInternal]);

  const establishSession = useCallback(
    async (sessionToken?: string) => {
      // Try HttpOnly cookie first so standard browsers never store session tokens in JS.
      setApiSessionToken(null);
      const cookieOk = await refreshAuthInternal();
      if (cookieOk) return;

      // Embedded iframes (e.g. iOS Safari ITP) block third-party cookies; fall back to X-Customer-Session.
      if (sessionToken) {
        setApiSessionToken(sessionToken);
        const headerOk = await refreshAuthInternal();
        if (headerOk) return;
      }

      throw new Error('Unable to establish workspace session. Please retry signing in.');
    },
    [refreshAuthInternal]
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiRequest<any>('/api/auth/login', {
        method: 'POST',
        body: {email: email.trim(), password},
      });
      if (res?.csrfToken) {
        setApiCsrfToken(res.csrfToken);
        setCsrfToken(res.csrfToken);
      }
      await establishSession(res?.sessionToken);
      return {
        user: (res?.user as CustomerUser | null) ?? null,
        organizations: Array.isArray(res?.organizations) ? (res.organizations as CustomerOrg[]) : [],
      };
    },
    [establishSession]
  );

  const register = useCallback(
    async (input: {
      name: string;
      email: string;
      password: string;
      organizationName?: string;
      productIntent?: ProductIntent;
      acceptedTerms?: boolean;
      referralCode?: string;
      inviteToken?: string;
    }) => {
      const res = await apiRequest<any>('/api/auth/register', {
        method: 'POST',
        body: {...input, email: input.email.trim()},
      });
      if (res?.csrfToken) {
        setApiCsrfToken(res.csrfToken);
        setCsrfToken(res.csrfToken);
      }
      await establishSession(res?.sessionToken);
      const intent = res?.organization?.productIntent;
      return {
        verificationEmailSent: Boolean(res?.verificationEmailSent),
        productIntent: intent === 'agents' || intent === 'models' ? intent : null,
      };
    },
    [establishSession]
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', {method: 'POST'});
    } catch {}
    clearAuth();
    navigate('/');
  }, [clearAuth, navigate]);

  const deleteAccount = useCallback(
    async (input: { confirmDelete: 'DELETE'; password: string }) => {
      await apiRequest('/api/account', {
        method: 'DELETE',
        body: input,
      });
      clearAuth();
      navigate('/');
    },
    [clearAuth, navigate]
  );

  const getDashboardHeaders = useCallback((): Record<string, string> => {
    const token = getApiCsrfToken();
    const sessionToken = getApiSessionToken();
    return {
      'Content-Type': 'application/json',
      ...(token ? {'X-CSRF-Token': token} : {}),
      ...(sessionToken ? {'X-Customer-Session': sessionToken} : {}),
    };
  }, []);

  return (
    <CustomerAuthContext.Provider
      value={{
        ready,
        authenticated,
        user,
        organizations,
        activeOrg,
        onboarding,
        csrfToken,
        routePath,
        navigate,
        refreshAuth,
        login,
        register,
        logout,
        deleteAccount,
        getDashboardHeaders,
      }}
    >
      {children}
    </CustomerAuthContext.Provider>
  );
}

export function useCustomerAuth() {
  const ctx = useContext(CustomerAuthContext);
  if (!ctx) {
    throw new Error('useCustomerAuth must be used inside CustomerAuthProvider.');
  }
  return ctx;
}
