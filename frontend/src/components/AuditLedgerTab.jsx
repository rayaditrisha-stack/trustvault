import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FilterX,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { auditApi, documentsApi } from '../lib/api.js';
import { formatTimestamp, truncateHash } from '../lib/format.js';

function getActionBadgeClasses(action) {
  if (action === 'DENIED_ACCESS') {
    return 'border-rose-400/50 bg-rose-100 text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/20 dark:text-rose-200';
  }
  if (action === 'DELETE' || action === 'REVOKE') {
    return 'border-amber-400/50 bg-amber-100 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200';
  }
  if (action === 'UPLOAD' || action === 'SHARE') {
    return 'border-emerald-400/50 bg-emerald-100 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200';
  }
  if (action === 'VIEW' || action === 'DOWNLOAD') {
    return 'border-sky-400/50 bg-sky-100 text-sky-900 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-200';
  }
  return 'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200';
}

export default function AuditLedgerTab({ filterDocument, onClearFilter }) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState(null);

  async function loadLogs() {
    setLoading(true);
    setError('');
    try {
      const data = filterDocument
        ? await documentsApi.getAudit(filterDocument.id)
        : await auditApi.list();
      setLogs(data.logs || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadLogs();
  }, [filterDocument?.id]);

  async function handleVerifyChain() {
    setVerifying(true);
    setError('');
    try {
      const result = await auditApi.verify();
      setVerification(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Cryptographic Chain Integrity Verifier
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Recomputes every SHA-256 hash link from entry #1 to the latest record in{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] dark:bg-slate-800">
                audit_logs
              </code>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadLogs}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Logs</span>
            </button>

            <button
              type="button"
              onClick={handleVerifyChain}
              disabled={verifying}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>
                {verifying ? 'Verifying SHA-256 Chain...' : 'Verify Cryptographic Chain Integrity'}
              </span>
            </button>
          </div>
        </div>

        {verification && (
          <div
            role="status"
            className={`mt-5 flex items-center gap-3 rounded-xl border px-4 py-3.5 text-sm font-semibold ${
              verification.valid
                ? 'border-emerald-400/50 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200'
                : 'border-rose-400/60 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200'
            }`}
          >
            {verification.valid ? (
              <>
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>
                  Chain Verified: {verification.totalEntries}/{verification.totalEntries} entries
                  intact — 0 tampered
                </span>
              </>
            ) : (
              <>
                <ShieldAlert className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
                <span>
                  Tampering Detected: Chain broken at entry #{verification.brokenAtId} (checked{' '}
                  {verification.totalEntries} total entries)
                </span>
              </>
            )}
          </div>
        )}
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {filterDocument
                ? `Audit Trail for "${filterDocument.title}" (${logs.length})`
                : `Security Audit Ledger (${logs.length})`}
            </h3>
          </div>

          {filterDocument && (
            <button
              type="button"
              onClick={onClearFilter}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FilterX className="h-3.5 w-3.5" />
              <span>Show All Accessible Logs</span>
            </button>
          )}
        </div>

        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading audit entries...
          </div>
        ) : logs.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No audit log entries found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">ID</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Document</th>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Hash Snippet</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {logs.map((log) => (
                  <tr
                    key={log.id}
                    className={
                      log.action === 'DENIED_ACCESS'
                        ? 'bg-rose-50/50 dark:bg-rose-950/20'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/30'
                    }
                  >
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-slate-700 dark:text-slate-300">
                      #{log.id}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {log.actor_email || log.actor_id || 'System'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-wide ${getActionBadgeClasses(
                          log.action
                        )}`}
                      >
                        {log.action}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                      {log.document_title ? (
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {log.document_title}
                        </span>
                      ) : log.document_id ? (
                        <span className="font-mono text-[11px] text-slate-500">
                          {log.document_id.slice(0, 8)}...
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-600">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-400">
                      {formatTimestamp(log.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <code
                        title={`entry_hash: ${log.entry_hash}\nprev_hash: ${log.prev_hash}`}
                        className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-emerald-300"
                      >
                        {truncateHash(log.entry_hash)}
                      </code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
