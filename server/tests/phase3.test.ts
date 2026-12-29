import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { encryptSecret, decryptSecret } from '../src/security/credentials.js';
import { verifyCustomRuleSamples } from '../src/scanners/customRuleRunner.js';
import { createApp } from '../src/application.js';

test('encrypts and decrypts stored credentials using AES-256-GCM', () => {
  const secret = 'atlassian-api-token-secret-123';
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(encrypted.split('.').length, 3);
  assert.equal(decryptSecret(encrypted), secret);
});

test('verifies custom axe-core rule against passing and failing HTML samples', async () => {
  const bad = await verifyCustomRuleSamples({
    ruleCode: 'test-generic-link',
    title: 'Avoid generic link text',
    type: 'web',
    severity: 'moderate',
    standardRef: 'WCAG 2.4.4',
    description: 'Avoid click here',
    remediation: 'Use descriptive text',
    version: '1.0.0',
    definitionJson: JSON.stringify({ selector: 'a', forbiddenExactText: ['click here'] }),
    passingTestSample: '<a href="/x">Click here</a>',
    failingTestSample: '<a href="/x">Click here</a>',
  });
  assert.equal(bad.valid, false);

  const good = await verifyCustomRuleSamples({
    ruleCode: 'test-generic-link',
    title: 'Avoid generic link text',
    type: 'web',
    severity: 'moderate',
    standardRef: 'WCAG 2.4.4',
    description: 'Avoid click here',
    remediation: 'Use descriptive text',
    version: '1.0.0',
    definitionJson: JSON.stringify({ selector: 'a', forbiddenExactText: ['click here'] }),
    passingTestSample: '<a href="/x">View pricing</a>',
    failingTestSample: '<a href="/x">Click here</a>',
  });
  assert.equal(good.valid, true);

  // Verify Needs-review (incomplete) custom axe-core rule like heading-review
  const headingRule = await verifyCustomRuleSamples({
    ruleCode: 'heading-review',
    title: 'Text that looks like a heading',
    type: 'web',
    severity: 'moderate',
    standardRef: 'WCAG 1.3.1',
    description: 'Finds heading-like visual text without heading markup.',
    remediation: 'Use h1-h6.',
    version: '1.0.0',
    definitionJson: JSON.stringify({
      rule: { selector: 'p, div, span', all: ['check-visual-heading'] },
      checks: [
        {
          id: 'check-visual-heading',
          evaluate: `function(node) {
            if (node.closest('h1,h2,h3,h4,h5,h6,[role="heading"]')) return true;
            var text = (node.textContent || '').trim();
            if (!text || text.length > 90) return true;
            var style = window.getComputedStyle(node);
            if (parseFloat(style.fontSize) >= 20 && node.nextElementSibling) return undefined;
            return true;
          }`,
        },
      ],
    }),
    passingTestSample: '<main><h2>Section</h2><p>Body text</p></main>',
    failingTestSample: '<main><p style="font-size:24px;font-weight:700">Section</p><p>Body text</p></main>',
  });
  assert.equal(headingRule.valid, true);
});

test('Phase 3 API: saved form login, custom axe-core rules, bulk Jira defects, and history search', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'accesslens-p3-'));
  const dbPath = path.join(tmpDir, 'p3.db');

  const fixtureServer = http.createServer((req, res) => {
    if (req.url === '/login' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html lang="en"><head><title>Login</title></head>
        <body>
          <form onsubmit="document.cookie='auth=logged_in; path=/'; window.location='/protected'; return false;">
            <label for="u">User</label><input id="u" type="text" />
            <label for="p">Pass</label><input id="p" type="password" />
            <button id="go" type="submit">Sign in</button>
          </form>
        </body></html>`);
      return;
    }

    if (req.url === '/protected') {
      const cookie = req.headers.cookie || '';
      if (!cookie.includes('auth=logged_in')) {
        res.writeHead(401, { 'Content-Type': 'text/html' });
        res.end('<h1>Unauthorized</h1>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html lang="en">
          <head><title>Protected Dashboard</title></head>
          <body>
            <h1>Protected Team Page</h1>
            <a id="bad-link" href="/pricing">Click here</a>
          </body>
        </html>`);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  let jiraIssueCounter = 0;
  let attachmentsCount = 0;
  const jiraServer = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/rest/api/3/myself') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ displayName: 'QA Bot' }));
      return;
    }
    if (req.method === 'POST' && req.url === '/rest/api/3/issue') {
      jiraIssueCounter += 1;
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: String(1000 + jiraIssueCounter), key: `A11Y-${40 + jiraIssueCounter}` }));
      return;
    }
    if (req.method === 'POST' && req.url?.includes('/attachments')) {
      attachmentsCount += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('[]');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((r) => fixtureServer.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => jiraServer.listen(0, '127.0.0.1', r));
  const fixturePort = (fixtureServer.address() as AddressInfo).port;
  const jiraPort = (jiraServer.address() as AddressInfo).port;

  const { app, db } = createApp({ dbPath, startQueue: true });
  const apiServer = http.createServer(app);
  await new Promise<void>((r) => apiServer.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  try {
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@accesslens.local', password: 'AdminPass123!' }),
    });
    const adminCookie = adminLogin.headers.get('set-cookie')!.split(';')[0];

    await fetch(`${baseUrl}/api/admin/allowlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ pattern: `127.0.0.1:${fixturePort}`, note: 'Fixture' }),
    });

    await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        jiraBaseUrl: `http://127.0.0.1:${jiraPort}`,
        jiraProjectKey: 'A11Y',
        jiraIssueType: 'Bug',
        jiraEmail: 'qa@example.com',
        jiraApiToken: 'mock-token',
      }),
    });

    const jiraTestRes = await fetch(`${baseUrl}/api/admin/jira/test`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(jiraTestRes.status, 200);

    // Enable seeded custom web rule 'team-generic-link-text'
    const rulesRes = await fetch(`${baseUrl}/api/rules`, { headers: { Cookie: adminCookie } });
    const { rules } = (await rulesRes.json()) as { rules: Array<{ id: string; ruleCode: string }> };
    const linkRule = rules.find((r) => r.ruleCode === 'team-generic-link-text')!;
    const toggleRes = await fetch(`${baseUrl}/api/rules/${linkRule.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(toggleRes.status, 200);

    // Save a reusable form login session (F10)
    const sessRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        name: 'Fixture Form Login',
        authType: 'form_login',
        targetHint: `127.0.0.1:${fixturePort}`,
        payload: {
          loginUrl: `http://127.0.0.1:${fixturePort}/login`,
          usernameSelector: '#u',
          passwordSelector: '#p',
          submitSelector: '#go',
          username: 'tester',
          password: 'secret',
        },
      }),
    });
    assert.equal(sessRes.status, 201);
    const { session: savedSession } = (await sessRes.json()) as { session: { id: string } };

    // Start scan against /protected using savedSessionId
    const startRes = await fetch(`${baseUrl}/api/scans/web`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        url: `http://127.0.0.1:${fixturePort}/protected`,
        standard: 'wcag22aa',
        savedSessionId: savedSession.id,
      }),
    });
    assert.equal(startRes.status, 202);
    const { scan } = (await startRes.json()) as { scan: { id: string } };

    let report: {
      scan: { status: string; hasAuthSession: boolean; failureReason: string | null };
      issues: Array<{ id: string; ruleId: string; isCustomRule: boolean; screenshotUrl: string | null }>;
    } | null = null;
    for (let i = 0; i < 60; i++) {
      const r = await fetch(`${baseUrl}/api/scans/${scan.id}`, { headers: { Cookie: adminCookie } });
      const body = (await r.json()) as typeof report;
      if (body && (body.scan.status === 'completed' || body.scan.status === 'failed')) {
        report = body;
        break;
      }
      await new Promise((res) => setTimeout(res, 250));
    }

    assert.ok(report);
    assert.equal(report.scan.status, 'completed', report.scan.failureReason || '');
    assert.equal(report.scan.hasAuthSession, true);

    const customHit = report.issues.find((i) => i.ruleId === 'team-generic-link-text');
    assert.ok(customHit, 'Expected custom axe-core rule to catch "Click here" inside protected page');
    assert.equal(customHit.isCustomRule, true);
    assert.ok(customHit.screenshotUrl);

    // Bulk Jira defect creation (F11)
    const bulkJiraRes = await fetch(`${baseUrl}/api/issues/jira/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ issueIds: [customHit.id] }),
    });
    assert.equal(bulkJiraRes.status, 201);
    const bulkBody = (await bulkJiraRes.json()) as {
      created: Array<{ jiraIssueKey: string }>;
    };
    assert.equal(bulkBody.created.length, 1);
    assert.equal(bulkBody.created[0].jiraIssueKey, 'A11Y-41');
    assert.equal(attachmentsCount, 1);

    // Search history (F9)
    const historyRes = await fetch(
      `${baseUrl}/api/scans?search=${encodeURIComponent('protected')}&type=web`,
      { headers: { Cookie: adminCookie } }
    );
    const historyBody = (await historyRes.json()) as { scans: Array<{ id: string }> };
    assert.equal(historyBody.scans.length, 1);
  } finally {
    db.db.close();
    apiServer.close();
    fixtureServer.close();
    jiraServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
