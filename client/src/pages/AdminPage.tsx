import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type { AdminOverview, UserRole } from '../types';

export function AdminPage() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // User form
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('tester');
  const [newPassword, setNewPassword] = useState('');

  // Allowlist form
  const [pattern, setPattern] = useState('');
  const [note, setNote] = useState('');

  // Settings & Jira form
  const [retentionDays, setRetentionDays] = useState(30);
  const [pdfEngineMode, setPdfEngineMode] = useState<'auto' | 'verapdf' | 'fallback'>('auto');
  const [verapdfUrl, setVerapdfUrl] = useState('http://localhost:8080');
  const [jiraBaseUrl, setJiraBaseUrl] = useState('');
  const [jiraProjectKey, setJiraProjectKey] = useState('');
  const [jiraIssueType, setJiraIssueType] = useState('Bug');
  const [jiraEmail, setJiraEmail] = useState('');
  const [jiraApiToken, setJiraApiToken] = useState('');

  const loadOverview = async () => {
    try {
      const data = await api.getAdminOverview();
      setOverview(data);
      setRetentionDays(data.settings.retentionDays);
      setPdfEngineMode(data.settings.pdfEngineMode);
      setVerapdfUrl(data.settings.verapdfUrl);
      setJiraBaseUrl(data.settings.jiraBaseUrl);
      setJiraProjectKey(data.settings.jiraProjectKey);
      setJiraIssueType(data.settings.jiraIssueType || 'Bug');
      setJiraEmail(data.settings.jiraEmail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin settings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api.updateSettings({
        retentionDays,
        pdfEngineMode,
        verapdfUrl,
        jiraBaseUrl,
        jiraProjectKey,
        jiraIssueType,
        jiraEmail,
        jiraApiToken: jiraApiToken || undefined,
      });
      setJiraApiToken('');
      setMessage('Settings saved.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    }
  };

  const handleRunRetention = async () => {
    setError(null);
    setMessage(null);
    try {
      const res = await api.runRetention();
      setMessage(`Retention cleanup deleted ${res.deletedCount} expired upload(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retention cleanup failed.');
    }
  };

  const handleTestJira = async () => {
    setError(null);
    setMessage(null);
    try {
      const res = await api.testJiraConnection();
      setMessage(`Jira connection succeeded (authenticated as ${res.account}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Jira connection test failed.');
    }
  };

  const handleAddAllowlist = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api.addAllowlist(pattern, note);
      setPattern('');
      setNote('');
      setMessage('Allowlist entry added.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add allowlist entry.');
    }
  };

  const handleRemoveAllowlist = async (id: string) => {
    setError(null);
    setMessage(null);
    try {
      await api.removeAllowlist(id);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove allowlist entry.');
    }
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api.createUser({
        email: newEmail,
        name: newName,
        role: newRole,
        password: newPassword,
      });
      setNewEmail('');
      setNewName('');
      setNewPassword('');
      setMessage('User created.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create user.');
    }
  };

  const handleToggleActive = async (userId: string, currentActive: boolean) => {
    setError(null);
    setMessage(null);
    try {
      await api.updateUser(userId, { isActive: !currentActive });
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update user.');
    }
  };

  const handleRoleChange = async (userId: string, role: UserRole) => {
    setError(null);
    setMessage(null);
    try {
      await api.updateUser(userId, { role });
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update user role.');
    }
  };

  if (loading) {
    return <div className="card">Loading admin settings...</div>;
  }

  return (
    <div className="stack-24">
      <div>
        <h1 className="page-title">Admin settings</h1>
        <p className="page-subtitle">
          Configure users, internal URL allowlist, upload retention, PDF engine, and Jira credentials.
        </p>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="alert alert-success" role="status" aria-live="polite">
          {message}
        </div>
      )}

      {overview && (
        <>
          <form onSubmit={handleSaveSettings} className="card stack-24">
            <h2 style={{ margin: 0, fontSize: 18 }}>Engines, retention, and Jira integration</h2>

            <p className="field-hint" style={{ margin: 0 }}>
              Web engine: {overview.engines.web.name} · veraPDF REST:{' '}
              {overview.engines.pdf.verapdfReachable
                ? `Connected (${overview.engines.pdf.verapdfVersion})`
                : 'Not reachable (using PDF.js fallback in Auto mode)'}{' '}
              · Jira: {overview.settings.jiraConfigured ? 'Configured' : 'Not configured'}
            </p>

            <div className="form-grid">
              <div className="field">
                <label htmlFor="pdf-mode">PDF engine mode</label>
                <select
                  id="pdf-mode"
                  className="select"
                  value={pdfEngineMode}
                  onChange={(e) =>
                    setPdfEngineMode(e.target.value as 'auto' | 'verapdf' | 'fallback')
                  }
                >
                  <option value="auto">Auto (veraPDF REST, fallback to built-in)</option>
                  <option value="verapdf">Strict veraPDF REST</option>
                  <option value="fallback">Built-in PDF.js structural analyzer</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="verapdf-url">veraPDF REST URL</label>
                <input
                  id="verapdf-url"
                  type="url"
                  className="input"
                  value={verapdfUrl}
                  onChange={(e) => setVerapdfUrl(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="retention-days">Upload retention (days)</label>
                <input
                  id="retention-days"
                  type="number"
                  min={1}
                  max={3650}
                  className="input"
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label htmlFor="jira-url">Jira site URL</label>
                <input
                  id="jira-url"
                  type="url"
                  className="input"
                  placeholder="https://your-org.atlassian.net"
                  value={jiraBaseUrl}
                  onChange={(e) => setJiraBaseUrl(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="jira-project">Jira project key</label>
                <input
                  id="jira-project"
                  type="text"
                  className="input"
                  placeholder="A11Y"
                  value={jiraProjectKey}
                  onChange={(e) => setJiraProjectKey(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="jira-type">Jira issue type</label>
                <input
                  id="jira-type"
                  type="text"
                  className="input"
                  value={jiraIssueType}
                  onChange={(e) => setJiraIssueType(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="jira-email">Jira user email</label>
                <input
                  id="jira-email"
                  type="email"
                  className="input"
                  value={jiraEmail}
                  onChange={(e) => setJiraEmail(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="jira-token">
                  Jira API token {overview.settings.jiraConfigured ? '(saved, enter to replace)' : ''}
                </label>
                <input
                  id="jira-token"
                  type="password"
                  className="input"
                  placeholder="Encrypted at rest"
                  value={jiraApiToken}
                  onChange={(e) => setJiraApiToken(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="submit" className="btn btn-primary">
                Save settings
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleTestJira()}
              >
                Test Jira connection
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleRunRetention()}
              >
                Run retention cleanup now
              </button>
            </div>
          </form>

          <section className="card stack-16" aria-labelledby="allowlist-heading">
            <h2 id="allowlist-heading" style={{ margin: 0, fontSize: 18 }}>
              Internal URL allowlist
            </h2>
            <form onSubmit={handleAddAllowlist} className="form-grid">
              <div className="field">
                <label htmlFor="allowlist-pattern">Hostname, wildcard, or URL prefix</label>
                <input
                  id="allowlist-pattern"
                  type="text"
                  className="input"
                  placeholder="localhost:3000 or *.corp.internal"
                  required
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="allowlist-note">Note</label>
                <input
                  id="allowlist-note"
                  type="text"
                  className="input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
              <div>
                <button type="submit" className="btn btn-secondary">
                  Add to allowlist
                </button>
              </div>
            </form>

            {overview.allowlist.length > 0 && (
              <div className="table-wrap">
                <table className="data-table responsive-table">
                  <thead>
                    <tr>
                      <th scope="col">Pattern</th>
                      <th scope="col">Note</th>
                      <th scope="col">Added by</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.allowlist.map((entry) => (
                      <tr key={entry.id}>
                        <td data-label="Pattern">
                          <code>{entry.pattern}</code>
                        </td>
                        <td data-label="Note">{entry.note || '—'}</td>
                        <td data-label="Added by">{entry.createdBy}</td>
                        <td data-label="Action">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void handleRemoveAllowlist(entry.id)}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card stack-16" aria-labelledby="users-heading">
            <h2 id="users-heading" style={{ margin: 0, fontSize: 18 }}>
              Users and roles
            </h2>

            <form onSubmit={handleCreateUser} className="form-grid">
              <div className="field">
                <label htmlFor="new-user-name">Name</label>
                <input
                  id="new-user-name"
                  type="text"
                  className="input"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="new-user-email">Email</label>
                <input
                  id="new-user-email"
                  type="email"
                  className="input"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="new-user-role">Role</label>
                <select
                  id="new-user-role"
                  className="select"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                >
                  <option value="tester">Tester</option>
                  <option value="administrator">Administrator</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="new-user-pass">Password (min 8 chars)</label>
                <input
                  id="new-user-pass"
                  type="password"
                  className="input"
                  minLength={8}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div>
                <button type="submit" className="btn btn-secondary">
                  Create user
                </button>
              </div>
            </form>

            <div className="table-wrap">
              <table className="data-table responsive-table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Email</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.users.map((u) => (
                    <tr key={u.id}>
                      <td data-label="Name">{u.name}</td>
                      <td data-label="Email">{u.email}</td>
                      <td data-label="Role">
                        <select
                          aria-label={`Role for ${u.name}`}
                          className="select"
                          style={{ minWidth: 140 }}
                          value={u.role}
                          onChange={(e) => void handleRoleChange(u.id, e.target.value as UserRole)}
                        >
                          <option value="tester">Tester</option>
                          <option value="administrator">Administrator</option>
                        </select>
                      </td>
                      <td data-label="Status">{u.isActive ? 'Active' : 'Disabled'}</td>
                      <td data-label="Actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleToggleActive(u.id, u.isActive)}
                        >
                          {u.isActive ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
