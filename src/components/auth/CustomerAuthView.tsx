import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { Logo } from '@/src/components/shared/logo';
import { Button } from '@/src/components/ui/button';
import { useCustomerAuth, type ProductIntent } from '@/src/contexts/CustomerAuthContext';
import { parseProductParam, resolvePostAuthPath } from '@/src/components/shared/productRouting';
import { apiRequest } from '@/src/lib/apiClient';
import { fetchPublicConfig } from '@/src/lib/publicConfig';

export type AuthScreenMode = 'login' | 'register' | 'forgot' | 'reset' | 'verify';

export function CustomerAuthView({
  initialMode,
  defaultProduct,
}: {
  initialMode: AuthScreenMode;
  defaultProduct?: ProductIntent;
}) {
  const { authenticated, user, activeOrg, organizations, login, register, navigate, refreshAuth } =
    useCustomerAuth();
  const [mode, setMode] = useState<AuthScreenMode>(initialMode);
  const [name, setName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [token, setToken] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('token') || '';
  });
  const [productIntent, setProductIntent] = useState<ProductIntent | null>(() => {
    if (typeof window !== 'undefined') {
      const fromUrl = parseProductParam(window.location.search);
      if (fromUrl) return fromUrl;
    }
    return defaultProduct ?? null;
  });
  const [loading, setLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
    setNotice(null);
    setShowPassword(false);
    setAcceptedTerms(false);
    if (typeof window !== 'undefined') {
      const fromUrl = parseProductParam(window.location.search);
      setProductIntent(fromUrl ?? defaultProduct ?? null);
    }
  }, [initialMode, defaultProduct]);

  useEffect(() => {
    if (mode === 'verify' && token) {
      setLoading(true);
      apiRequest('/api/auth/verify-email', {
        method: 'POST',
        body: { token },
      })
        .then(async () => {
          setNotice('Email address verified. Redirecting to your workspace.');
          await refreshAuth();
          const target = resolvePostAuthPath({
            fallbackIntent: defaultProduct,
            user,
            activeOrg,
            organizations,
          });
          setTimeout(() => navigate(target), 1000);
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Verification link invalid or expired.');
        })
        .finally(() => setLoading(false));
    }
  }, [mode, token, navigate, refreshAuth, defaultProduct, user, activeOrg, organizations]);

  const handleResendVerification = async () => {
    setError(null);
    setNotice(null);
    setResendLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; sent?: boolean; alreadyVerified?: boolean }>(
        '/api/auth/resend-verification',
        { method: 'POST' }
      );
      if (res.alreadyVerified) {
        await refreshAuth();
        const target = resolvePostAuthPath({
          fallbackIntent: defaultProduct,
          user,
          activeOrg,
          organizations,
        });
        setNotice(
          target === '/studio'
            ? 'Your email address is already verified. Entering Model Studio...'
            : 'Your email address is already verified. Entering console...'
        );
        setTimeout(() => navigate(target), 800);
      } else if (res.sent) {
        setNotice('A fresh verification link has been sent to your email address.');
      } else {
        setNotice(
          'Verification token generated, but outbound email delivery is not configured on this server.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend verification email.');
    } finally {
      setResendLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);

    try {
      if (mode === 'login') {
        const res = await login(email.trim(), password);
        const urlIntent =
          typeof window !== 'undefined' ? parseProductParam(window.location.search) : null;
        // Post-auth redirect priority: URL ?product -> defaultProduct -> user.defaultOrgId org -> organizations[0] -> /console
        const target = resolvePostAuthPath({
          explicitIntent: urlIntent,
          fallbackIntent: defaultProduct,
          user: res?.user ?? null,
          organizations: res?.organizations ?? [],
        });
        navigate(target);
      } else if (mode === 'register') {
        if (!acceptedTerms) {
          setError('You must accept the Terms of Service and Privacy Policy to create an account.');
          setLoading(false);
          return;
        }
        const params =
          typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
        const urlIntent =
          typeof window !== 'undefined' ? parseProductParam(window.location.search) : null;
        const referralCode = params.get('ref')?.trim() || undefined;
        const inviteToken = params.get('invite')?.trim() || undefined;
        const submitIntent = urlIntent ?? defaultProduct ?? undefined;

        const pubCfg = await fetchPublicConfig().catch(() => ({waitlistEnabled: false, analyticsEnabled: true}));
        if (pubCfg.waitlistEnabled && !inviteToken) {
          const wl = await apiRequest<{ ok: boolean; position?: number; message?: string }>('/api/waitlist', {
            method: 'POST',
            body: {
              email: email.trim(),
              workload: submitIntent === 'models' ? 'Model Studio' : 'Agent Web Retrieval',
              volume: 'early-access',
              ...(referralCode ? { referralCode } : {}),
            },
          });
          setNotice(
            wl.message ||
              (wl.position
                ? `You're #${wl.position} in line on the OriginZero waitlist.`
                : "You're on the OriginZero waitlist. We'll email you a single-use invite link.")
          );
          setLoading(false);
          return;
        }

        const res = await register({
          name,
          email,
          password,
          organizationName: orgName.trim() || undefined,
          productIntent: submitIntent,
          acceptedTerms: true,
          ...(referralCode ? { referralCode } : {}),
          ...(inviteToken ? { inviteToken } : {}),
        });
        const target = resolvePostAuthPath({
          explicitIntent: urlIntent,
          fallbackIntent: res.productIntent ?? defaultProduct,
        });
        if (!res.verificationEmailSent) {
          setNotice(
            target === '/studio'
              ? 'Workspace created. Entering Model Studio.'
              : 'Workspace created. Entering setup console.'
          );
        }
        navigate(target);
      } else if (mode === 'forgot') {
        const res = await apiRequest<{ message?: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: { email },
        });
        setNotice(
          res.message ||
            'If an account matches that email, reset instructions have been dispatched.'
        );
      } else if (mode === 'reset') {
        await apiRequest('/api/auth/reset-password', {
          method: 'POST',
          body: { token, password },
        });
        setNotice('Password updated cleanly. Sign in with your new credentials.');
        setMode('login');
        setPassword('');
      } else if (mode === 'verify') {
        await apiRequest('/api/auth/verify-email', {
          method: 'POST',
          body: { token },
        });
        setNotice('Email verified successfully.');
        await refreshAuth();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="oz-marketing relative min-h-screen bg-oz-mist text-oz-ink flex flex-col overflow-hidden">
      <header className="border-b border-oz-line bg-oz-white">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-50 focus:rounded-none focus:bg-oz-indigo focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-oz-white"
        >
          Skip to main content
        </a>
        <div className="container-page flex h-16 items-center justify-between">
          <Logo
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            className="min-h-[44px]"
          />
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-oz-muted transition-colors hover:text-oz-ink cursor-pointer px-2 rounded-none"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>Back to OriginZero</span>
          </button>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="flex flex-1 items-center justify-center px-4 py-10 sm:py-12 outline-none">
        <div className="w-full max-w-md overflow-hidden rounded-none border border-oz-line bg-oz-white text-oz-ink">
          <div
            className={`flex items-center justify-between border-b border-oz-line px-6 py-3 sm:px-8 ${
              productIntent === 'models' ? 'bg-oz-ink' : 'bg-oz-stone'
            }`}
          >
            <p
              className={`font-mono text-[11px] font-semibold tracking-[0.14em] uppercase ${
                productIntent === 'models' ? 'text-oz-lime' : 'text-oz-indigo'
              }`}
            >
              {productIntent === 'models'
                ? 'OriginZero Model Studio'
                : productIntent === 'agents'
                  ? 'OriginZero Agents'
                  : 'OriginZero Control Plane'}
            </p>
          </div>
          <div className="p-6 sm:p-8">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-oz-ink">
              {mode === 'login' &&
                (productIntent === 'models'
                  ? 'Start building with OriginZero Model Studio'
                  : productIntent === 'agents'
                    ? 'Start retrieving with OriginZero Agents'
                    : 'Sign in to your workspace')}
              {mode === 'register' &&
                (productIntent === 'models'
                  ? 'Start building with OriginZero Model Studio'
                  : productIntent === 'agents'
                    ? 'Start retrieving with OriginZero Agents'
                    : 'Create your OriginZero account')}
              {mode === 'forgot' && 'Reset your password'}
              {mode === 'reset' && 'Set a new password'}
              {mode === 'verify' && 'Verify your email address'}
            </h1>
            <p className="mt-1.5 text-sm text-oz-muted">
              {mode === 'login' &&
                (productIntent === 'models'
                  ? 'Sign in with your OriginZero account to manage datasets, fine-tuning, evaluation, and ModelOps.'
                  : productIntent === 'agents'
                    ? 'Sign in with your OriginZero account to inspect live retrieval traces and manage API keys.'
                    : 'Inspect live retrieval traces, manage API keys, and monitor SIR intelligence.')}
              {mode === 'register' &&
                (productIntent === 'models'
                  ? 'One OriginZero account for connectors, knowledge spaces, Training Studio, and evaluation.'
                  : productIntent === 'agents'
                    ? 'Provision an isolated organization workspace with 10,000 monthly starter requests.'
                    : 'Provision an isolated organization workspace with 10,000 monthly starter requests.')}
              {mode === 'forgot' &&
                'Enter your workspace email to request a time-limited reset link.'}
              {mode === 'reset' &&
                'Choose a strong password of at least 8 characters. Active sessions will be revoked.'}
              {mode === 'verify' &&
                'Confirm your verification token to unlock project provisioning and API key issuance.'}
            </p>

            {error && (
              <div
                role="alert"
                className="mt-5 flex items-start gap-2.5 rounded-none border border-red-300 bg-red-50 p-3.5 text-xs text-red-900"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div className="mt-5 flex items-start gap-2.5 rounded-none border border-emerald-300 bg-emerald-50 p-3.5 text-xs text-emerald-900">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <span>{notice}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {mode === 'register' && (
                <>
                  <div>
                    <label htmlFor="auth-name" className="mb-1.5 block text-xs font-medium text-oz-ink">
                      Full Name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      required
                      minLength={2}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ada Lovelace"
                      className="min-h-[44px] w-full rounded-none border border-oz-line bg-oz-white px-3.5 py-2.5 text-sm text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-org" className="mb-1.5 block text-xs font-medium text-oz-ink">
                      Organization Name <span className="text-oz-muted font-normal">(optional)</span>
                    </label>
                    <input
                      id="auth-org"
                      type="text"
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      placeholder="Acme AI Labs"
                      className="min-h-[44px] w-full rounded-none border border-oz-line bg-oz-white px-3.5 py-2.5 text-sm text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none"
                    />
                  </div>
                </>
              )}

              {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
                <div>
                  <label htmlFor="auth-email" className="mb-1.5 block text-xs font-medium text-oz-ink">
                    Work Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="min-h-[44px] w-full rounded-none border border-oz-line bg-oz-white px-3.5 py-2.5 text-sm text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none"
                  />
                </div>
              )}

              {(mode === 'reset' || mode === 'verify') && (
                <div>
                  <label htmlFor="auth-token" className="mb-1.5 block text-xs font-medium text-oz-ink">
                    Verification / Reset Token
                  </label>
                  <input
                    id="auth-token"
                    type="text"
                    required
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="Paste token from email"
                    className="min-h-[44px] w-full rounded-none border border-oz-line bg-oz-white px-3.5 py-2.5 font-mono text-xs text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none"
                  />
                </div>
              )}

              {(mode === 'login' || mode === 'register' || mode === 'reset') && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label htmlFor="auth-password" className="block text-xs font-medium text-oz-ink">
                      {mode === 'reset' ? 'New Password' : 'Password'}
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setError(null);
                          setNotice(null);
                        }}
                        className="text-xs text-oz-muted hover:text-oz-indigo cursor-pointer py-1"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={mode === 'login' ? 1 : 8}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'login' ? 'Enter password' : 'Minimum 8 characters'}
                      className="min-h-[44px] w-full rounded-none border border-oz-line bg-oz-white pl-3.5 pr-12 py-2.5 text-sm text-oz-ink placeholder:text-oz-muted focus:border-oz-indigo focus:ring-1 focus:ring-oz-indigo focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute inset-y-0 right-1 flex min-w-[40px] items-center justify-center text-oz-muted hover:text-oz-ink cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'register' && (
                <div className="flex items-start gap-2.5 pt-1">
                  <input
                    id="auth-terms"
                    type="checkbox"
                    required
                    checked={acceptedTerms}
                    onChange={(e) => setAcceptedTerms(e.target.checked)}
                    className="mt-0.5 size-4 shrink-0 cursor-pointer accent-oz-indigo"
                  />
                  <label htmlFor="auth-terms" className="text-xs leading-relaxed text-oz-muted cursor-pointer">
                    I agree to the{' '}
                    <a
                      href="/legal/terms"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/legal/terms');
                      }}
                      className="font-medium text-oz-indigo underline underline-offset-2 hover:text-oz-ink"
                    >
                      Terms of Service
                    </a>{' '}
                    and{' '}
                    <a
                      href="/legal/privacy"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/legal/privacy');
                      }}
                      className="font-medium text-oz-indigo underline underline-offset-2 hover:text-oz-ink"
                    >
                      Privacy Policy
                    </a>
                    .
                  </label>
                </div>
              )}

              <Button type="submit" variant="accent" disabled={loading} className="w-full min-h-[44px] cursor-pointer">
                {loading ? (
                  <>
                    <RefreshCw className="size-4 animate-spin" />
                    <span>Processing...</span>
                  </>
                ) : (
                  <>
                    <span>
                      {mode === 'login' && 'Sign In'}
                      {mode === 'register' && 'Create Account'}
                      {mode === 'forgot' && 'Send Reset Instructions'}
                      {mode === 'reset' && 'Update Password'}
                      {mode === 'verify' && 'Verify Email'}
                    </span>
                    <ArrowRight className="size-4" />
                  </>
                )}
              </Button>
            </form>

            {mode === 'verify' && authenticated && user && !user.emailVerified && (
              <div className="mt-4 rounded-none border border-amber-300 bg-amber-50 p-3.5 text-xs">
                <div className="font-medium text-oz-ink">
                  Signed in as <span className="font-mono">{user.email}</span>
                </div>
                <p className="mt-1 text-oz-muted">
                  Need a new link? Request a fresh verification token for this workspace email.
                </p>
                <button
                  type="button"
                  disabled={resendLoading}
                  onClick={() => void handleResendVerification()}
                  className="mt-2.5 inline-flex min-h-[40px] items-center gap-1.5 rounded-none border border-oz-ink bg-oz-white px-3 py-1.5 text-xs font-semibold text-oz-ink transition-colors hover:bg-oz-indigo hover:border-oz-indigo hover:text-oz-white disabled:opacity-50 cursor-pointer"
                >
                  {resendLoading ? (
                    <RefreshCw className="size-3.5 animate-spin" />
                  ) : (
                    <Mail className="size-3.5" />
                  )}
                  <span>Resend Verification Email</span>
                </button>
              </div>
            )}

            <div className="mt-6 border-t border-oz-line pt-5 text-center text-xs text-oz-muted">
              {mode === 'login' ? (
                <span>
                  New to OriginZero?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      navigate(productIntent ? `/register?product=${productIntent}` : '/register');
                    }}
                    className="font-semibold text-oz-indigo hover:underline cursor-pointer py-1"
                  >
                    Create workspace account
                  </button>
                </span>
              ) : (
                <span>
                  Already have a workspace?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      navigate(productIntent ? `/login?product=${productIntent}` : '/login');
                    }}
                    className="font-semibold text-oz-indigo hover:underline cursor-pointer py-1"
                  >
                    Sign in
                  </button>
                </span>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
