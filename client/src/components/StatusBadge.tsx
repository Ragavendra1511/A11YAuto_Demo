import type { IssueSeverity, ReviewStatus, ScanStatus } from '../types';

export function SeverityIcon({ severity }: { severity: IssueSeverity }) {
  if (severity === 'critical') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
        <path d="M5.17 1.5h5.66L14.5 5.17v5.66L10.83 14.5H5.17L1.5 10.83V5.17L5.17 1.5zM8 4.2a.75.75 0 0 0-.75.75v3.5a.75.75 0 0 0 1.5 0v-3.5A.75.75 0 0 0 8 4.2zm0 6.1a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8z" />
      </svg>
    );
  }
  if (severity === 'serious') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
        <path d="M8 1.5L14.8 13.5H1.2L8 1.5zm0 4.2a.75.75 0 0 0-.75.75v2.8a.75.75 0 0 0 1.5 0v-2.8A.75.75 0 0 0 8 5.7zm0 5a.85.85 0 1 0 0 1.7.85.85 0 0 0 0-1.7z" />
      </svg>
    );
  }
  if (severity === 'moderate') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
        <path d="M8 1.2L14.8 8 8 14.8 1.2 8 8 1.2zM7.25 4.8v3.7h1.5V4.8h-1.5zm0 4.9v1.5h1.5V9.7h-1.5z" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <rect x="4.8" y="7.2" width="6.4" height="1.6" rx="0.8" />
    </svg>
  );
}

export function SeverityBadge({ severity }: { severity: IssueSeverity }) {
  const labels: Record<IssueSeverity, string> = {
    critical: 'Critical',
    serious: 'Serious',
    moderate: 'Moderate',
    minor: 'Minor',
  };
  return (
    <span className={`sev-pill sev-${severity}`}>
      <SeverityIcon severity={severity} />
      <span>{labels[severity]}</span>
    </span>
  );
}

export function ScanStatusBadge({ status }: { status: ScanStatus }) {
  const labels: Record<ScanStatus, string> = {
    queued: 'Queued',
    running: 'Running',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Cancelled',
  };
  return <span className={`status-badge status-${status}`}>{labels[status]}</span>;
}

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  if (status === 'valid') {
    return <span className="status-badge status-valid">Valid</span>;
  }
  if (status === 'false_positive') {
    return <span className="status-badge status-false-positive">False positive</span>;
  }
  return <span className="status-badge">Unreviewed</span>;
}
