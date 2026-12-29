import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { SeverityBadge } from '../components/StatusBadge';
import type { IssueRecord, ScanCompareResult, ScanRecord } from '../types';

export function ComparePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [completedScans, setCompletedScans] = useState<ScanRecord[]>([]);
  const [baselineId, setBaselineId] = useState(searchParams.get('baseline') || '');
  const [targetId, setTargetId] = useState(searchParams.get('target') || '');
  const [result, setResult] = useState<ScanCompareResult | null>(null);
  const [activeTab, setActiveTab] = useState<'new' | 'fixed' | 'remaining'>('new');
  const [loadingList, setLoadingList] = useState(true);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listScans({ limit: 200, status: 'completed' })
      .then((res) => {
        setCompletedScans(res.scans);
        if (!baselineId && res.scans.length >= 2) {
          setBaselineId(res.scans[1].id);
        }
        if (!targetId && res.scans.length >= 1) {
          setTargetId(res.scans[0].id);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load completed scans.');
      })
      .finally(() => setLoadingList(false));
  }, []);

  const runComparison = async (base: string, target: string) => {
    if (!base || !target) {
      setError('Select both a baseline scan and a target scan to compare.');
      return;
    }
    setComparing(true);
    setError(null);
    try {
      const data = await api.compareScans(base, target);
      setResult(data);
      setSearchParams({ baseline: base, target });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed.');
    } finally {
      setComparing(false);
    }
  };

  useEffect(() => {
    const paramBase = searchParams.get('baseline');
    const paramTarget = searchParams.get('target');
    if (paramBase && paramTarget && !result && !comparing) {
      void runComparison(paramBase, paramTarget);
    }
  }, [searchParams]);

  const activeList: IssueRecord[] = !result
    ? []
    : activeTab === 'new'
      ? result.newIssues
      : activeTab === 'fixed'
        ? result.fixedIssues
        : result.remainingIssues;

  return (
    <div className="stack-24">
      <div>
        <h1 className="page-title">Compare scans</h1>
        <p className="page-subtitle">
          Compare a baseline scan with a newer scan to see new, fixed, and remaining issues.
        </p>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      <section className="card stack-16" aria-label="Select scans to compare">
        {loadingList ? (
          <p className="field-hint" style={{ margin: 0 }}>
            Loading completed scans...
          </p>
        ) : completedScans.length < 2 ? (
          <p className="field-hint" style={{ margin: 0 }}>
            Run at least two completed scans before comparing results.{' '}
            <Link to="/">Start a scan</Link>
          </p>
        ) : (
          <div className="form-grid">
            <div className="field">
              <label htmlFor="baseline-select">Baseline scan (before)</label>
              <select
                id="baseline-select"
                className="select"
                value={baselineId}
                onChange={(e) => setBaselineId(e.target.value)}
              >
                <option value="">Select baseline scan...</option>
                {completedScans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.target} ({new Date(s.createdAt).toLocaleString()})
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="target-select">Target scan (after)</label>
              <select
                id="target-select"
                className="select"
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
              >
                <option value="">Select target scan...</option>
                {completedScans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.target} ({new Date(s.createdAt).toLocaleString()})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={comparing || !baselineId || !targetId}
                onClick={() => void runComparison(baselineId, targetId)}
              >
                {comparing ? 'Comparing...' : 'Compare scans'}
              </button>
            </div>
          </div>
        )}
      </section>

      {result && (
        <>
          {result.baselineScan.type !== result.targetScan.type && (
            <div className="alert alert-warning" role="note">
              You are comparing a {result.baselineScan.type.toUpperCase()} scan against a{' '}
              {result.targetScan.type.toUpperCase()} scan.
            </div>
          )}

          <div className="summary-row" role="status" aria-live="polite">
            <div className="summary-card">
              <div className="summary-card-label">New issues</div>
              <div className="summary-card-value" style={{ color: 'var(--sev-critical)' }}>
                {result.counts.newCount}
              </div>
            </div>
            <div className="summary-card">
              <div className="summary-card-label">Fixed issues</div>
              <div className="summary-card-value" style={{ color: 'var(--ok-color)' }}>
                {result.counts.fixedCount}
              </div>
            </div>
            <div className="summary-card">
              <div className="summary-card-label">Remaining issues</div>
              <div className="summary-card-value">{result.counts.remainingCount}</div>
            </div>
            {result.scoreDelta !== null && (
              <div className="summary-card">
                <div className="summary-card-label">Score change</div>
                <div className="summary-card-value">
                  {result.scoreDelta > 0 ? `+${result.scoreDelta}` : result.scoreDelta}
                </div>
              </div>
            )}
          </div>

          <section className="card stack-16" aria-label="Comparison details">
            <div className="tablist" role="tablist" aria-label="Issue change category">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'new'}
                className="tab-btn"
                onClick={() => setActiveTab('new')}
              >
                New ({result.counts.newCount})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'fixed'}
                className="tab-btn"
                onClick={() => setActiveTab('fixed')}
              >
                Fixed ({result.counts.fixedCount})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'remaining'}
                className="tab-btn"
                onClick={() => setActiveTab('remaining')}
              >
                Remaining ({result.counts.remainingCount})
              </button>
            </div>

            {activeList.length === 0 ? (
              <p className="field-hint" style={{ margin: 0 }}>
                No {activeTab} issues between these two scans. False positives are excluded from comparisons.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table responsive-table">
                  <thead>
                    <tr>
                      <th scope="col">Severity</th>
                      <th scope="col">Rule &amp; Title</th>
                      <th scope="col">Standard</th>
                      <th scope="col">Location</th>
                      <th scope="col">Report</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeList.map((issue) => {
                      const scanLinkId =
                        activeTab === 'fixed' ? result.baselineScan.id : result.targetScan.id;
                      return (
                        <tr key={issue.id}>
                          <td data-label="Severity">
                            <SeverityBadge severity={issue.severity} />
                          </td>
                          <td data-label="Rule">
                            <div style={{ fontWeight: 600 }}>{issue.title}</div>
                            <div className="field-hint">
                              <code>{issue.ruleId}</code> · Issue #{issue.issueNumber}
                            </div>
                          </td>
                          <td data-label="Standard">{issue.standardRef}</td>
                          <td data-label="Location" style={{ maxWidth: 260, overflowWrap: 'anywhere' }}>
                            <code>
                              {issue.selector ||
                                (issue.pageNumber
                                  ? `Page ${issue.pageNumber}: ${issue.objectContext || ''}`
                                  : issue.objectContext || 'Document')}
                            </code>
                          </td>
                          <td data-label="Report">
                            <Link
                              to={`/scans/${encodeURIComponent(scanLinkId)}`}
                              className="btn btn-secondary btn-sm"
                            >
                              Open scan
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
