import type { IssueRecord, ScanRecord } from '../types.js';

function escapeCsvField(value: string | number | boolean | null | undefined): string {
  let str = String(value ?? '');
  // Neutralize spreadsheet formula injection for string values
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateCsvReport(scan: ScanRecord, allIssues: IssueRecord[]): string {
  const includedIssues = allIssues.filter((issue) => issue.reviewStatus !== 'false_positive');

  const headers = [
    'Scan Target',
    'Scan Type',
    'Standard',
    'Engine',
    'Issue #',
    'Category',
    'Severity',
    'Rule ID',
    'Title',
    'Description',
    'Standard Reference',
    'Review Status',
    'Tester Notes',
    'Location',
    'HTML Snippet / Object Context',
    'How to Fix',
    'Reference URL',
    'Screenshot Alt Text',
    'Custom Rule',
  ];

  const rows = [headers.map(escapeCsvField).join(',')];

  for (const issue of includedIssues) {
    const location =
      scan.type === 'web'
        ? issue.selector || 'html'
        : issue.pageNumber
          ? `Page ${issue.pageNumber}`
          : 'Document level';
    const context =
      scan.type === 'web' ? issue.htmlSnippet || '' : issue.objectContext || '';

    const row = [
      scan.target,
      scan.type,
      scan.standard,
      `${scan.engineName || ''} (${scan.engineVersion || ''})`,
      issue.issueNumber,
      issue.category,
      issue.severity,
      issue.ruleId,
      issue.title,
      issue.description,
      issue.standardRef,
      issue.reviewStatus,
      issue.testerNotes,
      location,
      context,
      issue.remediation,
      issue.helpUrl || '',
      issue.screenshotAlt || '',
      issue.isCustomRule ? 'Yes' : 'No',
    ];

    rows.push(row.map(escapeCsvField).join(','));
  }

  return rows.join('\r\n');
}
