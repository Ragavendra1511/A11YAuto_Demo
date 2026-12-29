import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import type { IssueRecord, IssueSeverity, ScanRecord } from '../types.js';

function esc(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function readScreenshotDataUri(screenshotPath: string | null): string | null {
  if (!screenshotPath) return null;
  const fullPath = path.resolve(config.artifactsDir, screenshotPath);
  if (!fullPath.startsWith(path.resolve(config.artifactsDir))) return null;
  if (!fs.existsSync(fullPath)) return null;
  const bytes = fs.readFileSync(fullPath);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

const SEVERITY_LABELS: Record<IssueSeverity, string> = {
  critical: 'Critical',
  serious: 'Serious',
  moderate: 'Moderate',
  minor: 'Minor',
};

const REVIEW_LABELS: Record<IssueRecord['reviewStatus'], string> = {
  unreviewed: 'Unreviewed',
  valid: 'Confirmed Valid',
  false_positive: 'False Positive',
};

function renderIssueList(issues: IssueRecord[], sectionTitle: string, emptyMessage: string): string {
  if (issues.length === 0) {
    return `
      <section aria-labelledby="heading-${esc(sectionTitle.toLowerCase().replace(/\s+/g, '-'))}" class="report-section">
        <h2 id="heading-${esc(sectionTitle.toLowerCase().replace(/\s+/g, '-'))}">${esc(sectionTitle)} (0)</h2>
        <p class="empty-note">${esc(emptyMessage)}</p>
      </section>
    `;
  }

  const cards = issues
    .map((issue) => {
      const dataUri = readScreenshotDataUri(issue.screenshotPath);
      const locationHtml =
        issue.selector || issue.htmlSnippet
          ? `
            <div class="meta-block">
              <div><strong>CSS Selector:</strong> <code>${esc(issue.selector || 'N/A')}</code></div>
              ${
                issue.htmlSnippet
                  ? `<div class="snippet-wrap"><strong>HTML Snippet:</strong><pre><code>${esc(issue.htmlSnippet)}</code></pre></div>`
                  : ''
              }
            </div>
          `
          : `
            <div class="meta-block">
              <div><strong>PDF Location:</strong> ${issue.pageNumber ? `Page ${issue.pageNumber}` : 'Document level'}</div>
              <div><strong>Object Context:</strong> <code>${esc(issue.objectContext || 'N/A')}</code></div>
            </div>
          `;

      const screenshotHtml = dataUri
        ? `
          <figure class="screenshot-figure">
            <img src="${dataUri}" alt="${esc(issue.screenshotAlt || `Annotated screenshot for issue #${issue.issueNumber}`)}" />
            <figcaption>Issue #${issue.issueNumber} highlighted inside numbered box #${issue.issueNumber}.</figcaption>
          </figure>
        `
        : '';

      const notesHtml = issue.testerNotes.trim()
        ? `<div class="notes-box"><strong>Tester Notes:</strong> ${esc(issue.testerNotes)}</div>`
        : '';

      return `
        <article class="issue-card" aria-labelledby="issue-title-${issue.issueNumber}">
          <div class="issue-header">
            <div class="issue-title-group">
              <span class="issue-num">#${issue.issueNumber}</span>
              <h3 id="issue-title-${issue.issueNumber}">${esc(issue.title)}</h3>
            </div>
            <div class="badges">
              <span class="badge badge-${esc(issue.severity)}">Severity: ${esc(SEVERITY_LABELS[issue.severity])}</span>
              <span class="badge badge-status">${esc(REVIEW_LABELS[issue.reviewStatus])}</span>
              ${issue.isCustomRule ? '<span class="badge badge-custom">Custom Rule</span>' : ''}
            </div>
          </div>
          <p class="issue-meta">
            <strong>Rule ID:</strong> <code>${esc(issue.ruleId)}</code> ·
            <strong>Standard:</strong> ${esc(issue.standardRef)} ·
            <strong>Engine:</strong> ${esc(issue.sourceEngine)}
          </p>
          <p class="issue-desc">${esc(issue.description)}</p>
          ${locationHtml}
          <div class="remediation-box">
            <strong>How to fix:</strong> ${esc(issue.remediation)}
            ${
              issue.helpUrl
                ? `<div class="ref-link"><a href="${esc(issue.helpUrl)}" target="_blank" rel="noopener noreferrer">Reference documentation (opens in new tab)</a></div>`
                : ''
            }
          </div>
          ${notesHtml}
          ${screenshotHtml}
        </article>
      `;
    })
    .join('\n');

  const sectionId = `heading-${sectionTitle.toLowerCase().replace(/\s+/g, '-')}`;
  return `
    <section aria-labelledby="${esc(sectionId)}" class="report-section">
      <h2 id="${esc(sectionId)}">${esc(sectionTitle)} (${issues.length})</h2>
      ${cards}
    </section>
  `;
}

export function generateHtmlReport(scan: ScanRecord, allIssues: IssueRecord[]): string {
  const includedIssues = allIssues.filter((i) => i.reviewStatus !== 'false_positive');
  const excludedCount = allIssues.length - includedIssues.length;

  const violations = includedIssues.filter((i) => i.category === 'violation');
  const needsReview = includedIssues.filter((i) => i.category === 'needs_review');
  const docLevel = includedIssues.filter((i) => i.category === 'document_level');

  const severityCounts: Record<IssueSeverity, number> = {
    critical: 0,
    serious: 0,
    moderate: 0,
    minor: 0,
  };
  const ruleCounts = new Map<string, { ruleId: string; title: string; severity: IssueSeverity; count: number }>();

  for (const issue of includedIssues) {
    severityCounts[issue.severity]++;
    const existing = ruleCounts.get(issue.ruleId);
    if (existing) existing.count++;
    else {
      ruleCounts.set(issue.ruleId, {
        ruleId: issue.ruleId,
        title: issue.title,
        severity: issue.severity,
        count: 1,
      });
    }
  }

  const ruleRows = Array.from(ruleCounts.values())
    .sort((a, b) => b.count - a.count)
    .map(
      (r) => `
        <tr>
          <td><code>${esc(r.ruleId)}</code></td>
          <td>${esc(r.title)}</td>
          <td>${esc(SEVERITY_LABELS[r.severity])}</td>
          <td>${r.count}</td>
        </tr>
      `
    )
    .join('');

  const scoreHtml =
    scan.type === 'web' && scan.automatedScore !== null
      ? `
        <div class="metric-card score-card">
          <div class="metric-label">Automated-Check Score (Not a Conformance Score)</div>
          <div class="metric-value">${scan.automatedScore} / 100</div>
        </div>
      `
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AccessLens Report — ${esc(scan.target)}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f8fafc;
      --surface: #ffffff;
      --border: #cbd5e1;
      --text: #0f172a;
      --muted: #475569;
      --accent: #1d4ed8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
    }
    .skip-link {
      position: absolute;
      left: -9999px;
      top: 0;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 16px;
      z-index: 100;
      font-weight: 600;
    }
    .skip-link:focus { left: 12px; top: 12px; outline: 3px solid #facc15; }
    a { color: #1e40af; }
    a:focus-visible { outline: 3px solid #1d4ed8; outline-offset: 2px; }
    header {
      background: #0f172a;
      color: #ffffff;
      padding: 24px 20px;
      border-bottom: 4px solid #2563eb;
    }
    .container { max-width: 1080px; margin: 0 auto; padding: 0 20px; }
    header h1 { margin: 0 0 6px; font-size: 1.75rem; }
    header p { margin: 0; color: #e2e8f0; font-size: 0.95rem; }
    main { padding: 28px 0 60px; }
    .notice {
      background: #fffbeb;
      border: 2px solid #b45309;
      border-radius: 8px;
      padding: 16px 20px;
      margin-bottom: 24px;
    }
    .notice h2 { margin: 0 0 6px; font-size: 1.1rem; color: #78350f; }
    .notice p, .notice ul { margin: 6px 0 0; color: #451a03; }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px;
      margin-bottom: 20px;
    }
    .meta-item strong { display: block; font-size: 0.8rem; text-transform: uppercase; color: var(--muted); }
    .metrics-row {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 12px;
      margin-bottom: 24px;
    }
    .metric-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 14px 16px;
    }
    .metric-label { font-size: 0.85rem; color: var(--muted); font-weight: 600; }
    .metric-value { font-size: 1.5rem; font-weight: 700; margin-top: 4px; }
    .score-card { border-color: #1d4ed8; background: #eff6ff; }
    table {
      width: 100%;
      border-collapse: collapse;
      background: var(--surface);
      border: 1px solid var(--border);
      margin-bottom: 28px;
    }
    th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid #e2e8f0; }
    th { background: #f1f5f9; font-weight: 700; }
    .report-section { margin-top: 32px; }
    .issue-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 20px;
      margin-bottom: 20px;
    }
    .issue-header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      margin-bottom: 8px;
    }
    .issue-title-group { display: flex; align-items: baseline; gap: 10px; }
    .issue-num {
      background: #0f172a;
      color: #ffffff;
      font-weight: 700;
      padding: 2px 9px;
      border-radius: 4px;
      font-size: 0.9rem;
    }
    .issue-card h3 { margin: 0; font-size: 1.15rem; }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; }
    .badge {
      display: inline-block;
      padding: 3px 9px;
      border-radius: 4px;
      font-size: 0.8rem;
      font-weight: 700;
      border: 1px solid transparent;
    }
    .badge-critical { background: #fef2f2; color: #991b1b; border-color: #ef4444; }
    .badge-serious { background: #fff7ed; color: #9a3412; border-color: #f97316; }
    .badge-moderate { background: #fefce8; color: #854d0e; border-color: #eab308; }
    .badge-minor { background: #eff6ff; color: #1e40af; border-color: #3b82f6; }
    .badge-status { background: #f1f5f9; color: #1e293b; border-color: #94a3b8; }
    .badge-custom { background: #f5f3ff; color: #5b21b6; border-color: #8b5cf6; }
    .issue-meta { font-size: 0.9rem; color: var(--muted); margin: 4px 0 10px; }
    .meta-block, .remediation-box, .notes-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 12px;
      margin-top: 10px;
    }
    .notes-box { background: #f0fdf4; border-color: #86efac; }
    pre {
      margin: 6px 0 0;
      padding: 10px;
      background: #0f172a;
      color: #f8fafc;
      border-radius: 4px;
      overflow-x: auto;
      font-size: 0.85rem;
    }
    .screenshot-figure { margin: 16px 0 0; }
    .screenshot-figure img {
      max-width: 100%;
      height: auto;
      border: 2px solid #94a3b8;
      border-radius: 6px;
      display: block;
    }
    .screenshot-figure figcaption {
      margin-top: 6px;
      font-size: 0.85rem;
      color: var(--muted);
    }
    .empty-note { color: var(--muted); font-style: italic; }
  </style>
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to main content</a>
  <header>
    <div class="container">
      <h1>AccessLens Accessibility Report</h1>
      <p>Generated ${esc(new Date().toISOString())} · Target: ${esc(scan.target)}</p>
    </div>
  </header>
  <main id="main-content" class="container">
    <section class="notice" aria-labelledby="manual-notice-heading">
      <h2 id="manual-notice-heading">Automated Check Notice — Manual Testing Still Required</h2>
      <p>
        Automated checks catch only a portion of WCAG 2.2 AA and PDF/UA accessibility requirements.
        A clean automated result does not certify conformance.
      </p>
      <ul>
        <li>Verify keyboard-only navigation, logical focus order, and visible focus indicators.</li>
        <li>Test with a screen reader (NVDA, JAWS, or VoiceOver) for meaningful reading order and announcements.</li>
        <li>Review alternative text quality, heading clarity, and dynamic state changes manually.</li>
      </ul>
      ${
        excludedCount > 0
          ? `<p><strong>Review filter applied:</strong> ${excludedCount} issue(s) marked as False Positive were excluded from this export.</p>`
          : ''
      }
    </section>

    <section aria-labelledby="summary-heading">
      <h2 id="summary-heading">Scan Summary</h2>
      <div class="meta-grid">
        <div class="meta-item"><strong>Target</strong>${esc(scan.target)}</div>
        <div class="meta-item"><strong>Scan Type</strong>${scan.type === 'web' ? 'Web Page' : 'PDF Document'}</div>
        <div class="meta-item"><strong>Standard</strong>${esc(scan.standard.toUpperCase())}</div>
        <div class="meta-item"><strong>Tester</strong>${esc(scan.createdByName)}</div>
        <div class="meta-item"><strong>Scan Date</strong>${esc(scan.completedAt || scan.createdAt)}</div>
        <div class="meta-item"><strong>Engine &amp; Version</strong>${esc(scan.engineName || 'Unknown')} (${esc(scan.engineVersion || 'N/A')})</div>
      </div>

      <div class="metrics-row">
        ${scoreHtml}
        <div class="metric-card"><div class="metric-label">Exported Issues</div><div class="metric-value">${includedIssues.length}</div></div>
        <div class="metric-card"><div class="metric-label">Critical</div><div class="metric-value">${severityCounts.critical}</div></div>
        <div class="metric-card"><div class="metric-label">Serious</div><div class="metric-value">${severityCounts.serious}</div></div>
        <div class="metric-card"><div class="metric-label">Moderate</div><div class="metric-value">${severityCounts.moderate}</div></div>
        <div class="metric-card"><div class="metric-label">Minor</div><div class="metric-value">${severityCounts.minor}</div></div>
      </div>

      ${
        ruleRows
          ? `
        <h3>Issues by Rule</h3>
        <table>
          <thead>
            <tr>
              <th scope="col">Rule ID</th>
              <th scope="col">Title</th>
              <th scope="col">Severity</th>
              <th scope="col">Count</th>
            </tr>
          </thead>
          <tbody>${ruleRows}</tbody>
        </table>
      `
          : ''
      }
    </section>

    ${renderIssueList(violations, 'Actionable Issues', 'No actionable automated issues were detected.')}
    ${renderIssueList(needsReview, 'Needs Review', 'No items flagged for manual review.')}
    ${
      scan.type === 'pdf' || docLevel.length > 0
        ? renderIssueList(docLevel, 'Document-Level Issues', 'No document-level issues without visible location.')
        : ''
    }
  </main>
</body>
</html>`;
}
