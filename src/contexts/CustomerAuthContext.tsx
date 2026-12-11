import React, {createContext, useCallback, useContext, useEffect, useState} from 'react';
import {apiRequest, getApiCsrfToken, setApiCsrfToken} from '@/src/lib/apiClient';

export interface CustomerUser {
  id: string;
  email: string;
  name: string;
  role: string;
  emailVerified: boolean;
  defaultOrgId: string | null;
  createdAt: string;
}

export interface CustomerOrg {
  orgId: string;
  name: string;
  slug: string;
  role?: string;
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
  login: (email: string, password: string) => Promise<void>;
  register: (input: {
    name: string;
    email: string;
    password: string;
    organizationName?: string;
  }) => Promise<{verificationEmailSent: boolean}>;
  logout: () => Promise<void>;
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
    window.history.pushState({}, '', targetUrl.pathname + targetUrl.search + targetUrl.hash);
    setRoutePath(targetUrl.pathname);
    window.scrollTo({top: 0, behavior: 'auto'});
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
    setCsrfToken(null);
    setAuthenticated(false);
    setUser(null);
    setOrganizations([]);
    setActiveOrg(null);
    setOnboarding(null);
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const data = await apiRequest<any>('/api/auth/me');
      if (data?.authenticated) {
        applyMeResponse(data);
      } else {
        clearAuth();
      }
    } catch {
      clearAuth();
    } finally {
      setReady(true);
    }
  }, [applyMeResponse, clearAuth]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiRequest<any>('/api/auth/login', {
        method: 'POST',
        body: {email, password},
      });
      if (res?.csrfToken) {
        setApiCsrfToken(res.csrfToken);
        setCsrfToken(res.csrfToken);
      }
      await refreshAuth();
    },
    [refreshAuth]
  );

  const register = useCallback(
    async (input: {
      name: string;
      email: string;
      password: string;
      organizationName?: string;
    }) => {
      const res = await apiRequest<any>('/api/auth/register', {
        method: 'POST',
        body: input,
      });
      if (res?.csrfToken) {
        setApiCsrfToken(res.csrfToken);
        setCsrfToken(res.csrfToken);
      }
      await refreshAuth();
      return {verificationEmailSent: Boolean(res?.verificationEmailSent)};
    },
    [refreshAuth]
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', {method: 'POST'});
    } catch {}
    clearAuth();
    navigate('/');
  }, [clearAuth, navigate]);

  const getDashboardHeaders = useCallback((): Record<string, string> => {
    const token = getApiCsrfToken();
    return {
      'Content-Type': 'application/json',
      ...(token ? {'X-CSRF-Token': token} : {}),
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
