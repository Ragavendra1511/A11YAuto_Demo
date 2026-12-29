import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { config } from '../src/config.js';
import { analyzeScreenReaderSteps } from '../src/scanners/screenReaderRunner.js';
import { runWebScan } from '../src/scanners/webScanner.js';
import type { ScreenReaderStep } from '../src/types.js';

test('analyzeScreenReaderSteps flags unlabeled controls, duplicate landmarks, generic labels, and order jumps', () => {
  const steps: ScreenReaderStep[] = [
    {
      stepNumber: 1,
      phrase: 'navigation',
      itemText: '',
      tag: 'nav',
      role: null,
      selector: 'nav.top',
      htmlSnippet: '<nav class="top"></nav>',
      box: { x: 0, y: 0, width: 1200, height: 48 },
      flagReason: null,
    },
    {
      stepNumber: 2,
      phrase: 'navigation',
      itemText: '',
      tag: 'nav',
      role: null,
      selector: 'nav.footer',
      htmlSnippet: '<nav class="footer"></nav>',
      box: { x: 0, y: 600, width: 1200, height: 48 },
      flagReason: null,
    },
    {
      stepNumber: 3,
      phrase: 'button',
      itemText: '',
      tag: 'div',
      role: 'button',
      selector: 'div.icon-btn',
      htmlSnippet: '<div role="button"></div>',
      box: { x: 40, y: 500, width: 32, height: 32 },
      flagReason: null,
    },
    {
      stepNumber: 4,
      phrase: 'link, Click here',
      itemText: 'Click here',
      tag: 'a',
      role: null,
      selector: 'a.more',
      htmlSnippet: '<a class="more" href="/x">Click here</a>',
      box: { x: 40, y: 120, width: 90, height: 24 },
      flagReason: null,
    },
  ];

  const findings = analyzeScreenReaderSteps(steps, new Set());
  const ruleIds = findings.map((f) => f.ruleId);

  assert.ok(ruleIds.includes('sr-duplicate-landmark'));
  assert.ok(ruleIds.includes('sr-unlabeled-control'));
  assert.ok(ruleIds.includes('sr-unclear-announcement'));
  assert.ok(ruleIds.includes('sr-reading-order-jump'));
});

test('runWebScan captures Guidepup virtual screen reader trace, preview PNG, and Needs review findings', async () => {
  const fixtureServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
      <html lang="en">
      <head><title>Screen Reader Test Page</title></head>
      <body style="margin:0;padding:20px;">
        <nav><a href="/home">Home</a></nav>
        <nav><a href="/about">About</a></nav>
        <main style="display:flex; flex-direction:column;">
          <h1 style="order:2; margin-top:320px;">Heading Second Visually</h1>
          <p style="order:1;">Paragraph First Visually</p>
          <a href="/pricing">Click here</a>
        </main>
      </body>
      </html>`);
  });

  await new Promise<void>((resolve) => fixtureServer.listen(0, '127.0.0.1', resolve));
  const port = (fixtureServer.address() as AddressInfo).port;
  const scanId = `test-sr-${Date.now()}`;
  const artifactsDir = path.join(config.artifactsDir, scanId);

  try {
    const result = await runWebScan({
      scanId,
      targetUrl: `http://127.0.0.1:${port}/`,
      standard: 'wcag22aa',
      allowlistPatterns: [`127.0.0.1:${port}`],
    });

    assert.ok(result.screenReaderTrace, 'Expected screenReaderTrace to be present');
    assert.ok(result.screenReaderTrace.steps.length >= 6);
    assert.ok(
      result.screenReaderTrace.steps.some((s) => s.phrase.includes('Heading Second Visually')),
      'Expected Guidepup phrase log to include page heading'
    );
    assert.ok(
      fs.existsSync(path.join(artifactsDir, 'sr-preview.png')),
      'Expected sr-preview.png artifact'
    );

    const srIssues = result.issues.filter((i) => i.sourceEngine.startsWith('guidepup-virtual-sr'));
    assert.ok(srIssues.length >= 1, 'Expected Guidepup audit to flag at least one potential SR issue');
    assert.ok(srIssues.every((i) => i.category === 'needs_review'));
    assert.ok(
      srIssues.some((i) => i.screenshotPath !== null),
      'Expected annotated screenshot for flagged screen reader issue'
    );
  } finally {
    fixtureServer.close();
    fs.rmSync(artifactsDir, { recursive: true, force: true });
  }
});
