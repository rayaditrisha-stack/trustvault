import { useEffect, useState } from 'react';
import { authApi } from './lib/api.js';

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    authApi
      .me()
      .then((data) => {
        if (active) setUser(data.user);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data =
        mode === 'register'
          ? await authApi.register(email, password)
          : await authApi.login(email, password);
      setUser(data.user);
      setPassword('');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    setError('');
    try {
      await authApi.logout();
      setUser(null);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="border-b border-slate-800/80 bg-slate-900/60 backdrop-blur">
        <div className="mx-auto max-w-5xl px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-400 font-bold">
              TV
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white">TrustVault</h1>
              <p className="text-xs text-slate-400">Zero-trust document sharing &amp; audit ledger</p>
            </div>
          </div>

          {user && (
            <div className="flex items-center gap-4">
              <div className="text-right text-xs">
                <p className="text-slate-200 font-medium">{user.email}</p>
                <p className="text-emerald-400 uppercase tracking-wider">{user.role}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-200 hover:bg-slate-700 transition cursor-pointer"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        {checkingSession ? (
          <div className="text-sm text-slate-400">Verifying session...</div>
        ) : user ? (
          <section className="w-full max-w-xl rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-xl">
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-3 py-1 text-xs font-medium text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Authenticated via HttpOnly JWT Cookie
            </div>
            <h2 className="mt-4 text-2xl font-semibold text-white">Welcome to TrustVault</h2>
            <p className="mt-2 text-sm text-slate-400">
              Your session is active and recorded in the tamper-evident audit log. Document upload
              and sharing modules can now build on this authenticated workspace.
            </p>

            <dl className="mt-6 grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-slate-500">User ID</dt>
                <dd className="mt-0.5 font-mono text-xs text-slate-200 break-all">{user.id}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Role</dt>
                <dd className="mt-0.5 font-medium text-slate-200">{user.role}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Email</dt>
                <dd className="mt-0.5 text-slate-200">{user.email}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Created</dt>
                <dd className="mt-0.5 text-slate-200">
                  {new Date(user.created_at).toLocaleString()}
                </dd>
              </div>
            </dl>
          </section>
        ) : (
          <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-xl">
            <div className="flex rounded-lg bg-slate-950 p-1 border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`flex-1 rounded-md py-2 text-sm font-medium transition cursor-pointer ${
                  mode === 'login'
                    ? 'bg-slate-800 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`flex-1 rounded-md py-2 text-sm font-medium transition cursor-pointer ${
                  mode === 'register'
                    ? 'bg-slate-800 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Create account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label htmlFor="email" className="block text-xs font-medium text-slate-300">
                  Email address
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@organization.com"
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="password" className="block text-xs font-medium text-slate-300">
                  Password
                </label>
                <input
                  id="password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {error && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 transition cursor-pointer"
              >
                {submitting
                  ? 'Please wait...'
                  : mode === 'register'
                    ? 'Create TrustVault account'
                    : 'Sign in to TrustVault'}
              </button>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
