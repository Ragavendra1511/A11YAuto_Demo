import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { config } from '../src/config.js';
import { runWebScan } from '../src/scanners/webScanner.js';

test('annotates elements inside scroll-closing menus, showModal dialogs, Shadow DOM, and iframes', async () => {
  const fixtureServer = http.createServer((req, res) => {
    if (req.url === '/iframe-menu.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html lang="en"><head><title>Iframe Menu</title></head>
        <body style="margin:0;padding:8px;">
          <div role="menu" aria-label="Iframe menu">
            <button id="iframe-bad-btn" role="menuitem" style="color:#cccccc;background:#ffffff;width:160px;height:36px;">Iframe Menu Item</button>
          </div>
        </body></html>`);
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
      <html lang="en">
      <head><title>Dialog and Menu Annotation Test</title></head>
      <body style="margin:0;padding:20px;">
        <h1>Main Page</h1>

        <div id="scroll-close-menu" role="menu" aria-label="Quick actions"
          style="position:fixed; top:20px; right:20px; background:#fff; border:1px solid #333; padding:12px;">
          <button id="menu-bad-btn" role="menuitem" style="color:#cccccc;background:#ffffff;">Menu Contrast Bug</button>
        </div>

        <dialog id="native-modal" style="padding:16px; width:280px;">
          <button id="dialog-bad-btn" style="color:#cccccc;background:#ffffff;">Dialog Contrast Bug</button>
        </dialog>

        <shadow-dialog></shadow-dialog>

        <iframe id="menu-iframe" src="/iframe-menu.html" title="Embedded Menu"
          style="position:fixed; bottom:20px; left:20px; width:240px; height:90px; border:1px solid #333;"></iframe>

        <div style="height:1800px;">Spacer</div>
        <button id="below-fold-btn" style="color:#cccccc;background:#ffffff;">Below Fold Bug</button>

        <script>
          document.getElementById('native-modal').showModal();
          window.addEventListener('scroll', () => {
            const menu = document.getElementById('scroll-close-menu');
            if (menu) menu.style.display = 'none';
          });
          class ShadowDialog extends HTMLElement {
            constructor() {
              super();
              const root = this.attachShadow({ mode: 'open' });
              root.innerHTML = '<div role="dialog" aria-label="Shadow dialog" style="position:fixed;top:120px;left:20px;background:#fff;border:1px solid #333;padding:12px;"><button style="color:#cccccc;background:#ffffff;">Shadow Dialog Bug</button></div>';
            }
          }
          customElements.define('shadow-dialog', ShadowDialog);
        </script>
      </body>
      </html>`);
  });

  await new Promise<void>((resolve) => fixtureServer.listen(0, '127.0.0.1', resolve));
  const port = (fixtureServer.address() as AddressInfo).port;
  const scanId = `test-dialog-menu-${Date.now()}`;
  const artifactsDir = path.join(config.artifactsDir, scanId);

  try {
    const result = await runWebScan({
      scanId,
      targetUrl: `http://127.0.0.1:${port}/`,
      standard: 'wcag22aa',
      allowlistPatterns: [`127.0.0.1:${port}`],
    });

    const contrastIssues = result.issues.filter((i) => i.ruleId === 'color-contrast');
    assert.ok(contrastIssues.length >= 5, `Expected at least 5 contrast issues, got ${contrastIssues.length}`);

    const menuIssue = contrastIssues.find((i) => i.selector?.includes('#menu-bad-btn'));
    const dialogIssue = contrastIssues.find((i) => i.selector?.includes('#dialog-bad-btn'));
    const shadowIssue = contrastIssues.find((i) => i.selector?.includes('shadow-dialog'));
    const iframeIssue = contrastIssues.find((i) => i.selector?.includes('#menu-iframe'));
    const belowFoldIssue = contrastIssues.find((i) => i.selector?.includes('#below-fold-btn'));

    for (const [label, item] of [
      ['menu', menuIssue],
      ['dialog', dialogIssue],
      ['shadow', shadowIssue],
      ['iframe', iframeIssue],
      ['belowFold', belowFoldIssue],
    ] as const) {
      assert.ok(item, `Missing ${label} contrast issue`);
      assert.ok(item.screenshotPath, `Expected screenshotPath for ${label}`);
      assert.ok(item.box, `Expected bounding box for ${label}`);
      assert.ok(
        fs.existsSync(path.join(config.artifactsDir, item.screenshotPath)),
        `Screenshot file missing for ${label}`
      );
    }

    // Verify iframe issue annotated the inner button (width ~160), not the full 240x90 iframe
    assert.ok(
      iframeIssue!.box!.width <= 170 && iframeIssue!.box!.height <= 45,
      `Expected inner iframe button bounds, got ${JSON.stringify(iframeIssue!.box)}`
    );

    // Verify menu issue was captured at top-right (Pass 1 before scroll closed it)
    assert.ok(
      menuIssue!.box!.x > 900 && menuIssue!.box!.y < 100,
      `Expected top-right menu coordinates, got ${JSON.stringify(menuIssue!.box)}`
    );
  } finally {
    fixtureServer.close();
    fs.rmSync(artifactsDir, { recursive: true, force: true });
    // Ensure os.tmpdir reference keeps linter/ts happy if unused
    void os.tmpdir;
  }
});
