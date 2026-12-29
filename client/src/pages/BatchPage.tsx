import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { ScanStatusBadge } from '../components/StatusBadge';
import type { ScanBatchRecord, ScanRecord } from '../types';

export function BatchPage() {
  const { batchId } = useParams<{ batchId: string }>();
  const [batch, setBatch] = useState<ScanBatchRecord | null>(null);
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const loadBatch = useCallback(async () => {
    if (!batchId) return;
    try {
      const data = await api.getBatch(batchId);
      setBatch(data.batch);
      setScans(data.scans);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load batch.');
    } finally {
      setLoading(false);
    }
  }, [batchId]);

  useEffect(() => {
    void loadBatch();
  }, [loadBatch]);

  useEffect(() => {
    const hasPending = scans.some((s) => s.status === 'queued' || s.status === 'running');
    if (!hasPending) return;
    const timer = window.setInterval(() => void loadBatch(), 2000);
    return () => window.clearInterval(timer);
  }, [scans, loadBatch]);

  const handleCancelBatch = async () => {
    if (!batch) return;
    setCancelling(true);
    try {
      const res = await api.cancelBatch(batch.id);
      setScans(res.scans);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel batch.');
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="card" role="status" aria-live="polite">
        Loading multi-page batch...
      </div>
    );
  }

  if (error || !batch) {
    return (
      <div className="stack-16">
        <div className="alert alert-error" role="alert">
          {error || 'Batch not found.'}
        </div>
        <Link to="/" className="btn btn-secondary" style={{ width: 'fit-content' }}>
          Back to New scan
        </Link>
      </div>
    );
  }

  const completedCount = scans.filter((s) => s.status === 'completed').length;
  const pendingCount = scans.filter((s) => s.status === 'queued' || s.status === 'running').length;
  const failedCount = scans.filter((s) => s.status === 'failed' || s.status === 'cancelled').length;
  const totalIssues = scans.reduce((acc, s) => acc + (s.summary?.totalIssues ?? 0), 0);

  return (
    <div className="stack-24">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <h1 className="page-title">{batch.name}</h1>
          <p className="field-hint" style={{ margin: 0 }}>
            Multi-URL batch · {batch.totalUrls} page(s) · {batch.standard.toUpperCase()} · Started{' '}
            {new Date(batch.createdAt).toLocaleString()}
          </p>
        </div>

        {pendingCount > 0 ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={cancelling}
            onClick={() => void handleCancelBatch()}
          >
            {cancelling ? 'Cancelling...' : 'Cancel remaining'}
          </button>
        ) : (
          <Link to="/" className="btn btn-primary">
            New scan
          </Link>
        )}
      </div>

      <div className="summary-row" role="status" aria-live="polite">
        <div className="summary-card">
          <div className="summary-card-label">Total URLs</div>
          <div className="summary-card-value">{batch.totalUrls}</div>
        </div>
        <div className="summary-card">
          <div className="summary-card-label">Completed</div>
          <div className="summary-card-value">{completedCount}</div>
        </div>
        <div className="summary-card">
          <div className="summary-card-label">Queued / Running</div>
          <div className="summary-card-value">{pendingCount}</div>
        </div>
        <div className="summary-card">
          <div className="summary-card-label">Failed / Cancelled</div>
          <div className="summary-card-value">{failedCount}</div>
        </div>
        <div className="summary-card">
          <div className="summary-card-label">Total issues</div>
          <div className="summary-card-value">{totalIssues}</div>
        </div>
      </div>

      <section className="card" aria-label="Batch URL results">
        <div className="table-wrap">
          <table className="data-table responsive-table">
            <thead>
              <tr>
                <th scope="col">Page URL</th>
                <th scope="col">Status</th>
                <th scope="col">Score</th>
                <th scope="col">Issues</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {scans.map((scan) => (
                <tr key={scan.id}>
                  <td data-label="Page URL" style={{ maxWidth: 360, overflowWrap: 'anywhere' }}>
                    <Link to={`/scans/${encodeURIComponent(scan.id)}`} style={{ fontWeight: 600 }}>
                      {scan.target}
                    </Link>
                    {scan.failureReason && (
                      <div className="field-error" style={{ marginTop: 4 }}>
                        {scan.failureReason}
                      </div>
                    )}
                  </td>
                  <td data-label="Status">
                    <ScanStatusBadge status={scan.status} />
                  </td>
                  <td data-label="Score">
                    {scan.automatedScore !== null ? `${scan.automatedScore}/100` : '—'}
                  </td>
                  <td data-label="Issues">
                    {scan.summary ? scan.summary.totalIssues : '—'}
                  </td>
                  <td data-label="Action">
                    <Link
                      to={`/scans/${encodeURIComponent(scan.id)}`}
                      className="btn btn-secondary btn-sm"
                    >
                      Open report
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
