import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  History,
  Lock,
  Share2,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { documentsApi } from '../lib/api.js';
import { formatBytes, formatTimestamp } from '../lib/format.js';

export default function MyDocumentsTab({
  documents,
  loading,
  onUploaded,
  onPreview,
  onDownload,
  onOpenShare,
  onViewAudit,
  onDeleted,
}) {
  const [title, setTitle] = useState('');
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadSuccess, setUploadSuccess] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [actionError, setActionError] = useState('');
  const fileInputRef = useRef(null);

  async function handleUpload(e) {
    e.preventDefault();
    setUploadError('');
    setUploadSuccess('');

    if (!file) {
      setUploadError('Please choose a file to upload.');
      return;
    }

    const effectiveTitle = title.trim() || file.name;
    setUploading(true);
    try {
      const data = await documentsApi.upload(effectiveTitle, file);
      setTitle('');
      setFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setUploadSuccess(`Uploaded "${data.document.title}" to private storage.`);
      onUploaded(data.document);
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleConfirmDelete(doc) {
    setActionError('');
    setDeletingId(doc.id);
    try {
      await documentsApi.remove(doc.id);
      setConfirmDeleteId(null);
      onDeleted(doc.id);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Upload Document to Private Vault
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Files are private by default and stored server-side under a random UUID key.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            <Lock className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            Private by Default
          </span>
        </div>

        <form onSubmit={handleUpload} className="mt-5 grid gap-4 md:grid-cols-12 md:items-end">
          <div className="md:col-span-4">
            <label
              htmlFor="doc-title"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Document title
            </label>
            <input
              id="doc-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Q4 Security Audit"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder-slate-500 dark:focus:border-emerald-500"
            />
          </div>

          <div className="md:col-span-5">
            <label
              htmlFor="doc-file"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Select file
            </label>
            <input
              ref={fileInputRef}
              id="doc-file"
              type="file"
              onChange={(e) => {
                const selected = e.target.files?.[0] || null;
                setFile(selected);
                setUploadError('');
                setUploadSuccess('');
              }}
              className="mt-1.5 block w-full cursor-pointer rounded-lg border border-slate-300 bg-slate-50 text-xs text-slate-700 file:mr-3 file:cursor-pointer file:border-0 file:bg-slate-900 file:px-3.5 file:py-2.5 file:text-xs file:font-semibold file:text-white hover:file:bg-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:file:bg-slate-800 dark:file:text-slate-100 dark:hover:file:bg-slate-700"
            />
          </div>

          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={uploading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
            >
              <UploadCloud className="h-4 w-4" />
              <span>{uploading ? 'Uploading...' : 'Upload Securely'}</span>
            </button>
          </div>
        </form>

        {file && (
          <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-400">
            Selected: <span className="font-semibold text-slate-900 dark:text-slate-200">{file.name}</span>{' '}
            ({formatBytes(file.size)})
          </p>
        )}

        {uploadError && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{uploadError}</span>
          </div>
        )}

        {uploadSuccess && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{uploadSuccess}</span>
          </div>
        )}
      </section>

      {actionError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Owned Documents ({documents.length})
          </h3>
        </div>

        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading your documents...
          </div>
        ) : documents.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <FileText className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-600" />
            <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
              No documents uploaded yet
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Upload your first document above to start sharing securely.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {documents.map((doc) => {
              const shareCount = doc.shares?.length || 0;
              const confirmingDelete = confirmDeleteId === doc.id;
              return (
                <li
                  key={doc.id}
                  className="flex flex-col justify-between gap-4 px-6 py-4 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 lg:flex-row lg:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileText className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <h4 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                        {doc.title}
                      </h4>
                      <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {shareCount === 0
                          ? 'Private'
                          : `Shared (${shareCount})`}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                      <span className="truncate">{doc.original_filename}</span>
                      <span>{doc.mime_type}</span>
                      <span>{formatBytes(doc.file_size)}</span>
                      <span>Uploaded {formatTimestamp(doc.created_at)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPreview(doc, true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition cursor-pointer dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Preview</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDownload(doc)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition cursor-pointer dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenShare(doc)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600/30 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition cursor-pointer dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/20"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span>Share / Manage Access</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onViewAudit(doc)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition cursor-pointer dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                    >
                      <History className="h-3.5 w-3.5" />
                      <span>View Audit Log</span>
                    </button>

                    {confirmingDelete ? (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2 py-1 dark:border-rose-500/40 dark:bg-rose-500/10">
                        <button
                          type="button"
                          disabled={deletingId === doc.id}
                          onClick={() => handleConfirmDelete(doc)}
                          className="rounded bg-rose-600 px-2 py-0.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                        >
                          {deletingId === doc.id ? 'Deleting...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-1.5 py-0.5 text-xs font-medium text-slate-700 hover:text-slate-900 dark:text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(doc.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 transition cursor-pointer dark:border-rose-500/30 dark:bg-slate-950 dark:text-rose-400 dark:hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
