import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { compareTwoScans } from '../src/reports/scanCompare.js';
import { createApp } from '../src/application.js';
import type { IssueRecord, ScanRecord } from '../src/types.js';

function makeIssue(overrides: Partial<IssueRecord>): IssueRecord {
  return {
    id: overrides.id || 'i1',
    scanId: overrides.scanId || 's1',
    issueNumber: overrides.issueNumber || 1,
    category: overrides.category || 'violation',
    ruleId: overrides.ruleId || 'color-contrast',
    title: overrides.title || 'Contrast',
    description: 'desc',
    standardRef: 'WCAG 1.4.3',
    severity: overrides.severity || 'serious',
    sourceEngine: 'axe-core',
    isCustomRule: false,
    selector: overrides.selector ?? '.btn',
    htmlSnippet: '<button class="btn">Ok</button>',
    pageNumber: null,
    objectContext: null,
    box: null,
    screenshotUrl: null,
    screenshotPath: null,
    screenshotAlt: null,
    remediation: 'Fix it',
    helpUrl: null,
    reviewStatus: overrides.reviewStatus || 'unreviewed',
    testerNotes: '',
    jiraIssueKey: null,
    jiraIssueUrl: null,
    reviewedBy: null,
    reviewedAt: null,
  };
}

function makeScan(id: string, score: number): ScanRecord {
  return {
    id,
    batchId: null,
    type: 'web',
    target: 'https://example.com',
    standard: 'wcag22aa',
    status: 'completed',
    progressStep: 'completed',
    hasAuthSession: false,
    failureReason: null,
    engineName: 'Playwright + axe-core',
    engineVersion: '4.10',
    automatedScore: score,
    summary: null,
    uploadDeleted: false,
    createdBy: 'u1',
    createdByName: 'Tester',
    createdAt: '2026-12-26T00:00:00.000Z',
    startedAt: null,
    completedAt: null,
  };
}

test('compareTwoScans classifies new, fixed, and remaining issues and excludes false positives', () => {
  const baseline = makeScan('base', 75);
  const target = makeScan('curr', 85);

  const baseIssues = [
    makeIssue({ id: 'b1', ruleId: 'image-alt', selector: 'img.logo' }), // fixed
    makeIssue({ id: 'b2', ruleId: 'color-contrast', selector: '.nav-link' }), // remaining
    makeIssue({ id: 'b3', ruleId: 'link-name', selector: '.fp', reviewStatus: 'false_positive' }), // ignored
  ];

  const targetIssues = [
    makeIssue({ id: 't1', ruleId: 'color-contrast', selector: '.nav-link' }), // remaining
    makeIssue({ id: 't2', ruleId: 'button-name', selector: 'button.close' }), // new
  ];

  const diff = compareTwoScans(baseline, baseIssues, target, targetIssues);
  assert.equal(diff.counts.newCount, 1);
  assert.equal(diff.counts.fixedCount, 1);
  assert.equal(diff.counts.remainingCount, 1);
  assert.equal(diff.scoreDelta, 10);
  assert.equal(diff.newIssues[0].ruleId, 'button-name');
  assert.equal(diff.fixedIssues[0].ruleId, 'image-alt');
  assert.equal(diff.remainingIssues[0].ruleId, 'color-contrast');
});

test('Phase 4 API: multi-URL batch scanning (F13) and scan comparison endpoint (F14)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accesslens-p4-'));
  const dbPath = path.join(tmpDir, 'p4.db');

  const fixtureServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (req.url === '/page-a') {
      res.end(`<!doctype html><html lang="en"><head><title>Page A</title></head><body>
        <h1>Page A</h1>
        <img id="a-img" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="40" height="20" />
        <button id="shared-btn" style="color:#cccccc;background:#ffffff">Shared</button>
      </body></html>`);
      return;
    }
    res.end(`<!doctype html><html lang="en"><head><title>Page B</title></head><body>
      <h1>Page B</h1>
      <button id="shared-btn" style="color:#cccccc;background:#ffffff">Shared</button>
      <button id="b-empty-btn" aria-label=""></button>
    </body></html>`);
  });

  await new Promise<void>((r) => fixtureServer.listen(0, '127.0.0.1', r));
  const port = (fixtureServer.address() as AddressInfo).port;

  const { app, db } = createApp({ dbPath, startQueue: true });
  const apiServer = http.createServer(app);
  await new Promise<void>((r) => apiServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@accesslens.local', password: 'AdminPass123!' }),
    });
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0];

    await fetch(`${baseUrl}/api/admin/allowlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ pattern: `127.0.0.1:${port}`, note: 'Batch test' }),
    });

    // Reject batch if any URL is blocked internal address
    const blockedBatch = await fetch(`${baseUrl}/api/scans/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        urls: [`http://127.0.0.1:${port}/page-a`, 'http://169.254.169.254/latest/meta-data/'],
        standard: 'wcag22aa',
      }),
    });
    assert.equal(blockedBatch.status, 400);

    // Start valid 2-URL batch
    const batchStart = await fetch(`${baseUrl}/api/scans/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Release Smoke Batch',
        urls: [`http://127.0.0.1:${port}/page-a`, `http://127.0.0.1:${port}/page-b`],
        standard: 'wcag22aa',
      }),
    });
    assert.equal(batchStart.status, 202);
    const { batch } = (await batchStart.json()) as { batch: { id: string; totalUrls: number } };
    assert.equal(batch.totalUrls, 2);

    // Poll batch until both child scans finish
    let scans: Array<{ id: string; target: string; status: string }> = [];
    for (let i = 0; i < 60; i++) {
      const bRes = await fetch(`${baseUrl}/api/scans/batches/${batch.id}`, {
        headers: { Cookie: cookie },
      });
      const bBody = (await bRes.json()) as { scans: typeof scans };
      scans = bBody.scans;
      if (scans.length === 2 && scans.every((s) => s.status === 'completed' || s.status === 'failed')) {
        break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }

    assert.equal(scans.length, 2);
    assert.equal(scans[0].status, 'completed');
    assert.equal(scans[1].status, 'completed');

    const pageA = scans.find((s) => s.target.endsWith('/page-a'))!;
    const pageB = scans.find((s) => s.target.endsWith('/page-b'))!;

    const cmpRes = await fetch(
      `${baseUrl}/api/scans/compare?baseline=${pageA.id}&target=${pageB.id}`,
      { headers: { Cookie: cookie } }
    );
    assert.equal(cmpRes.status, 200);
    const cmp = (await cmpRes.json()) as {
      counts: { newCount: number; fixedCount: number; remainingCount: number };
      newIssues: Array<{ ruleId: string }>;
      fixedIssues: Array<{ ruleId: string }>;
      remainingIssues: Array<{ ruleId: string }>;
    };

    assert.ok(cmp.counts.fixedCount >= 1, 'Expected image-alt on page-a to be marked fixed on page-b');
    assert.ok(cmp.fixedIssues.some((i) => i.ruleId === 'image-alt'));
    assert.ok(cmp.counts.newCount >= 1, 'Expected empty button on page-b to be marked new');
    assert.ok(cmp.counts.remainingCount >= 1, 'Expected shared-btn contrast issue to be remaining');
  } finally {
    db.db.close();
    apiServer.close();
    fixtureServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
