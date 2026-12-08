import { Download, Eye, FileText, Shield } from 'lucide-react';
import { formatBytes, formatTimestamp } from '../lib/format.js';

export default function SharedWithMeTab({ documents, loading, onPreview, onDownload }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Shared With Me ({documents.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Access permissions are enforced server-side on every view and download request.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
          Loading shared documents...
        </div>
      ) : documents.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <Shield className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-600" />
          <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
            No documents have been shared with you
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Documents shared by colleagues will appear here with your granted permission level.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {documents.map((doc) => {
            const canDownload = doc.permission === 'DOWNLOAD';
            return (
              <li
                key={doc.id}
                className="flex flex-col justify-between gap-4 px-6 py-4 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <FileText className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
                    <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                      {doc.title}
                    </h3>
                    {canDownload ? (
                      <span className="inline-flex items-center rounded-full border border-emerald-600/30 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                        CAN DOWNLOAD
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-300">
                        VIEW ONLY
                      </span>
                    )}
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                    <span>
                      Owner:{' '}
                      <strong className="font-semibold text-slate-800 dark:text-slate-200">
                        {doc.owner_email}
                      </strong>
                    </span>
                    <span className="truncate">{doc.original_filename}</span>
                    <span>{formatBytes(doc.file_size)}</span>
                    <span>Shared {formatTimestamp(doc.shared_at)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPreview(doc, canDownload)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition cursor-pointer dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Preview</span>
                  </button>

                  {canDownload && (
                    <button
                      type="button"
                      onClick={() => onDownload(doc)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition cursor-pointer dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download</span>
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
