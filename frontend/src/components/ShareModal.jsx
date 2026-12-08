import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Share2, Trash2, UserPlus, X } from 'lucide-react';
import { documentsApi } from '../lib/api.js';

export default function ShareModal({ document: doc, onClose, onUpdated }) {
  const [email, setEmail] = useState('');
  const [permission, setPermission] = useState('VIEW');
  const [submitting, setSubmitting] = useState(false);
  const [revokingUserId, setRevokingUserId] = useState(null);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!doc) return null;

  const shares = doc.shares || [];

  async function handleGrant(e) {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Please enter a colleague’s email address.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await documentsApi.share(doc.id, trimmedEmail, permission);
      setEmail('');
      setStatusMessage(
        `Access granted (${data.share.permission}) to ${data.share.shared_with_email}.`
      );
      await onUpdated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevoke(share) {
    setError('');
    setStatusMessage('');
    setRevokingUserId(share.shared_with_user_id);
    try {
      await documentsApi.revokeShare(doc.id, share.shared_with_user_id);
      setStatusMessage(`Revoked access for ${share.shared_with_email}.`);
      await onUpdated();
    } catch (err) {
      setError(err.message);
    } finally {
      setRevokingUserId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              <Share2 className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="share-modal-title"
                className="text-base font-bold text-slate-900 dark:text-white"
              >
                Share &amp; Manage Access
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">{doc.title}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close share modal"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-6">
          <form onSubmit={handleGrant} className="space-y-3">
            <label
              htmlFor="share-email"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Grant or update colleague access
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="share-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="colleague@company.com"
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder-slate-500"
              />
              <select
                aria-label="Permission level"
                value={permission}
                onChange={(e) => setPermission(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="VIEW">VIEW</option>
                <option value="DOWNLOAD">DOWNLOAD</option>
              </select>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
              >
                <UserPlus className="h-4 w-4" />
                <span>{submitting ? 'Saving...' : 'Grant'}</span>
              </button>
            </div>
          </form>

          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {statusMessage && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Active Shared Users ({shares.length})
            </h3>
            {shares.length === 0 ? (
              <p className="mt-2 rounded-xl border border-dashed border-slate-300 px-4 py-5 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                This document is currently private. No colleagues have access.
              </p>
            ) : (
              <ul className="mt-2.5 divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {shares.map((share) => (
                  <li
                    key={share.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {share.shared_with_email}
                      </p>
                      <span
                        className={`mt-1 inline-block rounded px-2 py-0.5 text-[10px] font-bold tracking-wider ${
                          share.permission === 'DOWNLOAD'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                        }`}
                      >
                        {share.permission === 'DOWNLOAD' ? 'CAN DOWNLOAD' : 'VIEW ONLY'}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={revokingUserId === share.shared_with_user_id}
                      onClick={() => handleRevoke(share)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition cursor-pointer dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>
                        {revokingUserId === share.shared_with_user_id
                          ? 'Revoking...'
                          : 'Revoke Immediately'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
