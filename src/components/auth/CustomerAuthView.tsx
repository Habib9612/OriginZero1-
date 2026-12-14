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
import { useCustomerAuth } from '@/src/contexts/CustomerAuthContext';
import { apiRequest } from '@/src/lib/apiClient';

export type AuthScreenMode = 'login' | 'register' | 'forgot' | 'reset' | 'verify';

export function CustomerAuthView({ initialMode }: { initialMode: AuthScreenMode }) {
  const { authenticated, user, login, register, navigate, refreshAuth } = useCustomerAuth();
  const [mode, setMode] = useState<AuthScreenMode>(initialMode);
  const [name, setName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [token, setToken] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('token') || '';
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
  }, [initialMode]);

  useEffect(() => {
    if (mode === 'verify' && token) {
      setLoading(true);
      apiRequest('/api/auth/verify-email', {
        method: 'POST',
        body: { token },
      })
        .then(async () => {
          setNotice('Email address verified. Redirecting to your workspace console.');
          await refreshAuth();
          setTimeout(() => navigate('/console'), 1000);
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Verification link invalid or expired.');
        })
        .finally(() => setLoading(false));
    }
  }, [mode, token, navigate, refreshAuth]);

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
        setNotice('Your email address is already verified. Entering console...');
        setTimeout(() => navigate('/console'), 800);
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
        await login(email.trim(), password);
        navigate('/console');
      } else if (mode === 'register') {
        const res = await register({
          name,
          email,
          password,
          organizationName: orgName.trim() || undefined,
        });
        if (!res.verificationEmailSent) {
          setNotice('Workspace created. Entering setup console.');
        }
        navigate('/console');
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
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col">
      <header className="border-b border-[#EAEAEA] bg-[#FFFFFF]">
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
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-[#6B7280] hover:text-[#111111] cursor-pointer px-2"
          >
            <ArrowLeft className="size-3.5" />
            <span>Back to OriginZero</span>
          </button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:py-12">
        <div className="w-full max-w-md rounded-2xl border border-[#EAEAEA] bg-[#FFFFFF] p-6 sm:p-8">
          <p className="font-mono text-[11px] font-medium tracking-[0.14em] text-[#6B7280] uppercase">
            OriginZero Control Plane
          </p>
          <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#111111]">
            {mode === 'login' && 'Sign in to your workspace'}
            {mode === 'register' && 'Create your OriginZero account'}
            {mode === 'forgot' && 'Reset your password'}
            {mode === 'reset' && 'Set a new password'}
            {mode === 'verify' && 'Verify your email address'}
          </h1>
          <p className="mt-1.5 text-sm text-[#6B7280]">
            {mode === 'login' &&
              'Inspect live retrieval traces, manage API keys, and monitor SIR intelligence.'}
            {mode === 'register' &&
              'Provision an isolated organization workspace with 10,000 monthly starter requests.'}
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
              className="mt-5 flex items-start gap-2.5 rounded-xl border border-[#111111]/25 bg-[#F7F7F7] p-3.5 text-xs text-[#111111]"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-[#111111]" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-3.5 text-xs text-[#111111]">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#111111]" />
              <span>{notice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="auth-name" className="mb-1.5 block text-xs font-medium text-[#111111]">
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
                    className="min-h-[44px] w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="auth-org" className="mb-1.5 block text-xs font-medium text-[#111111]">
                    Organization Name <span className="text-[#6B7280] font-normal">(optional)</span>
                  </label>
                  <input
                    id="auth-org"
                    type="text"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="Acme AI Labs"
                    className="min-h-[44px] w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
                  />
                </div>
              </>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
              <div>
                <label htmlFor="auth-email" className="mb-1.5 block text-xs font-medium text-[#111111]">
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
                  className="min-h-[44px] w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
                />
              </div>
            )}

            {(mode === 'reset' || mode === 'verify') && (
              <div>
                <label htmlFor="auth-token" className="mb-1.5 block text-xs font-medium text-[#111111]">
                  Verification / Reset Token
                </label>
                <input
                  id="auth-token"
                  type="text"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste token from email"
                  className="min-h-[44px] w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] px-3.5 py-2.5 font-mono text-xs text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
                />
              </div>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'reset') && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="auth-password" className="block text-xs font-medium text-[#111111]">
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
                      className="text-xs text-[#6B7280] hover:text-[#111111] cursor-pointer py-1"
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
                    className="min-h-[44px] w-full rounded-xl border border-[#EAEAEA] bg-[#FFFFFF] pl-3.5 pr-12 py-2.5 text-sm text-[#111111] placeholder:text-[#6B7280] focus:border-[#111111] focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute inset-y-0 right-1 flex min-w-[40px] items-center justify-center text-[#6B7280] hover:text-[#111111] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </div>
            )}

            <Button type="submit" disabled={loading} className="w-full min-h-[44px] cursor-pointer">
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
            <div className="mt-4 rounded-xl border border-[#EAEAEA] bg-[#F7F7F7] p-3.5 text-xs">
              <div className="font-medium text-[#111111]">
                Signed in as <span className="font-mono">{user.email}</span>
              </div>
              <p className="mt-1 text-[#6B7280]">
                Need a new link? Request a fresh verification token for this workspace email.
              </p>
              <button
                type="button"
                disabled={resendLoading}
                onClick={() => void handleResendVerification()}
                className="mt-2.5 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#111111] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#111111] hover:text-[#FFFFFF] disabled:opacity-50 cursor-pointer"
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

          <div className="mt-6 border-t border-[#EAEAEA] pt-5 text-center text-xs text-[#6B7280]">
            {mode === 'login' ? (
              <span>
                New to OriginZero?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    navigate('/register');
                  }}
                  className="font-medium text-[#111111] hover:underline cursor-pointer py-1"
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
                    navigate('/login');
                  }}
                  className="font-medium text-[#111111] hover:underline cursor-pointer py-1"
                >
                  Sign in
                </button>
              </span>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
