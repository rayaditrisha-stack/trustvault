import { useEffect, useState } from 'react';
import { AlertCircle, Download, FileText, X } from 'lucide-react';
import { documentsApi } from '../lib/api.js';
import { formatBytes } from '../lib/format.js';

function isTextDocument(doc) {
  const mime = (doc.mime_type || '').toLowerCase();
  const name = (doc.original_filename || '').toLowerCase();
  return (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    /\.(txt|md|csv|json|log|xml|yaml|yml)$/i.test(name)
  );
}

function isImageDocument(doc) {
  const mime = (doc.mime_type || '').toLowerCase();
  return mime.startsWith('image/');
}

export default function DocumentViewerModal({ document: doc, canDownload, onClose, onDownload }) {
  const [textContent, setTextContent] = useState(null);
  const [loadingText, setLoadingText] = useState(false);
  const [viewerError, setViewerError] = useState('');

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    setTextContent(null);
    setViewerError('');
    if (!doc || !isTextDocument(doc)) return undefined;

    let active = true;
    setLoadingText(true);
    documentsApi
      .fetchTextPreview(doc.id)
      .then((content) => {
        if (active) setTextContent(content);
      })
      .catch((err) => {
        if (active) setViewerError(err.message);
      })
      .finally(() => {
        if (active) setLoadingText(false);
      });

    return () => {
      active = false;
    };
  }, [doc]);

  if (!doc) return null;

  const viewUrl = documentsApi.getViewUrl(doc.id);
  const isText = isTextDocument(doc);
  const isImage = isImageDocument(doc);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="viewer-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-emerald-400">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="viewer-modal-title"
                className="truncate text-base font-bold text-slate-900 dark:text-white"
              >
                {doc.title}
              </h2>
              <p className="truncate text-xs text-slate-600 dark:text-slate-400">
                {doc.original_filename} &middot; {doc.mime_type} &middot; {formatBytes(doc.file_size)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canDownload ? (
              <button
                type="button"
                onClick={() => onDownload(doc)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition cursor-pointer dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download</span>
              </button>
            ) : (
              <span className="rounded-md border border-amber-500/40 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-300">
                VIEW ONLY
              </span>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close document viewer"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100 p-4 dark:bg-slate-950">
          {viewerError ? (
            <div className="mx-auto mt-12 flex max-w-md items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <span>{viewerError}</span>
            </div>
          ) : isText ? (
            loadingText ? (
              <div className="flex h-full items-center justify-center text-sm text-slate-500 dark:text-slate-400">
                Decrypting &amp; streaming preview...
              </div>
            ) : (
              <pre className="min-h-full whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-white p-5 font-mono text-xs leading-relaxed text-slate-900 shadow-inner dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
                {textContent}
              </pre>
            )
          ) : isImage ? (
            <div className="flex min-h-full items-center justify-center">
              <img
                src={viewUrl}
                alt={doc.title}
                onError={() => setViewerError('Unable to load image preview.')}
                className="max-h-[74vh] max-w-full rounded-xl border border-slate-200 bg-white object-contain shadow-lg dark:border-slate-800 dark:bg-slate-900"
              />
            </div>
          ) : (
            <iframe
              src={viewUrl}
              title={doc.title}
              className="h-full min-h-[70vh] w-full rounded-xl border border-slate-200 bg-white dark:border-slate-800"
            />
          )}
        </div>
      </div>
    </div>
  );
}
