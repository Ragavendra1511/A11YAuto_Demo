import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { ScanStatusBadge } from '../components/StatusBadge';
import type { ScanRecord, ScanStatus, ScanType, User } from '../types';

export function HistoryPage({ user }: { user: User }) {
  const navigate = useNavigate();
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'' | ScanType>('');
  const [statusFilter, setStatusFilter] = useState<'' | ScanStatus>('');
  const [sortBy, setSortBy] = useState<'created_at' | 'target' | 'type' | 'status'>('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [confirmDelete, setConfirmDelete] = useState<ScanRecord | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listScans({
        limit: 200,
        search,
        type: typeFilter,
        status: statusFilter,
        sortBy,
        sortDir,
      });
      setScans(res.scans);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load scan history.');
    } finally {
      setLoading(false);
    }
  }, [search, typeFilter, statusFilter, sortBy, sortDir]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const toggleSort = (column: 'created_at' | 'target' | 'type' | 'status') => {
    if (sortBy === column) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortDir(column === 'created_at' ? 'desc' : 'asc');
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!confirmDelete) return;
    try {
      await api.deleteScan(confirmDelete.id);
      setScans((prev) => prev.filter((s) => s.id !== confirmDelete.id));
      setConfirmDelete(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete scan.');
      setConfirmDelete(null);
    }
  };

  const toggleCompareId = (scanId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(scanId)) return prev.filter((id) => id !== scanId);
      if (prev.length >= 2) return [prev[1], scanId];
      return [...prev, scanId];
    });
  };

  const sortIndicator = (column: string) => {
    if (sortBy !== column) return '';
    return sortDir === 'asc' ? ' ▲' : ' ▼';
  };

  return (
    <div className="stack-24">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <h1 className="page-title">History</h1>
          <p className="page-subtitle">Search, sort, compare, and open past web and PDF accessibility reports.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {compareIds.length === 2 ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                navigate(
                  `/compare?baseline=${encodeURIComponent(compareIds[0])}&target=${encodeURIComponent(
                    compareIds[1]
                  )}`
                )
              }
            >
              Compare 2 selected scans
            </button>
          ) : (
            <Link to="/compare" className="btn btn-secondary">
              Compare scans
            </Link>
          )}
          <Link to="/" className="btn btn-primary">
            New scan
          </Link>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      <section className="card stack-16" aria-label="Search and filter scan history">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="history-search">Search target, tester, or standard</label>
            <input
              id="history-search"
              type="search"
              className="input"
              placeholder="Search URL, filename, or tester..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="history-type">Type</label>
            <select
              id="history-type"
              className="select"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as '' | ScanType)}
            >
              <option value="">All types</option>
              <option value="web">Web page</option>
              <option value="pdf">PDF file</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="history-status">Status</label>
            <select
              id="history-status"
              className="select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as '' | ScanStatus)}
            >
              <option value="">All statuses</option>
              <option value="completed">Completed</option>
              <option value="running">Running</option>
              <option value="queued">Queued</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        </div>

        <p className="field-hint" role="status" aria-live="polite" style={{ margin: 0 }}>
          {loading ? 'Loading scan history...' : `${scans.length} scan(s) found.`}
        </p>
      </section>

      <section className="card" aria-label="Scan history list">
        {!loading && scans.length === 0 ? (
          <p className="field-hint" style={{ margin: 0 }}>
            No scans yet. Start your first scan.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table responsive-table">
              <thead>
                <tr>
                  <th scope="col">
                    <button type="button" className="sort-btn" onClick={() => toggleSort('target')}>
                      Target{sortIndicator('target')}
                    </button>
                  </th>
                  <th scope="col">
                    <button type="button" className="sort-btn" onClick={() => toggleSort('type')}>
                      Type{sortIndicator('type')}
                    </button>
                  </th>
                  <th scope="col">
                    <button type="button" className="sort-btn" onClick={() => toggleSort('created_at')}>
                      Date{sortIndicator('created_at')}
                    </button>
                  </th>
                  <th scope="col">Tester</th>
                  <th scope="col">Issue count</th>
                  <th scope="col">
                    <button type="button" className="sort-btn" onClick={() => toggleSort('status')}>
                      Status{sortIndicator('status')}
                    </button>
                  </th>
                  <th scope="col">Compare</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {scans.map((scan) => (
                  <tr key={scan.id}>
                    <td data-label="Target" style={{ maxWidth: 280, overflowWrap: 'anywhere' }}>
                      <Link to={`/scans/${encodeURIComponent(scan.id)}`} style={{ fontWeight: 600 }}>
                        {scan.target}
                      </Link>
                    </td>
                    <td data-label="Type">{scan.type === 'web' ? 'Web' : 'PDF'}</td>
                    <td data-label="Date">{new Date(scan.createdAt).toLocaleString()}</td>
                    <td data-label="Tester">{scan.createdByName}</td>
                    <td data-label="Issue count">
                      {scan.summary ? scan.summary.totalIssues : '—'}
                    </td>
                    <td data-label="Status">
                      <ScanStatusBadge status={scan.status} />
                    </td>
                    <td data-label="Compare">
                      {scan.status === 'completed' ? (
                        <input
                          type="checkbox"
                          aria-label={`Select ${scan.target} for comparison`}
                          checked={compareIds.includes(scan.id)}
                          onChange={() => toggleCompareId(scan.id)}
                        />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td data-label="Actions">
                      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                        <Link
                          className="btn btn-secondary btn-sm"
                          to={`/scans/${encodeURIComponent(scan.id)}`}
                        >
                          Open report
                        </Link>
                        {(user.role === 'administrator' || scan.createdBy === user.id) && (
                          <button
                            type="button"
                            className="btn btn-danger-outline btn-sm"
                            onClick={() => setConfirmDelete(scan)}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {confirmDelete && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-scan-title"
        >
          <div className="modal-panel stack-16" style={{ maxWidth: 480 }}>
            <h2 id="confirm-delete-scan-title" style={{ margin: 0, fontSize: 18 }}>
              Delete scan?
            </h2>
            <p style={{ margin: 0 }}>
              This permanently removes the scan report and screenshots for{' '}
              <strong>{confirmDelete.target}</strong>.
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmDelete(null)}
              >
                Keep scan
              </button>
              <button
                type="button"
                className="btn btn-danger-outline"
                onClick={() => void handleDeleteConfirmed()}
              >
                Delete scan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
