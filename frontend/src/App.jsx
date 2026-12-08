import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, FolderLock, History, Users } from 'lucide-react';
import { authApi, documentsApi } from './lib/api.js';
import { ThemeProvider } from './context/ThemeContext.jsx';
import Navbar from './components/Navbar.jsx';
import AuthView from './components/AuthView.jsx';
import MyDocumentsTab from './components/MyDocumentsTab.jsx';
import SharedWithMeTab from './components/SharedWithMeTab.jsx';
import AuditLedgerTab from './components/AuditLedgerTab.jsx';
import ShareModal from './components/ShareModal.jsx';
import DocumentViewerModal from './components/DocumentViewerModal.jsx';

const TABS = [
  { id: 'owned', label: 'My Documents', Icon: FolderLock },
  { id: 'shared', label: 'Shared With Me', Icon: Users },
  { id: 'audit', label: 'Audit Ledger & Integrity Verifier', Icon: History },
];

function TrustVaultApp() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [activeTab, setActiveTab] = useState('owned');

  const [ownedDocs, setOwnedDocs] = useState([]);
  const [sharedDocs, setSharedDocs] = useState([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [globalError, setGlobalError] = useState('');

  const [shareModalDocId, setShareModalDocId] = useState(null);
  const [viewerState, setViewerState] = useState(null);
  const [auditFilterDoc, setAuditFilterDoc] = useState(null);

  const loadDocuments = useCallback(async () => {
    setLoadingDocs(true);
    setGlobalError('');
    try {
      const data = await documentsApi.list();
      setOwnedDocs(data.owned || []);
      setSharedDocs(data.sharedWithMe || []);
    } catch (err) {
      setGlobalError(err.message);
    } finally {
      setLoadingDocs(false);
    }
  }, []);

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

  useEffect(() => {
    if (user) {
      loadDocuments();
    } else {
      setOwnedDocs([]);
      setSharedDocs([]);
      setShareModalDocId(null);
      setViewerState(null);
      setAuditFilterDoc(null);
    }
  }, [user, loadDocuments]);

  async function handleLogout() {
    setGlobalError('');
    try {
      await authApi.logout();
      setUser(null);
      setActiveTab('owned');
    } catch (err) {
      setGlobalError(err.message);
    }
  }

  async function handleDownload(doc) {
    setGlobalError('');
    try {
      await documentsApi.downloadFile(doc);
    } catch (err) {
      setGlobalError(err.message);
    }
  }

  const activeShareDoc =
    shareModalDocId ? ownedDocs.find((d) => d.id === shareModalDocId) || null : null;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Navbar user={user} onLogout={handleLogout} />

      {checkingSession ? (
        <main className="flex flex-1 items-center justify-center p-6 text-sm text-slate-500 dark:text-slate-400">
          Verifying secure session...
        </main>
      ) : !user ? (
        <AuthView onAuthenticated={(authedUser) => setUser(authedUser)} />
      ) : (
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <nav
              aria-label="Dashboard sections"
              className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              {TABS.map(({ id, label, Icon }) => {
                const isActive = activeTab === id;
                const badgeCount =
                  id === 'owned'
                    ? ownedDocs.length
                    : id === 'shared'
                      ? sharedDocs.length
                      : null;

                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition cursor-pointer sm:text-sm ${
                      isActive
                        ? 'bg-slate-900 text-white shadow-xs dark:bg-emerald-500 dark:text-slate-950'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{label}</span>
                    {badgeCount !== null && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          isActive
                            ? 'bg-white/20 text-white dark:bg-slate-950/20 dark:text-slate-950'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {globalError && (
            <div
              role="alert"
              className="mb-6 flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{globalError}</span>
            </div>
          )}

          {activeTab === 'owned' && (
            <MyDocumentsTab
              documents={ownedDocs}
              loading={loadingDocs}
              onUploaded={() => loadDocuments()}
              onPreview={(doc, canDownload) => setViewerState({ doc, canDownload })}
              onDownload={handleDownload}
              onOpenShare={(doc) => setShareModalDocId(doc.id)}
              onViewAudit={(doc) => {
                setAuditFilterDoc(doc);
                setActiveTab('audit');
              }}
              onDeleted={() => loadDocuments()}
            />
          )}

          {activeTab === 'shared' && (
            <SharedWithMeTab
              documents={sharedDocs}
              loading={loadingDocs}
              onPreview={(doc, canDownload) => setViewerState({ doc, canDownload })}
              onDownload={handleDownload}
            />
          )}

          {activeTab === 'audit' && (
            <AuditLedgerTab
              filterDocument={auditFilterDoc}
              onClearFilter={() => setAuditFilterDoc(null)}
            />
          )}
        </main>
      )}

      {activeShareDoc && (
        <ShareModal
          document={activeShareDoc}
          onClose={() => setShareModalDocId(null)}
          onUpdated={loadDocuments}
        />
      )}

      {viewerState && (
        <DocumentViewerModal
          document={viewerState.doc}
          canDownload={viewerState.canDownload}
          onClose={() => setViewerState(null)}
          onDownload={handleDownload}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <TrustVaultApp />
    </ThemeProvider>
  );
}
