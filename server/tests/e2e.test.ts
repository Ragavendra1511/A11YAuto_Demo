import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { launchChromiumBrowser } from '../src/scanners/browserLauncher.js';
import { createApp } from '../src/application.js';

async function pollUntilDone(baseUrl: string, scanId: string, cookie: string) {
  for (let i = 0; i < 60; i++) {
    const res = await fetch(`${baseUrl}/api/scans/${scanId}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      scan: {
        status: string;
        failureReason: string | null;
        automatedScore: number | null;
        engineName: string | null;
        summary: { totalIssues: number; falsePositiveCount: number } | null;
      };
      issues: Array<{
        id: string;
        issueNumber: number;
        category: string;
        ruleId: string;
        screenshotUrl: string | null;
        screenshotAlt: string | null;
      }>;
    };
    if (body.scan.status === 'completed' || body.scan.status === 'failed') {
      return body;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Scan ${scanId} did not finish within timeout`);
}

test('end-to-end API: auth, SSRF block, allowlist web scan with annotated screenshots, and PDF scan', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accesslens-e2e-'));
  const dbPath = path.join(tmpDir, 'test.db');

  // Fixture HTML server with intentional WCAG violations
  const fixtureServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
      <html>
        <head><title>Fixture</title></head>
        <body>
          <h1>Test Page</h1>
          <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="120" height="40" />
          <button style="color:#cccccc;background:#ffffff">Low contrast</button>
        </body>
      </html>`);
  });

  await new Promise<void>((resolve) => fixtureServer.listen(0, '127.0.0.1', resolve));
  const fixturePort = (fixtureServer.address() as AddressInfo).port;
  const fixtureUrl = `http://127.0.0.1:${fixturePort}/`;

  const { app, db } = createApp({ dbPath, startQueue: true });
  const apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  const apiPort = (apiServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  try {
    // 1. Login as Admin first to allowlist fixture server
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@accesslens.local',
        password: 'AdminPass123!',
      }),
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.headers.get('set-cookie')!.split(';')[0];

    // 2. Verify tester cannot hit admin route
    const testerLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'tester@accesslens.local',
        password: 'TesterPass123!',
      }),
    });
    assert.equal(testerLogin.status, 200);
    const testerCookie = testerLogin.headers.get('set-cookie')!.split(';')[0];

    const forbiddenAdmin = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Cookie: testerCookie },
    });
    assert.equal(forbiddenAdmin.status, 403);

    // 3. Verify internal URL blocked before allowlisting
    const blockedRes = await fetch(`${baseUrl}/api/scans/web`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: testerCookie },
      body: JSON.stringify({ url: fixtureUrl, standard: 'wcag22aa' }),
    });
    assert.equal(blockedRes.status, 400);

    // 4. Admin adds 127.0.0.1:<port> to allowlist
    const allowRes = await fetch(`${baseUrl}/api/admin/allowlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ pattern: `127.0.0.1:${fixturePort}`, note: 'Test fixture' }),
    });
    assert.equal(allowRes.status, 201);

    // 5. Tester starts web scan
    const webScanStart = await fetch(`${baseUrl}/api/scans/web`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: testerCookie },
      body: JSON.stringify({ url: fixtureUrl, standard: 'wcag22aa' }),
    });
    assert.equal(webScanStart.status, 202);
    const { scan: createdWebScan } = (await webScanStart.json()) as { scan: { id: string } };

    const completedWeb = await pollUntilDone(baseUrl, createdWebScan.id, testerCookie);
    assert.equal(completedWeb.scan.status, 'completed', completedWeb.scan.failureReason || '');
    assert.ok(completedWeb.scan.automatedScore !== null);
    assert.ok(completedWeb.issues.length >= 2);

    const withScreenshot = completedWeb.issues.find((i) => i.screenshotUrl !== null);
    assert.ok(withScreenshot, 'Expected at least one web issue to have an annotated screenshot');
    assert.ok(withScreenshot.screenshotAlt && withScreenshot.screenshotAlt.includes('box #'));

    // Verify authenticated screenshot asset fetch works
    const imgRes = await fetch(`${baseUrl}${withScreenshot.screenshotUrl}`, {
      headers: { Cookie: testerCookie },
    });
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('content-type'), 'image/png');

    // 6. Mark first issue as false positive and verify HTML export excludes it
    const firstIssue = completedWeb.issues[0];
    const reviewRes = await fetch(`${baseUrl}/api/issues/${firstIssue.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: testerCookie },
      body: JSON.stringify({
        reviewStatus: 'false_positive',
        testerNotes: 'Decorative test element',
      }),
    });
    assert.equal(reviewRes.status, 200);

    const htmlRes = await fetch(`${baseUrl}/api/scans/${createdWebScan.id}/export/html`, {
      headers: { Cookie: testerCookie },
    });
    assert.equal(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert.match(htmlText, /1 issue\(s\) marked as False Positive were excluded/);

    // 7. Generate a real PDF using Playwright and scan it via /api/scans/pdf
    const browser = await launchChromiumBrowser(true);
    const page = await browser.newPage();
    await page.setContent('<h1>Sample PDF Report</h1><p>AccessLens PDF validation test.</p>');
    const pdfBytes = await page.pdf({ format: 'A4' });
    await browser.close();

    const formData = new FormData();
    formData.append(
      'file',
      new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }),
      'sample-test.pdf'
    );
    formData.append('standard', 'pdfua1');

    const pdfScanStart = await fetch(`${baseUrl}/api/scans/pdf`, {
      method: 'POST',
      headers: { Cookie: testerCookie },
      body: formData,
    });
    assert.equal(pdfScanStart.status, 202);
    const { scan: createdPdfScan } = (await pdfScanStart.json()) as { scan: { id: string } };

    const completedPdf = await pollUntilDone(baseUrl, createdPdfScan.id, testerCookie);
    assert.equal(completedPdf.scan.status, 'completed', completedPdf.scan.failureReason || '');
    assert.ok(completedPdf.issues.length >= 1);
  } finally {
    db.db.close();
    apiServer.close();
    fixtureServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
