import { useState } from 'react';
import { AlertCircle, Lock, Mail, ShieldCheck, UserPlus } from 'lucide-react';
import { authApi } from '../lib/api.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AuthView({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function switchMode(nextMode) {
    setMode(nextMode);
    setFieldErrors({});
    setServerError('');
    setConfirmPassword('');
  }

  function validate() {
    const errors = {};
    const trimmedEmail = email.trim();
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      errors.email = 'Please enter a valid email address.';
    }
    if (!password) {
      errors.password = 'Password is required.';
    } else if (mode === 'register' && password.length < 8) {
      errors.password = 'Password must be at least 8 characters long.';
    } else if (password.length > 128) {
      errors.password = 'Password must not exceed 128 characters.';
    }

    if (mode === 'register' && password !== confirmPassword) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setServerError('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      const data =
        mode === 'register'
          ? await authApi.register(email.trim(), password)
          : await authApi.login(email.trim(), password);
      onAuthenticated(data.user);
    } catch (err) {
      setServerError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-4 py-12 sm:px-6">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900 md:grid-cols-5">
        <div className="flex flex-col justify-between bg-slate-900 p-8 text-slate-100 md:col-span-2 dark:bg-slate-950">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              HttpOnly Cookie Auth
            </div>
            <h2 className="mt-5 text-2xl font-bold tracking-tight text-white">
              Zero-Trust Document Vault
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              Share confidential documents with fine-grained View Only or Download access and a
              SHA-256 hash-chained audit ledger.
            </p>
          </div>

          <ul className="mt-8 space-y-3 border-t border-slate-800 pt-6 text-xs text-slate-300">
            <li className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Private server-side file storage
            </li>
            <li className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Instant share revocation &amp; permission checks
            </li>
            <li className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Append-only cryptographic audit trail
            </li>
          </ul>
        </div>

        <div className="p-8 md:col-span-3">
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => switchMode('login')}
              className={`rounded-lg py-2 text-sm font-semibold transition cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => switchMode('register')}
              className={`rounded-lg py-2 text-sm font-semibold transition cursor-pointer ${
                mode === 'register'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Create Account
            </button>
          </div>

          <div className="mt-6">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              {mode === 'login' ? 'Sign in to your vault' : 'Create your TrustVault account'}
            </h1>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {mode === 'login'
                ? 'Every authentication event is recorded in the audit ledger.'
                : 'Accounts default to standard USER access with private document ownership.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Email address
              </label>
              <div className="relative mt-1.5">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: '' }));
                  }}
                  placeholder="you@company.com"
                  className={`w-full rounded-lg border bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 dark:bg-slate-950 dark:text-white dark:placeholder-slate-500 ${
                    fieldErrors.email
                      ? 'border-rose-500 focus:ring-rose-500/30'
                      : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20 dark:border-slate-700 dark:focus:border-emerald-500'
                  }`}
                />
              </div>
              {fieldErrors.email && (
                <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                  {fieldErrors.email}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Password
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="auth-password"
                  type="password"
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: '' }));
                  }}
                  placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
                  className={`w-full rounded-lg border bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 dark:bg-slate-950 dark:text-white dark:placeholder-slate-500 ${
                    fieldErrors.password
                      ? 'border-rose-500 focus:ring-rose-500/30'
                      : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20 dark:border-slate-700 dark:focus:border-emerald-500'
                  }`}
                />
              </div>
              {fieldErrors.password && (
                <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                  {fieldErrors.password}
                </p>
              )}
            </div>

            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Confirm password
                </label>
                <div className="relative mt-1.5">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="auth-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (fieldErrors.confirmPassword) {
                        setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }));
                      }
                    }}
                    placeholder="Re-enter your password"
                    className={`w-full rounded-lg border bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 dark:bg-slate-950 dark:text-white dark:placeholder-slate-500 ${
                      fieldErrors.confirmPassword
                        ? 'border-rose-500 focus:ring-rose-500/30'
                        : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20 dark:border-slate-700 dark:focus:border-emerald-500'
                    }`}
                  />
                </div>
                {fieldErrors.confirmPassword && (
                  <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                    {fieldErrors.confirmPassword}
                  </p>
                )}
              </div>
            )}

            {serverError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{serverError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
            >
              {mode === 'register' && <UserPlus className="h-4 w-4" />}
              <span>
                {submitting
                  ? 'Authenticating...'
                  : mode === 'register'
                    ? 'Create Account'
                    : 'Sign In'}
              </span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
