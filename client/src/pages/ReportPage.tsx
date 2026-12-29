import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { ScoreRing } from '../components/ScoreRing';
import { ScreenReaderPreview } from '../components/ScreenReaderPreview';
import { ScreenshotModal } from '../components/ScreenshotModal';
import { ReviewStatusBadge, ScanStatusBadge, SeverityBadge } from '../components/StatusBadge';
import type {
  IssueCategory,
  IssueRecord,
  IssueSeverity,
  ReviewStatus,
  ScanRecord,
  ScanStep,
} from '../types';

interface RuleGroup {
  key: string;
  ruleId: string;
  category: IssueCategory;
  title: string;
  severity: IssueSeverity;
  standardRef: string;
  isCustomRule: boolean;
  instances: IssueRecord[];
}

const PROGRESS_STEPS: Array<{ key: ScanStep; label: string }> = [
  { key: 'queued', label: '1. Queued' },
  { key: 'loading', label: '2. Loading' },
  { key: 'checking', label: '3. Checking' },
  { key: 'capturing_screenshots', label: '4. Capturing screenshots' },
];

export function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const [scan, setScan] = useState<ScanRecord | null>(null);
  const [issues, setIssues] = useState<IssueRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // Filters
  const [severityFilter, setSeverityFilter] = useState<'all' | IssueSeverity>('all');
  const [ruleFilter, setRuleFilter] = useState<string>('all');
  const [reviewFilter, setReviewFilter] = useState<'all' | ReviewStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Two-panel selection state (focus stays in left list on selection)
  const [selectedRuleKey, setSelectedRuleKey] = useState<string | null>(null);
  const [instanceIndex, setInstanceIndex] = useState(0);
  const listButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Detail controls state
  const [notes, setNotes] = useState('');
  const [savingReview, setSavingReview] = useState(false);
  const [creatingJira, setCreatingJira] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  // Zoom modal
  const [modalImage, setModalImage] = useState<{
    src: string;
    alt: string;
    title: string;
  } | null>(null);

  // Active report tab (Issues vs Screen reader preview)
  const [reportView, setReportView] = useState<'issues' | 'screen_reader'>('issues');

  // Bulk Jira selection (F11)
  const [selectedForJira, setSelectedForJira] = useState<string[]>([]);
  const [bulkJiraRunning, setBulkJiraRunning] = useState(false);
  const [bulkJiraNotice, setBulkJiraNotice] = useState<string | null>(null);

  const fetchReport = useCallback(async () => {
    if (!id) return;
    try {
      const data = await api.getScan(id);
      setScan(data.scan);
      setIssues(data.issues);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load scan report.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void fetchReport();
  }, [fetchReport]);

  useEffect(() => {
    if (!scan || (scan.status !== 'queued' && scan.status !== 'running')) return;
    const timer = window.setInterval(() => void fetchReport(), 1800);
    return () => window.clearInterval(timer);
  }, [scan, fetchReport]);

  const distinctRules = useMemo(() => {
    const map = new Map<string, string>();
    for (const issue of issues) {
      if (!map.has(issue.ruleId)) map.set(issue.ruleId, issue.title);
    }
    return Array.from(map.entries());
  }, [issues]);

  const filteredIssues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return issues.filter((issue) => {
      if (severityFilter !== 'all' && issue.severity !== severityFilter) return false;
      if (ruleFilter !== 'all' && issue.ruleId !== ruleFilter) return false;
      if (reviewFilter !== 'all' && issue.reviewStatus !== reviewFilter) return false;
      if (q) {
        const hay = `${issue.ruleId} ${issue.title} ${issue.description} ${issue.standardRef} ${
          issue.selector || ''
        } ${issue.objectContext || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [issues, severityFilter, ruleFilter, reviewFilter, searchQuery]);

  const ruleGroups = useMemo<RuleGroup[]>(() => {
    const map = new Map<string, RuleGroup>();
    for (const issue of filteredIssues) {
      const key = `${issue.category}:${issue.ruleId}`;
      const existing = map.get(key);
      if (existing) {
        existing.instances.push(issue);
      } else {
        map.set(key, {
          key,
          ruleId: issue.ruleId,
          category: issue.category,
          title: issue.title,
          severity: issue.severity,
          standardRef: issue.standardRef,
          isCustomRule: issue.isCustomRule,
          instances: [issue],
        });
      }
    }
    return Array.from(map.values());
  }, [filteredIssues]);

  const selectedGroup = useMemo(() => {
    if (ruleGroups.length === 0) return null;
    return ruleGroups.find((g) => g.key === selectedRuleKey) || ruleGroups[0];
  }, [ruleGroups, selectedRuleKey]);

  const safeInstanceIndex = selectedGroup
    ? Math.min(instanceIndex, Math.max(0, selectedGroup.instances.length - 1))
    : 0;
  const activeIssue = selectedGroup ? selectedGroup.instances[safeInstanceIndex] : null;

  useEffect(() => {
    if (activeIssue) {
      setNotes(activeIssue.testerNotes);
      setActionMessage(null);
      setActionError(null);
      setCopiedLabel(null);
    }
  }, [activeIssue?.id, activeIssue?.testerNotes]);

  const handleCancelScan = async () => {
    if (!scan) return;
    setCancelling(true);
    try {
      const res = await api.cancelScan(scan.id);
      setScan(res.scan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel scan.');
    } finally {
      setCancelling(false);
    }
  };

  const handleListKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (ruleGroups.length === 0) return;
    const currentIdx = ruleGroups.findIndex((g) => g.key === selectedGroup?.key);
    let nextIdx = currentIdx;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      nextIdx = currentIdx < ruleGroups.length - 1 ? currentIdx + 1 : 0;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      nextIdx = currentIdx > 0 ? currentIdx - 1 : ruleGroups.length - 1;
    } else {
      return;
    }
    setSelectedRuleKey(ruleGroups[nextIdx].key);
    setInstanceIndex(0);
    listButtonRefs.current[nextIdx]?.focus();
  };

  const handleReviewChange = async (nextStatus: ReviewStatus) => {
    if (!activeIssue) return;
    setSavingReview(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await api.reviewIssue(activeIssue.id, {
        reviewStatus: nextStatus,
        testerNotes: notes,
      });
      setIssues((prev) => prev.map((item) => (item.id === activeIssue.id ? res.issue : item)));
      if (res.summary) {
        setScan((prev) =>
          prev
            ? {
                ...prev,
                summary: res.summary,
                automatedScore:
                  res.automatedScore !== undefined ? res.automatedScore : prev.automatedScore,
              }
            : prev
        );
      }
      setActionMessage(
        nextStatus === 'false_positive'
          ? 'Marked as false positive (excluded from exports).'
          : nextStatus === 'valid'
            ? 'Marked as valid.'
            : 'Reset to unreviewed.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update review status.');
    } finally {
      setSavingReview(false);
    }
  };

  const handleSaveNotes = async () => {
    if (!activeIssue) return;
    setSavingReview(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await api.reviewIssue(activeIssue.id, { testerNotes: notes });
      setIssues((prev) => prev.map((item) => (item.id === activeIssue.id ? res.issue : item)));
      setActionMessage('Notes saved.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save notes.');
    } finally {
      setSavingReview(false);
    }
  };

  const handleCreateJira = async () => {
    if (!activeIssue) return;
    setCreatingJira(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await api.createJiraDefect(activeIssue.id);
      setIssues((prev) => prev.map((item) => (item.id === activeIssue.id ? res.issue : item)));
      setActionMessage(`Created Jira defect ${res.jiraIssueKey}.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to create Jira defect.');
    } finally {
      setCreatingJira(false);
    }
  };

  const toggleJiraSelection = (issueId: string) => {
    setSelectedForJira((prev) =>
      prev.includes(issueId) ? prev.filter((idItem) => idItem !== issueId) : [...prev, issueId]
    );
  };

  const handleBulkJira = async () => {
    if (selectedForJira.length === 0) return;
    setBulkJiraRunning(true);
    setBulkJiraNotice(null);
    setActionError(null);
    try {
      const res = await api.bulkCreateJiraDefects(selectedForJira);
      const updatedMap = new Map(res.created.map((c) => [c.issueId, c.issue]));
      setIssues((prev) => prev.map((item) => updatedMap.get(item.id) || item));
      setSelectedForJira([]);
      setBulkJiraNotice(
        `Created ${res.created.length} Jira defect(s)${
          res.skipped.length > 0 ? ` (${res.skipped.length} skipped)` : ''
        }.`
      );
    } catch (err) {
      setBulkJiraNotice(err instanceof Error ? err.message : 'Bulk Jira creation failed.');
    } finally {
      setBulkJiraRunning(false);
    }
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLabel(`${label} copied.`);
    } catch {
      setCopiedLabel('Copy failed. Select and copy manually.');
    }
  };

  if (loading) {
    return (
      <div className="card" role="status" aria-live="polite">
        Loading scan...
      </div>
    );
  }

  if (error || !scan) {
    return (
      <div className="stack-16">
        <div className="alert alert-error" role="alert">
          {error || 'Scan not found.'}
        </div>
        <Link to="/" className="btn btn-secondary" style={{ width: 'fit-content' }}>
          Back to New scan
        </Link>
      </div>
    );
  }

  // Screen 3: Scan Progress
  if (scan.status === 'queued' || scan.status === 'running') {
    const activeStepIdx = PROGRESS_STEPS.findIndex((s) => s.key === scan.progressStep);
    const resolvedIdx = activeStepIdx === -1 ? 0 : activeStepIdx;
    const currentStepLabel = PROGRESS_STEPS[resolvedIdx]?.label || 'Queued';

    return (
      <div className="centered-card-container stack-24">
        <div>
          <h1 className="page-title" style={{ overflowWrap: 'anywhere' }}>
            Scanning {scan.target}
          </h1>
          <p className="page-subtitle">
            {scan.type === 'web' ? 'Web page' : 'PDF file'} · {scan.standard.toUpperCase()} · You can leave this page and return later from History.
          </p>
        </div>

        <section className="card stack-24" aria-label="Scan progress">
          <div role="status" aria-live="polite" style={{ fontWeight: 600 }}>
            Current step: {currentStepLabel}
          </div>

          <ol className="steps-list">
            {PROGRESS_STEPS.map((step, idx) => {
              const cls =
                idx < resolvedIdx ? 'step-item done' : idx === resolvedIdx ? 'step-item active' : 'step-item';
              return (
                <li key={step.key} className={cls} aria-current={idx === resolvedIdx ? 'step' : undefined}>
                  {step.label}
                </li>
              );
            })}
          </ol>

          <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={cancelling}
              onClick={() => void handleCancelScan()}
            >
              {cancelling ? 'Cancelling...' : 'Cancel scan'}
            </button>
            <Link to="/history" style={{ fontSize: 14 }}>
              Go to History
            </Link>
          </div>
        </section>
      </div>
    );
  }

  // Failed or Cancelled state
  if (scan.status === 'failed' || scan.status === 'cancelled') {
    return (
      <div className="centered-card-container stack-24">
        <div>
          <h1 className="page-title" style={{ overflowWrap: 'anywhere' }}>
            {scan.target}
          </h1>
          <div style={{ marginTop: 8 }}>
            <ScanStatusBadge status={scan.status} />
          </div>
        </div>

        <div className="alert alert-error" role="alert">
          <strong>{scan.status === 'cancelled' ? 'Scan cancelled:' : 'Scan failed:'}</strong>{' '}
          {scan.failureReason || 'The scan could not be completed. Check the target and try again.'}
        </div>

        <div>
          <Link to="/" className="btn btn-primary">
            Start a new scan
          </Link>
        </div>
      </div>
    );
  }

  const summary = scan.summary;

  // Screen 4 & 5: Results + Issue Detail
  return (
    <div className="stack-24">
      {/* Results Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1 1 420px' }}>
          <h1 className="page-title" style={{ overflowWrap: 'anywhere' }}>
            {scan.target}
          </h1>
          <p className="field-hint" style={{ margin: 0 }}>
            {new Date(scan.completedAt || scan.createdAt).toLocaleString()} ·{' '}
            <strong>{scan.standard.toUpperCase()}</strong> · Tester: {scan.createdByName} · Engine:{' '}
            {scan.engineName} ({scan.engineVersion})
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {scan.batchId && (
            <Link
              to={`/batches/${encodeURIComponent(scan.batchId)}`}
              className="btn btn-secondary"
            >
              Back to batch
            </Link>
          )}
          <Link
            to={`/compare?baseline=${encodeURIComponent(scan.id)}`}
            className="btn btn-secondary"
          >
            Compare
          </Link>
          <div className="user-menu-wrap">
            <button
              type="button"
              className="btn btn-primary"
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              onClick={() => setExportMenuOpen((prev) => !prev)}
            >
              Export report ▾
            </button>
            {exportMenuOpen && (
              <div className="user-menu-dropdown" role="menu" aria-label="Export options">
                <a
                  role="menuitem"
                  className="user-menu-item"
                  href={`/api/scans/${encodeURIComponent(scan.id)}/export/html`}
                  download
                  onClick={() => setExportMenuOpen(false)}
                >
                  Export HTML report
                </a>
                <a
                  role="menuitem"
                  className="user-menu-item"
                  href={`/api/scans/${encodeURIComponent(scan.id)}/export/csv`}
                  download
                  onClick={() => setExportMenuOpen(false)}
                >
                  Export CSV
                </a>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      {summary && (
        <section aria-label="Scan summary" className="stack-16">
          <div className="summary-row">
            {scan.type === 'web' && scan.automatedScore !== null && (
              <ScoreRing score={scan.automatedScore} />
            )}
            <div className="summary-card">
              <SeverityBadge severity="critical" />
              <div className="summary-card-value">{summary.bySeverity.critical}</div>
            </div>
            <div className="summary-card">
              <SeverityBadge severity="serious" />
              <div className="summary-card-value">{summary.bySeverity.serious}</div>
            </div>
            <div className="summary-card">
              <SeverityBadge severity="moderate" />
              <div className="summary-card-value">{summary.bySeverity.moderate}</div>
            </div>
            <div className="summary-card">
              <SeverityBadge severity="minor" />
              <div className="summary-card-value">{summary.bySeverity.minor}</div>
            </div>
            <div className="summary-card">
              <div className="summary-card-label">Needs review</div>
              <div className="summary-card-value">{summary.needsReviewCount}</div>
            </div>
            <div className="summary-card">
              <div className="summary-card-label">Document-level</div>
              <div className="summary-card-value">{summary.documentLevelCount}</div>
            </div>
          </div>

          <div className="alert alert-warning" role="note">
            Automated checks cannot certify WCAG or PDF/UA conformance. Manual keyboard, screen reader, and reading-order testing is still needed.
            {summary.falsePositiveCount > 0 &&
              ` ${summary.falsePositiveCount} false positive(s) are excluded from severity counts and exports.`}
          </div>
        </section>
      )}

      {/* Web scan view switcher: Issues vs Screen Reader Preview */}
      {scan.type === 'web' && scan.screenReaderTrace && (
        <div className="tablist" role="tablist" aria-label="Report view">
          <button
            type="button"
            role="tab"
            aria-selected={reportView === 'issues'}
            className="tab-btn"
            onClick={() => setReportView('issues')}
          >
            Issues ({issues.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reportView === 'screen_reader'}
            className="tab-btn"
            onClick={() => setReportView('screen_reader')}
          >
            Screen reader preview ({scan.screenReaderTrace.steps.length} steps)
          </button>
        </div>
      )}

      {reportView === 'screen_reader' && scan.screenReaderTrace ? (
        <ScreenReaderPreview trace={scan.screenReaderTrace} />
      ) : (
      <>
      {/* No issues state */}
      {issues.length === 0 ? (
        <div className="card stack-8">
          <h2 style={{ margin: 0, fontSize: 18 }}>No automated issues found</h2>
          <p style={{ margin: 0 }}>
            Automated checks did not detect violations, but manual testing is still needed before claiming conformance.
          </p>
        </div>
      ) : (
        <>
          {/* Filters */}
          <section className="card stack-16" aria-label="Filter issues">
            <div className="form-grid">
              <div className="field">
                <label htmlFor="filter-severity">Severity</label>
                <select
                  id="filter-severity"
                  className="select"
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value as 'all' | IssueSeverity)}
                >
                  <option value="all">All severities</option>
                  <option value="critical">Critical</option>
                  <option value="serious">Serious</option>
                  <option value="moderate">Moderate</option>
                  <option value="minor">Minor</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="filter-rule">Rule</label>
                <select
                  id="filter-rule"
                  className="select"
                  value={ruleFilter}
                  onChange={(e) => setRuleFilter(e.target.value)}
                >
                  <option value="all">All rules ({distinctRules.length})</option>
                  {distinctRules.map(([rId, rTitle]) => (
                    <option key={rId} value={rId}>
                      {rId} — {rTitle.slice(0, 48)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="filter-review">Review status</label>
                <select
                  id="filter-review"
                  className="select"
                  value={reviewFilter}
                  onChange={(e) => setReviewFilter(e.target.value as 'all' | ReviewStatus)}
                >
                  <option value="all">All review statuses</option>
                  <option value="unreviewed">Unreviewed</option>
                  <option value="valid">Valid</option>
                  <option value="false_positive">False positive</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="filter-search">Search</label>
                <input
                  id="filter-search"
                  type="search"
                  className="input"
                  placeholder="Rule, selector, or context..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div className="field-hint" role="status" aria-live="polite">
                Showing {ruleGroups.length} rule group(s) ({filteredIssues.length} matching instance(s)).
              </div>

              {selectedForJira.length > 0 && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={bulkJiraRunning}
                    onClick={() => void handleBulkJira()}
                  >
                    {bulkJiraRunning
                      ? 'Creating Jira defects...'
                      : `Create Jira defects for ${selectedForJira.length} selected`}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedForJira([])}
                  >
                    Clear selection
                  </button>
                </div>
              )}
            </div>

            {bulkJiraNotice && (
              <div className="alert alert-info" role="status" aria-live="polite">
                {bulkJiraNotice}
              </div>
            )}
          </section>

          {ruleGroups.length === 0 ? (
            <div className="card">
              <p style={{ margin: 0 }}>No issues match the current filters. Clear a filter to view results.</p>
            </div>
          ) : (
            <div className="results-split">
              {/* Left panel (1/3): Issues grouped by rule */}
              <div className="rule-list-panel">
                <div className="rule-list-header" id="rule-list-label">
                  Issues by rule ({ruleGroups.length})
                </div>
                <ul
                  role="listbox"
                  aria-labelledby="rule-list-label"
                  className="rule-listbox"
                  onKeyDown={handleListKeyDown}
                >
                  {ruleGroups.map((group, idx) => {
                    const isSelected = selectedGroup?.key === group.key;
                    const categoryTag =
                      group.category === 'needs_review'
                        ? 'Needs review'
                        : group.category === 'document_level'
                          ? 'Document-level'
                          : null;
                    return (
                      <li key={group.key} role="presentation">
                        <button
                          ref={(el) => {
                            listButtonRefs.current[idx] = el;
                          }}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className="rule-list-item-btn"
                          onClick={() => {
                            setSelectedRuleKey(group.key);
                            setInstanceIndex(0);
                          }}
                        >
                          <span style={{ fontWeight: 600, fontSize: 15 }}>{group.title}</span>
                          <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                            <SeverityBadge severity={group.severity} />
                            <span className="status-badge">
                              {group.instances.length}{' '}
                              {group.instances.length === 1 ? 'instance' : 'instances'}
                            </span>
                            {categoryTag && <span className="status-badge">{categoryTag}</span>}
                            {group.isCustomRule && <span className="status-badge">Custom</span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Right panel (2/3): Issue detail in exact spec order */}
              {selectedGroup && activeIssue && (
                <section
                  className="detail-panel stack-24"
                  aria-label="Selected issue detail"
                >
                  {/* 1. Rule title, severity and WCAG criterion or PDF/UA clause */}
                  <div className="stack-8">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                      <h2 style={{ margin: 0, fontSize: 20 }}>{selectedGroup.title}</h2>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <SeverityBadge severity={activeIssue.severity} />
                        <ReviewStatusBadge status={activeIssue.reviewStatus} />
                        <label
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14, cursor: 'pointer' }}
                        >
                          <input
                            type="checkbox"
                            checked={selectedForJira.includes(activeIssue.id)}
                            disabled={
                              activeIssue.reviewStatus === 'false_positive' ||
                              Boolean(activeIssue.jiraIssueKey)
                            }
                            onChange={() => toggleJiraSelection(activeIssue.id)}
                          />
                          Select for Jira
                        </label>
                      </div>
                    </div>
                    <p className="field-hint" style={{ margin: 0 }}>
                      <strong>{activeIssue.standardRef}</strong> · Rule ID: <code>{activeIssue.ruleId}</code>
                      {activeIssue.isCustomRule ? ' · Custom rule' : ''} · Issue #{activeIssue.issueNumber}
                    </p>
                  </div>

                  {/* 2. Annotated screenshot with Zoom + Previous/Next instance buttons */}
                  <div className="stack-8">
                    {selectedGroup.instances.length > 1 && (
                      <div className="instance-controls">
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() =>
                              setInstanceIndex((prev) =>
                                prev <= 0 ? selectedGroup.instances.length - 1 : prev - 1
                              )
                            }
                          >
                            &larr; Previous
                          </button>
                          <span aria-live="polite" style={{ fontSize: 14, fontWeight: 600 }}>
                            Instance {safeInstanceIndex + 1} of {selectedGroup.instances.length} (Issue #
                            {activeIssue.issueNumber})
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() =>
                              setInstanceIndex((prev) =>
                                prev >= selectedGroup.instances.length - 1 ? 0 : prev + 1
                              )
                            }
                          >
                            Next &rarr;
                          </button>
                        </div>

                        {activeIssue.screenshotUrl && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() =>
                              setModalImage({
                                src: activeIssue.screenshotUrl!,
                                alt:
                                  activeIssue.screenshotAlt ||
                                  `Annotated screenshot for issue #${activeIssue.issueNumber}`,
                                title: `Issue #${activeIssue.issueNumber}: ${activeIssue.title}`,
                              })
                            }
                          >
                            Zoom screenshot
                          </button>
                        )}
                      </div>
                    )}

                    {activeIssue.screenshotUrl && (
                      <div className="stack-8">
                        <div className="screenshot-frame">
                          <img
                            src={activeIssue.screenshotUrl}
                            alt={
                              activeIssue.screenshotAlt ||
                              `Annotated screenshot for issue #${activeIssue.issueNumber}`
                            }
                          />
                        </div>
                        {selectedGroup.instances.length === 1 && (
                          <div>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() =>
                                setModalImage({
                                  src: activeIssue.screenshotUrl!,
                                  alt:
                                    activeIssue.screenshotAlt ||
                                    `Annotated screenshot for issue #${activeIssue.issueNumber}`,
                                  title: `Issue #${activeIssue.issueNumber}: ${activeIssue.title}`,
                                })
                              }
                            >
                              Zoom screenshot
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 3. What is wrong and how to fix it */}
                  <div className="stack-8">
                    <h3 style={{ margin: 0, fontSize: 16 }}>What is wrong and how to fix it</h3>
                    <p style={{ margin: 0 }}>{activeIssue.description}</p>
                    <p style={{ margin: 0 }}>
                      <strong>How to fix:</strong> {activeIssue.remediation}
                    </p>
                    {activeIssue.helpUrl && (
                      <p style={{ margin: 0 }}>
                        <a href={activeIssue.helpUrl} target="_blank" rel="noopener noreferrer">
                          View standard reference documentation
                        </a>
                      </p>
                    )}
                  </div>

                  {/* 4. Selector & HTML snippet with Copy, or PDF page & object context */}
                  <div className="stack-8">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <h3 style={{ margin: 0, fontSize: 16 }}>
                        {scan.type === 'web' ? 'Selector and HTML snippet' : 'PDF location and object context'}
                      </h3>
                      {scan.type === 'web' && (
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() =>
                              void handleCopy(activeIssue.selector || 'html', 'Selector')
                            }
                          >
                            Copy selector
                          </button>
                          {activeIssue.htmlSnippet && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() =>
                                void handleCopy(activeIssue.htmlSnippet!, 'HTML snippet')
                              }
                            >
                              Copy HTML
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {copiedLabel && (
                      <span className="field-hint" role="status" aria-live="polite">
                        {copiedLabel}
                      </span>
                    )}

                    {scan.type === 'web' ? (
                      <div className="stack-8">
                        <div>
                          <strong>Selector:</strong> <code>{activeIssue.selector || 'html'}</code>
                        </div>
                        {activeIssue.htmlSnippet && (
                          <pre className="code-block">
                            <code>{activeIssue.htmlSnippet}</code>
                          </pre>
                        )}
                      </div>
                    ) : (
                      <div className="stack-8">
                        <div>
                          <strong>Page:</strong>{' '}
                          {activeIssue.pageNumber
                            ? `Page ${activeIssue.pageNumber}`
                            : 'Document-level (no visible page box)'}
                        </div>
                        <div>
                          <strong>Object context:</strong>{' '}
                          <code>{activeIssue.objectContext || 'Document catalog'}</code>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 5. Valid & False positive choice, Notes field, and Create Jira defect */}
                  <div className="stack-16" style={{ borderTop: '1px solid var(--border-card)', paddingTop: 16 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      <span style={{ fontWeight: 600, fontSize: 14 }}>Review decision:</span>
                      <button
                        type="button"
                        className={`btn btn-sm ${
                          activeIssue.reviewStatus === 'valid' ? 'btn-selected-valid' : 'btn-secondary'
                        }`}
                        aria-pressed={activeIssue.reviewStatus === 'valid'}
                        disabled={savingReview}
                        onClick={() => void handleReviewChange('valid')}
                      >
                        Valid
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${
                          activeIssue.reviewStatus === 'false_positive'
                            ? 'btn-selected-fp'
                            : 'btn-secondary'
                        }`}
                        aria-pressed={activeIssue.reviewStatus === 'false_positive'}
                        disabled={savingReview}
                        onClick={() => void handleReviewChange('false_positive')}
                      >
                        False positive
                      </button>
                      {activeIssue.reviewStatus !== 'unreviewed' && (
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          disabled={savingReview}
                          onClick={() => void handleReviewChange('unreviewed')}
                        >
                          Reset
                        </button>
                      )}
                    </div>

                    <div className="field">
                      <label htmlFor={`issue-notes-${activeIssue.id}`}>Notes</label>
                      <textarea
                        id={`issue-notes-${activeIssue.id}`}
                        className="textarea"
                        value={notes}
                        placeholder="Add review notes or defect context..."
                        onChange={(e) => setNotes(e.target.value)}
                      />
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={savingReview}
                        onClick={() => void handleSaveNotes()}
                      >
                        Save notes
                      </button>

                      {activeIssue.jiraIssueKey && activeIssue.jiraIssueUrl ? (
                        <a
                          href={activeIssue.jiraIssueUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-secondary"
                        >
                          Jira: {activeIssue.jiraIssueKey}
                        </a>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={creatingJira}
                          onClick={() => void handleCreateJira()}
                        >
                          {creatingJira ? 'Creating Jira defect...' : 'Create Jira defect'}
                        </button>
                      )}
                    </div>

                    {actionMessage && (
                      <div className="alert alert-success" role="status" aria-live="polite">
                        {actionMessage}
                      </div>
                    )}
                    {actionError && (
                      <div className="alert alert-error" role="alert">
                        {actionError}
                      </div>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
        </>
      )}
      </>
      )}

      {modalImage && (
        <ScreenshotModal
          src={modalImage.src}
          alt={modalImage.alt}
          title={modalImage.title}
          onClose={() => setModalImage(null)}
        />
      )}
    </div>
  );
}
