import React, { useEffect, useState } from 'react';
import { ArrowLeft, Lock, Shield } from 'lucide-react';
import type { AuthUser, PublicCompanySettings } from '../../types.ts';
import { apiRequest, ApiError, setAuthToken } from '../lib/api.ts';

interface AdminAuthProps {
  settings: PublicCompanySettings;
  onAuthenticated: (user: AuthUser) => void;
  onBackHome: () => void;
}

export function AdminAuth({ settings, onAuthenticated, onBackHome }: AdminAuthProps) {
  const [checking, setChecking] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);

  // Setup fields (only shown on first run when no super_admin exists yet)
  const [setupName, setSetupName] = useState('Super Admin');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');

  // Standard login fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ setup_required: boolean }>('/api/auth/status')
      .then((res) => {
        if (active) setSetupRequired(res.setup_required);
      })
      .catch(() => {
        if (active) setSetupRequired(false);
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Please enter both your email and password.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!setupEmail.trim()) {
      setError('Please enter a valid Super Admin email address.');
      return;
    }
    if (setupPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>(
        '/api/auth/bootstrap-super-admin',
        {
          method: 'POST',
          body: JSON.stringify({
            name: setupName.trim() || 'Super Admin',
            email: setupEmail.trim(),
            password: setupPassword,
            confirm_password: setupConfirm,
          }),
        }
      );
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Setup failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
              {settings.company_name} Admin
            </span>
          </div>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Client Portal</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          {checking ? (
            <div className="py-10 text-center text-sm text-slate-500">Checking account status...</div>
          ) : setupRequired ? (
            <div>
              <div className="mb-6 space-y-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700">
                  <Shield className="w-4 h-4" aria-hidden="true" />
                  <span>First-Run Setup</span>
                </div>
                <h1 className="text-xl font-bold text-slate-900">Create Super Admin Account</h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  No Super Admin exists yet. Choose your login credentials once to lock this portal
                  and manage company settings, employees, and payments.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-4 px-3.5 py-2.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleBootstrap} className="space-y-4">
                <div>
                  <label htmlFor="setup_name" className="block text-sm font-medium text-slate-800 mb-1">
                    Display Name
                  </label>
                  <input
                    id="setup_name"
                    type="text"
                    value={setupName}
                    onChange={(e) => setSetupName(e.target.value)}
                    className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label htmlFor="setup_email" className="block text-sm font-medium text-slate-800 mb-1">
                    Super Admin Email <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="setup_email"
                    type="email"
                    required
                    value={setupEmail}
                    onChange={(e) => setSetupEmail(e.target.value)}
                    placeholder="owner@company.com"
                    className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label htmlFor="setup_password" className="block text-sm font-medium text-slate-800 mb-1">
                    Password <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="setup_password"
                    type="password"
                    required
                    minLength={8}
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label htmlFor="setup_confirm" className="block text-sm font-medium text-slate-800 mb-1">
                    Confirm Password <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="setup_confirm"
                    type="password"
                    required
                    minLength={8}
                    value={setupConfirm}
                    onChange={(e) => setSetupConfirm(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {submitting ? 'Creating Account...' : 'Create Super Admin & Continue'}
                </button>
              </form>
            </div>
          ) : (
            <div>
              <div className="mb-6 space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Authorized Staff Access</span>
                </div>
                <h1 className="text-xl font-bold text-slate-900">Sign in to Admin Panel</h1>
                <p className="text-sm text-slate-600">
                  Enter your Super Admin or employee account credentials.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-4 px-3.5 py-2.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label htmlFor="login_email" className="block text-sm font-medium text-slate-800 mb-1">
                    Email Address
                  </label>
                  <input
                    id="login_email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label htmlFor="login_password" className="block text-sm font-medium text-slate-800 mb-1">
                    Password
                  </label>
                  <input
                    id="login_password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-11 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {submitting ? 'Signing in...' : 'Sign In'}
                </button>
              </form>

              <p className="mt-5 pt-4 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
                Employee accounts and credentials are managed by the Super Admin inside Settings.
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
