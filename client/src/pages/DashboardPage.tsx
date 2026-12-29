import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { ScanStatusBadge } from '../components/StatusBadge';
import type {
  AuthSessionType,
  PdfStandard,
  SavedSession,
  ScanRecord,
  WebStandard,
} from '../types';

export function DashboardPage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'web' | 'pdf'>('web');
  const webTabRef = useRef<HTMLButtonElement>(null);
  const pdfTabRef = useRef<HTMLButtonElement>(null);

  // Web form state
  const [webMode, setWebMode] = useState<'single' | 'batch'>('single');
  const [url, setUrl] = useState('');
  const [batchUrlsText, setBatchUrlsText] = useState('');
  const [batchName, setBatchName] = useState('');
  const [webStandard, setWebStandard] = useState<WebStandard>('wcag22aa');
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [authSessionJson, setAuthSessionJson] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Saved sessions (F10)
  const [savedSessions, setSavedSessions] = useState<SavedSession[]>([]);
  const [showSessionModal, setShowSessionModal] = useState(false);
  const [sessName, setSessName] = useState('');
  const [sessType, setSessType] = useState<AuthSessionType>('headers_cookies');
  const [sessHint, setSessHint] = useState('');
  const [sessJson, setSessJson] = useState('{"headers":{"Authorization":"Bearer "}}');
  const [loginUrl, setLoginUrl] = useState('');
  const [userSel, setUserSel] = useState('#email');
  const [passSel, setPassSel] = useState('#password');
  const [submitSel, setSubmitSel] = useState('button[type="submit"]');
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [sessError, setSessError] = useState<string | null>(null);

  // PDF form state
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfStandard, setPdfStandard] = useState<PdfStandard>('pdfua1');
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [loadingScans, setLoadingScans] = useState(true);

  const loadRecent = async () => {
    try {
      const [scansData, sessionsData] = await Promise.all([
        api.listScans({ limit: 10 }),
        api.listSessions(),
      ]);
      setScans(scansData.scans);
      setSavedSessions(sessionsData.sessions);
    } catch {
      // Ignore transient refresh failure
    } finally {
      setLoadingScans(false);
    }
  };

  useEffect(() => {
    void loadRecent();
  }, []);

  useEffect(() => {
    const hasPending = scans.some((s) => s.status === 'queued' || s.status === 'running');
    if (!hasPending) return;
    const timer = window.setInterval(() => void loadRecent(), 2500);
    return () => window.clearInterval(timer);
  }, [scans]);

  const handleTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      if (activeTab === 'web') {
        setActiveTab('pdf');
        pdfTabRef.current?.focus();
      } else {
        setActiveTab('web');
        webTabRef.current?.focus();
      }
    }
  };

  const handleSaveSession = async (e: FormEvent) => {
    e.preventDefault();
    setSessError(null);
    if (!sessName.trim()) {
      setSessError('Enter a name for this login session.');
      return;
    }

    let payload: unknown;
    if (sessType === 'form_login') {
      if (!loginUrl.trim() || !loginUser || !loginPass) {
        setSessError('Enter login URL, username, and password.');
        return;
      }
      payload = {
        loginUrl: loginUrl.trim(),
        usernameSelector: userSel.trim(),
        passwordSelector: passSel.trim(),
        submitSelector: submitSel.trim(),
        username: loginUser,
        password: loginPass,
      };
    } else {
      try {
        payload = JSON.parse(sessJson);
      } catch {
        setSessError('Enter valid JSON for headers, cookies, or Playwright storageState.');
        return;
      }
    }

    try {
      const { session } = await api.createSession({
        name: sessName,
        authType: sessType,
        targetHint: sessHint,
        payload,
      });
      setSavedSessions((prev) => [session, ...prev]);
      setSelectedSessionId(session.id);
      setSessName('');
      setLoginPass('');
      setShowSessionModal(false);
    } catch (err) {
      setSessError(err instanceof Error ? err.message : 'Unable to save login session.');
    }
  };

  const handleDeleteSession = async (id: string) => {
    try {
      await api.deleteSession(id);
      setSavedSessions((prev) => prev.filter((s) => s.id !== id));
      if (selectedSessionId === id) setSelectedSessionId('');
    } catch (err) {
      setSessError(err instanceof Error ? err.message : 'Unable to delete session.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setUrlError(null);
    setAuthError(null);
    setPdfError(null);

    if (activeTab === 'web') {
      if (webMode === 'batch') {
        const urls = batchUrlsText
          .split(/[\r\n,]+/)
          .map((u) => u.trim())
          .filter(Boolean);
        if (urls.length === 0) {
          setUrlError('Enter at least one web page URL (one per line).');
          return;
        }
        if (!selectedSessionId && authSessionJson.trim()) {
          try {
            JSON.parse(authSessionJson);
          } catch {
            setAuthError('Enter valid JSON for headers or cookies, or clear this field.');
            return;
          }
        }
        setSubmitting(true);
        try {
          const { batch } = await api.startBatchScan(urls, webStandard, {
            name: batchName.trim() || undefined,
            savedSessionId: selectedSessionId || undefined,
            authSessionJson:
              !selectedSessionId && authSessionJson.trim() ? authSessionJson : undefined,
          });
          navigate(`/batches/${encodeURIComponent(batch.id)}`);
        } catch (err) {
          setUrlError(
            err instanceof Error
              ? err.message
              : 'Unable to start batch scan. Verify all URLs and try again.'
          );
        } finally {
          setSubmitting(false);
        }
        return;
      }

      if (!url.trim()) {
        setUrlError('Enter a web page URL starting with http:// or https://.');
        return;
      }
      if (!selectedSessionId && authSessionJson.trim()) {
        try {
          JSON.parse(authSessionJson);
        } catch {
          setAuthError('Enter valid JSON for headers or cookies, or clear this field.');
          return;
        }
      }
      setSubmitting(true);
      try {
        const { scan } = await api.startWebScan(url, webStandard, {
          savedSessionId: selectedSessionId || undefined,
          authSessionJson: !selectedSessionId && authSessionJson.trim() ? authSessionJson : undefined,
        });
        navigate(`/scans/${encodeURIComponent(scan.id)}`);
      } catch (err) {
        setUrlError(
          err instanceof Error
            ? err.message
            : 'Unable to start web scan. Verify the URL and try again.'
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!pdfFile) {
      setPdfError('Choose a PDF file to upload before starting the scan.');
      return;
    }
    if (pdfFile.size > 50 * 1024 * 1024) {
      setPdfError('File exceeds the 50 MB size limit. Choose a smaller PDF file.');
      return;
    }

    setSubmitting(true);
    try {
      const { scan } = await api.startPdfScan(pdfFile, pdfStandard);
      navigate(`/scans/${encodeURIComponent(scan.id)}`);
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : 'Unable to upload PDF. Confirm the file is a valid PDF under 50 MB.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="stack-32">
      <div className="centered-card-container stack-16">
        <div>
          <h1 className="page-title">New scan</h1>
          <p className="page-subtitle">
            Check a web page or PDF document for automated accessibility issues.
          </p>
        </div>

        <section className="card stack-24" aria-label="Start a new accessibility scan">
          <div
            className="tablist"
            role="tablist"
            aria-label="Scan target type"
            onKeyDown={handleTabKeyDown}
          >
            <button
              ref={webTabRef}
              type="button"
              role="tab"
              id="tab-web"
              aria-selected={activeTab === 'web'}
              aria-controls="panel-web"
              tabIndex={activeTab === 'web' ? 0 : -1}
              className="tab-btn"
              onClick={() => setActiveTab('web')}
            >
              Web page
            </button>
            <button
              ref={pdfTabRef}
              type="button"
              role="tab"
              id="tab-pdf"
              aria-selected={activeTab === 'pdf'}
              aria-controls="panel-pdf"
              tabIndex={activeTab === 'pdf' ? 0 : -1}
              className="tab-btn"
              onClick={() => setActiveTab('pdf')}
            >
              PDF file
            </button>
          </div>

          <form onSubmit={handleSubmit} noValidate className="stack-24">
            {activeTab === 'web' ? (
              <div id="panel-web" role="tabpanel" aria-labelledby="tab-web" className="stack-16">
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${webMode === 'single' ? 'btn-secondary' : 'btn-secondary'}`}
                    aria-pressed={webMode === 'single'}
                    style={
                      webMode === 'single'
                        ? { borderColor: 'var(--brand)', color: 'var(--brand)', background: 'var(--brand-tint)' }
                        : undefined
                    }
                    onClick={() => {
                      setWebMode('single');
                      setUrlError(null);
                    }}
                  >
                    Single URL
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    aria-pressed={webMode === 'batch'}
                    style={
                      webMode === 'batch'
                        ? { borderColor: 'var(--brand)', color: 'var(--brand)', background: 'var(--brand-tint)' }
                        : undefined
                    }
                    onClick={() => {
                      setWebMode('batch');
                      setUrlError(null);
                    }}
                  >
                    Multiple URLs (batch)
                  </button>
                </div>

                {webMode === 'single' ? (
                  <div className="field">
                    <label htmlFor="web-url-input">Web page URL</label>
                    <input
                      id="web-url-input"
                      type="url"
                      className="input"
                      placeholder="https://example.com"
                      aria-invalid={Boolean(urlError)}
                      aria-describedby={urlError ? 'web-url-error web-url-hint' : 'web-url-hint'}
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                    />
                    {urlError && (
                      <span id="web-url-error" className="field-error" role="alert">
                        {urlError}
                      </span>
                    )}
                    <span id="web-url-hint" className="field-hint">
                      Internal addresses require an administrator allowlist entry.
                    </span>
                  </div>
                ) : (
                  <div className="stack-16">
                    <div className="field">
                      <label htmlFor="batch-name-input">Batch name (optional)</label>
                      <input
                        id="batch-name-input"
                        type="text"
                        className="input"
                        placeholder="Marketing site release check"
                        value={batchName}
                        onChange={(e) => setBatchName(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="batch-urls-input">Web page URLs (one per line, up to 50)</label>
                      <textarea
                        id="batch-urls-input"
                        className="textarea"
                        style={{ minHeight: 112 }}
                        placeholder={"https://example.com/\nhttps://example.com/pricing\nhttps://example.com/contact"}
                        aria-invalid={Boolean(urlError)}
                        aria-describedby={urlError ? 'web-url-error web-url-hint' : 'web-url-hint'}
                        value={batchUrlsText}
                        onChange={(e) => setBatchUrlsText(e.target.value)}
                      />
                      {urlError && (
                        <span id="web-url-error" className="field-error" role="alert">
                          {urlError}
                        </span>
                      )}
                      <span id="web-url-hint" className="field-hint">
                        Every URL is validated against the allowlist; failed pages will not stop the rest of the batch.
                      </span>
                    </div>
                  </div>
                )}

                <div className="field">
                  <label htmlFor="web-standard-select">Standard</label>
                  <select
                    id="web-standard-select"
                    className="select"
                    value={webStandard}
                    onChange={(e) => setWebStandard(e.target.value as WebStandard)}
                  >
                    <option value="wcag22aa">WCAG 2.2 AA (Default)</option>
                    <option value="wcag21aa">WCAG 2.1 AA</option>
                    <option value="wcag22aaa">WCAG 2.2 AAA</option>
                  </select>
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <label htmlFor="saved-session-select">Authentication (for pages behind a login)</label>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setShowSessionModal(true)}
                    >
                      Manage saved sessions
                    </button>
                  </div>
                  <select
                    id="saved-session-select"
                    className="select"
                    value={selectedSessionId}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                  >
                    <option value="">None (public page)</option>
                    {savedSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.authType.replace('_', ' ')})
                        {s.targetHint ? ` — ${s.targetHint}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {!selectedSessionId && (
                  <details>
                    <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>
                      Or paste one-off session JSON (cookies or headers)
                    </summary>
                    <div className="field" style={{ marginTop: 12 }}>
                      <label htmlFor="auth-session-input">One-off session JSON</label>
                      <textarea
                        id="auth-session-input"
                        className="textarea"
                        placeholder='{"headers":{"Authorization":"Bearer ..."},"cookies":[{"name":"session","value":"..."}]}'
                        aria-invalid={Boolean(authError)}
                        aria-describedby={authError ? 'auth-session-error' : undefined}
                        value={authSessionJson}
                        onChange={(e) => setAuthSessionJson(e.target.value)}
                      />
                      {authError && (
                        <span id="auth-session-error" className="field-error" role="alert">
                          {authError}
                        </span>
                      )}
                      <span className="field-hint">
                        Stored encrypted for this scan. Leave blank for public pages.
                      </span>
                    </div>
                  </details>
                )}
              </div>
            ) : (
              <div id="panel-pdf" role="tabpanel" aria-labelledby="tab-pdf" className="stack-16">
                <div
                  className={`dropzone${dragOver ? ' active' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const dropped = e.dataTransfer.files?.[0];
                    if (dropped) {
                      setPdfFile(dropped);
                      setPdfError(null);
                    }
                  }}
                >
                  <div className="field" style={{ alignItems: 'center' }}>
                    <label htmlFor="pdf-file-input">Choose a PDF file</label>
                    <input
                      id="pdf-file-input"
                      type="file"
                      accept=".pdf,application/pdf"
                      aria-invalid={Boolean(pdfError)}
                      aria-describedby={pdfError ? 'pdf-file-error pdf-size-hint' : 'pdf-size-hint'}
                      onChange={(e) => {
                        setPdfFile(e.target.files?.[0] || null);
                        setPdfError(null);
                      }}
                    />
                    <span id="pdf-size-hint" className="field-hint">
                      {pdfFile
                        ? `Selected: ${pdfFile.name} (${(pdfFile.size / 1024).toFixed(1)} KB)`
                        : 'Drag and drop a PDF here, or use the file button. Maximum file size: 50 MB.'}
                    </span>
                    {pdfError && (
                      <span id="pdf-file-error" className="field-error" role="alert">
                        {pdfError}
                      </span>
                    )}
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="pdf-standard-select">Standard</label>
                  <select
                    id="pdf-standard-select"
                    className="select"
                    value={pdfStandard}
                    onChange={(e) => setPdfStandard(e.target.value as PdfStandard)}
                  >
                    <option value="pdfua1">PDF/UA-1 (Default)</option>
                    <option value="pdfua2">PDF/UA-2</option>
                    <option value="wcag_pdf">WCAG 2.2 PDF profile</option>
                  </select>
                </div>
              </div>
            )}

            <div>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'Starting scan...' : 'Start scan'}
              </button>
            </div>
          </form>
        </section>
      </div>

      <section className="centered-card-container card stack-16" aria-labelledby="recent-scans-heading">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
          <h2 id="recent-scans-heading" style={{ margin: 0, fontSize: 18 }}>
            Recent scans
          </h2>
          <Link to="/history" style={{ fontSize: 14, fontWeight: 600 }}>
            View all history
          </Link>
        </div>

        {loadingScans ? (
          <p className="field-hint" style={{ margin: 0 }}>
            Loading recent scans...
          </p>
        ) : scans.length === 0 ? (
          <p className="field-hint" style={{ margin: 0 }}>
            No scans yet. Start your first scan.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th scope="col">Target</th>
                  <th scope="col">Type</th>
                  <th scope="col">Issues</th>
                  <th scope="col">Status</th>
                  <th scope="col">Date</th>
                </tr>
              </thead>
              <tbody>
                {scans.map((scan) => (
                  <tr key={scan.id}>
                    <td data-label="Target" style={{ maxWidth: 260, overflowWrap: 'anywhere' }}>
                      <Link to={`/scans/${encodeURIComponent(scan.id)}`} style={{ fontWeight: 600 }}>
                        {scan.target}
                      </Link>
                    </td>
                    <td data-label="Type">{scan.type === 'web' ? 'Web' : 'PDF'}</td>
                    <td data-label="Issues">
                      {scan.summary ? scan.summary.totalIssues : '—'}
                    </td>
                    <td data-label="Status">
                      <ScanStatusBadge status={scan.status} />
                    </td>
                    <td data-label="Date">{new Date(scan.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showSessionModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sessions-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowSessionModal(false);
          }}
        >
          <div className="modal-panel stack-24" style={{ maxWidth: 680 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 id="sessions-modal-title" style={{ margin: 0, fontSize: 18 }}>
                Saved login sessions
              </h2>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowSessionModal(false)}
              >
                Close
              </button>
            </div>

            {sessError && (
              <div className="alert alert-error" role="alert">
                {sessError}
              </div>
            )}

            <form onSubmit={handleSaveSession} className="stack-16">
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="sess-name">Session name</label>
                  <input
                    id="sess-name"
                    type="text"
                    className="input"
                    placeholder="Staging Admin Session"
                    required
                    value={sessName}
                    onChange={(e) => setSessName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sess-type">Authentication type</label>
                  <select
                    id="sess-type"
                    className="select"
                    value={sessType}
                    onChange={(e) => setSessType(e.target.value as AuthSessionType)}
                  >
                    <option value="headers_cookies">Headers &amp; Cookies (JSON)</option>
                    <option value="storage_state">Playwright storageState.json</option>
                    <option value="form_login">Form login (username &amp; password)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="sess-hint">Site / domain hint</label>
                  <input
                    id="sess-hint"
                    type="text"
                    className="input"
                    placeholder="staging.example.com"
                    value={sessHint}
                    onChange={(e) => setSessHint(e.target.value)}
                  />
                </div>
              </div>

              {sessType === 'form_login' ? (
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="login-url">Login page URL</label>
                    <input
                      id="login-url"
                      type="url"
                      className="input"
                      placeholder="https://example.com/login"
                      value={loginUrl}
                      onChange={(e) => setLoginUrl(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="login-user-sel">Username CSS selector</label>
                    <input
                      id="login-user-sel"
                      type="text"
                      className="input"
                      value={userSel}
                      onChange={(e) => setUserSel(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="login-pass-sel">Password CSS selector</label>
                    <input
                      id="login-pass-sel"
                      type="text"
                      className="input"
                      value={passSel}
                      onChange={(e) => setPassSel(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="login-submit-sel">Submit button selector</label>
                    <input
                      id="login-submit-sel"
                      type="text"
                      className="input"
                      value={submitSel}
                      onChange={(e) => setSubmitSel(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="login-username">Username / email</label>
                    <input
                      id="login-username"
                      type="text"
                      className="input"
                      value={loginUser}
                      onChange={(e) => setLoginUser(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="login-password-val">Password</label>
                    <input
                      id="login-password-val"
                      type="password"
                      className="input"
                      value={loginPass}
                      onChange={(e) => setLoginPass(e.target.value)}
                    />
                  </div>
                </div>
              ) : (
                <div className="stack-8">
                  {sessType === 'storage_state' && (
                    <div className="field">
                      <label htmlFor="storage-state-upload">Upload Playwright storageState.json</label>
                      <input
                        id="storage-state-upload"
                        type="file"
                        accept=".json,application/json"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            void file.text().then((txt) => setSessJson(txt));
                          }
                        }}
                      />
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="sess-json">Session JSON (encrypted at rest)</label>
                    <textarea
                      id="sess-json"
                      className="textarea"
                      value={sessJson}
                      onChange={(e) => setSessJson(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div>
                <button type="submit" className="btn btn-secondary">
                  Save login session
                </button>
              </div>
            </form>

            {savedSessions.length > 0 && (
              <div className="table-wrap">
                <table className="data-table responsive-table">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Type</th>
                      <th scope="col">Site</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {savedSessions.map((s) => (
                      <tr key={s.id}>
                        <td data-label="Name">{s.name}</td>
                        <td data-label="Type">{s.authType}</td>
                        <td data-label="Site">{s.targetHint || '—'}</td>
                        <td data-label="Action">
                          <button
                            type="button"
                            className="btn btn-danger-outline btn-sm"
                            onClick={() => void handleDeleteSession(s.id)}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
