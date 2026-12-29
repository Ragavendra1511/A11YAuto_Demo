import test from 'node:test';
import assert from 'node:assert/strict';
import { mapVeraPdfClause } from '../src/scanners/severityMapping.js';
import { computeAutomatedCheckScore } from '../src/reports/scoring.js';
import { generateCsvReport } from '../src/reports/csvExporter.js';
import { generateHtmlReport } from '../src/reports/htmlExporter.js';
import type { IssueRecord, ScanRecord } from '../src/types.js';

test('maps veraPDF clauses to team-defined severities', () => {
  const fig = mapVeraPdfClause('PDF/UA-1', '7.3', 1);
  assert.equal(fig.severity, 'critical');
  assert.match(fig.standardRef, /7\.3-1/);

  const lang = mapVeraPdfClause('PDF/UA-1', '7.2', 2);
  assert.equal(lang.severity, 'serious');
  assert.equal(lang.isDocumentLevel, true);
});

test('computes automated-check score ignoring false positives and needs_review', () => {
  const score = computeAutomatedCheckScore(
    [
      { ruleId: 'image-alt', severity: 'critical', category: 'violation', reviewStatus: 'valid' },
      { ruleId: 'color-contrast', severity: 'critical', category: 'violation', reviewStatus: 'false_positive' },
      { ruleId: 'link-name', severity: 'serious', category: 'needs_review', reviewStatus: 'unreviewed' },
    ],
    25
  );
  assert.ok(score > 70 && score < 100);

  // Repeated instances of a few rules should not collapse score to 0 when many rules pass
  const repeatedIssues = Array.from({ length: 66 }, () => ({
    ruleId: 'aria-prohibited-attr',
    severity: 'serious' as const,
    category: 'violation' as const,
    reviewStatus: 'unreviewed' as const,
  }));
  repeatedIssues.push({
    ruleId: 'aria-hidden-focus',
    severity: 'critical' as const,
    category: 'violation' as const,
    reviewStatus: 'unreviewed' as const,
  });
  const amnetLikeScore = computeAutomatedCheckScore(repeatedIssues, 30);
  assert.ok(amnetLikeScore > 65 && amnetLikeScore < 95, `Expected realistic score, got ${amnetLikeScore}`);
});

test('HTML and CSV exports exclude false positives and escape spreadsheet formulas', () => {
  const scan: ScanRecord = {
    id: 'scan-1',
    type: 'web',
    target: 'https://example.com',
    standard: 'wcag22aa',
    status: 'completed',
    failureReason: null,
    engineName: 'Playwright + axe-core',
    engineVersion: 'axe-core 4.10',
    automatedScore: 84,
    summary: null,
    uploadDeleted: false,
    createdBy: 'u1',
    createdByName: 'Ragav',
    createdAt: '2026-12-25T10:00:00.000Z',
    startedAt: '2026-12-25T10:00:01.000Z',
    completedAt: '2026-12-25T10:00:10.000Z',
  };

  const issues: IssueRecord[] = [
    {
      id: 'i1',
      scanId: 'scan-1',
      issueNumber: 1,
      category: 'violation',
      ruleId: 'image-alt',
      title: 'Images must have alternate text',
      description: 'Ensures <img> elements have alternate text',
      standardRef: 'WCAG 1.1.1',
      severity: 'critical',
      sourceEngine: 'axe-core',
      isCustomRule: false,
      selector: 'img.hero',
      htmlSnippet: '=cmd("calc")',
      pageNumber: null,
      objectContext: null,
      box: null,
      screenshotUrl: null,
      screenshotPath: null,
      screenshotAlt: null,
      remediation: 'Add alt attribute',
      helpUrl: 'https://dequeuniversity.com/rules/axe/4.10/image-alt',
      reviewStatus: 'valid',
      testerNotes: 'Confirmed on hero banner',
      reviewedBy: 'Ragav',
      reviewedAt: '2026-12-25T10:05:00.000Z',
    },
    {
      id: 'i2',
      scanId: 'scan-1',
      issueNumber: 2,
      category: 'violation',
      ruleId: 'color-contrast',
      title: 'False positive contrast check',
      description: 'Background image gradient',
      standardRef: 'WCAG 1.4.3',
      severity: 'serious',
      sourceEngine: 'axe-core',
      isCustomRule: false,
      selector: '.badge',
      htmlSnippet: '<span class="badge">New</span>',
      pageNumber: null,
      objectContext: null,
      box: null,
      screenshotUrl: null,
      screenshotPath: null,
      screenshotAlt: null,
      remediation: 'Increase contrast',
      helpUrl: null,
      reviewStatus: 'false_positive',
      testerNotes: 'Verified manually > 5:1',
      reviewedBy: 'Ragav',
      reviewedAt: '2026-12-25T10:06:00.000Z',
    },
  ];

  const html = generateHtmlReport(scan, issues);
  assert.match(html, /Images must have alternate text/);
  assert.doesNotMatch(html, /False positive contrast check/);
  assert.match(html, /Automated-Check Score \(Not a Conformance Score\)/);
  assert.match(html, /Manual Testing Still Required/);

  const csv = generateCsvReport(scan, issues);
  assert.match(csv, /image-alt/);
  assert.doesNotMatch(csv, /color-contrast/);
  assert.match(csv, /'=cmd/);
});
