import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { config } from '../config.js';
import { annotatePngWithBoxes } from './imageAnnotator.js';
import type { ScannedIssueInput } from './webScanner.js';
import type { BoundingBox, IssueSeverity, ScreenReaderStep, ScreenReaderTrace } from '../types.js';

const require = createRequire(import.meta.url);
const virtualSrPkgJson = require('@guidepup/virtual-screen-reader/package.json') as {
  version: string;
};
const virtualSrBrowserPath = require.resolve('@guidepup/virtual-screen-reader/browser.js');

let cachedBrowserScript: string | null = null;

function getVirtualSrInjectScript(): string {
  if (cachedBrowserScript) return cachedBrowserScript;
  const raw = fs.readFileSync(virtualSrBrowserPath, 'utf8');
  cachedBrowserScript = raw.replace(/export\s*\{([^}]+)\}\s*;/, (_, exportsList: string) => {
    const match = exportsList.match(/([A-Za-z0-9_$]+)\s+as\s+virtual/);
    return `globalThis.__accesslensVirtualSr = ${match ? match[1] : 'virtual'};`;
  });
  return cachedBrowserScript;
}

const BARE_INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
]);

const GENERIC_LANDMARKS = new Set([
  'navigation',
  'region',
  'complementary',
  'form',
  'search',
]);

export interface DetectedSrFinding {
  stepNumber: number;
  ruleId: string;
  title: string;
  description: string;
  standardRef: string;
  severity: IssueSeverity;
  remediation: string;
  helpUrl: string;
  selector: string;
  htmlSnippet: string | null;
  box: BoundingBox | null;
}

export function analyzeScreenReaderSteps(
  steps: ScreenReaderStep[],
  existingAxeSelectors: Set<string>
): DetectedSrFinding[] {
  const findings: DetectedSrFinding[] = [];
  const genericLandmarkCounts = new Map<string, number>();

  for (const step of steps) {
    const phrase = step.phrase.trim().toLowerCase();
    if (GENERIC_LANDMARKS.has(phrase)) {
      genericLandmarkCounts.set(phrase, (genericLandmarkCounts.get(phrase) ?? 0) + 1);
    }
  }

  let prevVisibleStep: ScreenReaderStep | null = null;
  const reportedDuplicateLandmarks = new Set<string>();

  for (const step of steps) {
    const phrase = step.phrase.trim();
    const lowerPhrase = phrase.toLowerCase();
    const selector = step.selector || 'body';

    if (lowerPhrase.startsWith('end of ')) {
      continue;
    }

    // 1. Unlabeled interactive control (announced as bare role only)
    if (BARE_INTERACTIVE_ROLES.has(lowerPhrase) && !step.itemText.trim()) {
      if (!existingAxeSelectors.has(selector)) {
        step.flagReason = `Screen reader announces only "${phrase}" with no accessible name.`;
        findings.push({
          stepNumber: step.stepNumber,
          ruleId: 'sr-unlabeled-control',
          title: `Interactive ${phrase} has no screen reader label`,
          description: `The virtual screen reader announced "${phrase}" with an empty accessible name. Screen reader users cannot tell what this control does.`,
          standardRef: 'WCAG 4.1.2 (Screen Reader Preview)',
          severity: 'serious',
          remediation:
            'Provide visible text, an aria-label, or aria-labelledby so assistive technology announces a clear name.',
          helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html',
          selector,
          htmlSnippet: step.htmlSnippet,
          box: step.box,
        });
      }
    }

    // 2. Duplicate unlabeled landmarks
    if (
      GENERIC_LANDMARKS.has(lowerPhrase) &&
      (genericLandmarkCounts.get(lowerPhrase) ?? 0) > 1 &&
      !reportedDuplicateLandmarks.has(`${lowerPhrase}:${selector}`)
    ) {
      reportedDuplicateLandmarks.add(`${lowerPhrase}:${selector}`);
      step.flagReason = `Multiple "${phrase}" landmarks lack distinguishing labels.`;
      findings.push({
        stepNumber: step.stepNumber,
        ruleId: 'sr-duplicate-landmark',
        title: `Multiple "${phrase}" landmarks without unique labels`,
        description: `More than one "${phrase}" landmark is announced as "${phrase}" with no distinguishing aria-label. Users navigating by landmarks cannot tell them apart.`,
        standardRef: 'WCAG 1.3.1 / 2.4.1 (Screen Reader Preview)',
        severity: 'moderate',
        remediation: `Add a concise aria-label (for example, aria-label="Primary" or "Footer") to distinguish each ${phrase} landmark.`,
        helpUrl: 'https://www.w3.org/WAI/ARIA/apg/practices/landmark-regions/',
        selector,
        htmlSnippet: step.htmlSnippet,
        box: step.box,
      });
    }

    // 3. Unclear link/button announcement (raw URL or generic text)
    if (
      (lowerPhrase.startsWith('link, ') || lowerPhrase.startsWith('button, ')) &&
      step.itemText.trim()
    ) {
      const label = step.itemText.trim().toLowerCase();
      if (
        /^(click here|here|more|read more|learn more|icon|image)$/.test(label) ||
        /^https?:\/\/\S+$/.test(label) ||
        /\.(png|jpe?g|svg|gif|webp)$/i.test(label)
      ) {
        step.flagReason = `Screen reader announces vague or raw text: "${step.itemText.trim()}".`;
        findings.push({
          stepNumber: step.stepNumber,
          ruleId: 'sr-unclear-announcement',
          title: 'Screen reader announces vague or raw text for control',
          description: `The virtual screen reader announced "${phrase}", which may not clearly describe the purpose out of context.`,
          standardRef: 'WCAG 2.4.4 (Screen Reader Preview)',
          severity: 'moderate',
          remediation:
            'Replace generic text, raw URLs, or image filenames with concise descriptive text.',
          helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/link-purpose-in-context.html',
          selector,
          htmlSnippet: step.htmlSnippet,
          box: step.box,
        });
      }
    }

    // 4. Reading-order jump (DOM reading order moves sharply upward relative to visual Y)
    if (
      prevVisibleStep?.box &&
      step.box &&
      step.tag !== 'body' &&
      prevVisibleStep.tag !== 'body' &&
      !GENERIC_LANDMARKS.has(lowerPhrase) &&
      step.box.y + 240 < prevVisibleStep.box.y &&
      prevVisibleStep.box.width < 1100
    ) {
      step.flagReason = `Reading order jumps upward from y=${Math.round(prevVisibleStep.box.y)}px to y=${Math.round(step.box.y)}px.`;
      findings.push({
        stepNumber: step.stepNumber,
        ruleId: 'sr-reading-order-jump',
        title: 'Potential reading-order jump compared to visual layout',
        description: `Virtual screen reader step #${step.stepNumber} ("${phrase}") jumps upward by more than 240px from the previous item ("${prevVisibleStep.phrase}"). Verify CSS order, flex-direction, or positioning does not scramble reading order.`,
        standardRef: 'WCAG 1.3.2 (Screen Reader Preview)',
        severity: 'moderate',
        remediation:
          'Align DOM source order with the visual presentation order so keyboard and screen reader navigation follows visual flow.',
        helpUrl: 'https://www.w3.org/WAI/WCAG22/Understanding/meaningful-sequence.html',
        selector,
        htmlSnippet: step.htmlSnippet,
        box: step.box,
      });
    }

    if (step.box && step.tag !== 'body' && !GENERIC_LANDMARKS.has(lowerPhrase)) {
      prevVisibleStep = step;
    }
  }

  return findings;
}

export async function runVirtualScreenReaderAudit(params: {
  page: Page;
  scanId: string;
  startIssueNumber: number;
  existingIssues: ScannedIssueInput[];
}): Promise<{
  trace: ScreenReaderTrace | null;
  issues: ScannedIssueInput[];
}> {
  const { page, scanId, startIssueNumber, existingIssues } = params;
  const scanArtifactsDir = path.join(config.artifactsDir, scanId);
  fs.mkdirSync(scanArtifactsDir, { recursive: true });

  try {
    // Scroll back to top cleanly before capturing the full-page screen reader reference
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);

    const dimensions = await page.evaluate(() => ({
      width: Math.min(1280, Math.max(1280, document.documentElement.scrollWidth || 1280)),
      height: Math.min(5000, Math.max(800, document.documentElement.scrollHeight || 800)),
    }));

    const previewPng = await page.screenshot({
      type: 'png',
      clip: {
        x: 0,
        y: 0,
        width: 1280,
        height: dimensions.height,
      },
    });
    const previewFile = 'sr-preview.png';
    fs.writeFileSync(path.join(scanArtifactsDir, previewFile), previewPng);

    await page.addScriptTag({ content: getVirtualSrInjectScript() });

    const rawSteps = await page.evaluate(
      async ({ maxH, maxW }: { maxH: number; maxW: number }) => {
        const sr = (globalThis as unknown as {
          __accesslensVirtualSr?: {
            start: (opts: { container: Node; displayCursor?: boolean }) => Promise<void>;
            stop: () => Promise<void>;
            next: () => Promise<void>;
            lastSpokenPhrase: () => Promise<string>;
            itemText: () => Promise<string>;
            activeNode: Node | null;
          };
        }).__accesslensVirtualSr;

        if (!sr) return { truncated: false, steps: [] as ScreenReaderStep[] };

        await sr.start({ container: document.body, displayCursor: false });
        const steps: ScreenReaderStep[] = [];
        const maxSteps = 250;
        let truncated = false;

        try {
          for (let i = 0; i < maxSteps; i++) {
            const phrase = await sr.lastSpokenPhrase();
            const itemText = await sr.itemText();
            const node = sr.activeNode;
            const el =
              node && node.nodeType === 1
                ? (node as Element)
                : node?.parentElement || null;

            let selector: string | null = null;
            let htmlSnippet: string | null = null;
            let tag: string | null = null;
            let role: string | null = null;
            let box: BoundingBox | null = null;

            if (el) {
              tag = el.tagName.toLowerCase();
              role = el.getAttribute('role') || null;
              htmlSnippet = (el.outerHTML || '').slice(0, 400);

              if (el.id) {
                selector = `#${CSS.escape(el.id)}`;
              } else {
                const parts: string[] = [];
                let cur: Element | null = el;
                for (let depth = 0; cur && cur !== document.body && depth < 4; depth++) {
                  const t = cur.tagName.toLowerCase();
                  if (cur.id) {
                    parts.unshift(`#${CSS.escape(cur.id)}`);
                    break;
                  }
                  const siblings = cur.parentElement
                    ? Array.from(cur.parentElement.children).filter(
                        (c) => c.tagName === cur!.tagName
                      )
                    : [];
                  const idx = siblings.indexOf(cur);
                  parts.unshift(siblings.length > 1 ? `${t}:nth-of-type(${idx + 1})` : t);
                  cur = cur.parentElement;
                }
                selector = parts.join(' > ') || tag;
              }

              const rect = el.getBoundingClientRect();
              const docX = rect.left + window.scrollX;
              const docY = rect.top + window.scrollY;
              if (
                rect.width >= 2 &&
                rect.height >= 2 &&
                docY < maxH &&
                docX < maxW &&
                docX + rect.width > 0 &&
                docY + rect.height > 0
              ) {
                const clampedX = Math.max(0, Math.min(maxW - 12, Math.round(docX)));
                const clampedY = Math.max(0, Math.min(maxH - 12, Math.round(docY)));
                box = {
                  x: clampedX,
                  y: clampedY,
                  width: Math.max(12, Math.min(maxW - clampedX, Math.round(rect.width))),
                  height: Math.max(12, Math.min(maxH - clampedY, Math.round(rect.height))),
                };
              }
            }

            steps.push({
              stepNumber: i + 1,
              phrase,
              itemText,
              tag,
              role,
              selector,
              htmlSnippet,
              box,
              flagReason: null,
            });

            if (phrase === 'end of document') {
              break;
            }
            if (i === maxSteps - 1) {
              truncated = true;
              break;
            }
            await sr.next();
          }
        } finally {
          await sr.stop().catch(() => {});
        }

        return { truncated, steps };
      },
      { maxH: dimensions.height, maxW: 1280 }
    );

    const existingSelectors = new Set(
      existingIssues.map((i) => i.selector).filter((s): s is string => Boolean(s))
    );
    const findings = analyzeScreenReaderSteps(rawSteps.steps, existingSelectors);

    const newIssues: ScannedIssueInput[] = [];
    let issueNum = startIssueNumber;

    // Limit extra SR review items to top 20 so reports stay concise and actionable
    for (const finding of findings.slice(0, 20)) {
      issueNum += 1;
      let croppedBox: BoundingBox | null = null;
      let screenshotPath: string | null = null;
      let screenshotAlt: string | null = null;

      if (finding.box) {
        try {
          const cropHeight = Math.min(800, dimensions.height);
          const maxTop = Math.max(0, dimensions.height - cropHeight);
          const cropTop = Math.max(0, Math.min(maxTop, Math.round(finding.box.y - 240)));
          const croppedPng = await sharp(previewPng)
            .extract({
              left: 0,
              top: cropTop,
              width: 1280,
              height: cropHeight,
            })
            .png()
            .toBuffer();

          croppedBox = {
            x: finding.box.x,
            y: Math.max(0, finding.box.y - cropTop),
            width: finding.box.width,
            height: Math.min(cropHeight - 8, finding.box.height),
          };

          const annotated = await annotatePngWithBoxes(croppedPng, [
            {
              issueNumber: issueNum,
              box: croppedBox,
              severity: finding.severity,
            },
          ]);
          const filename = `issue-${issueNum}.png`;
          fs.writeFileSync(path.join(scanArtifactsDir, filename), annotated);
          screenshotPath = path.join(scanId, filename);
          screenshotAlt = `Annotated screenshot for issue #${issueNum} (${finding.severity}): ${finding.title} at selector ${finding.selector}, highlighted inside numbered box #${issueNum}.`;
        } catch {
          croppedBox = null;
          screenshotPath = null;
          screenshotAlt = null;
        }
      }

      newIssues.push({
        issueNumber: issueNum,
        category: 'needs_review',
        ruleId: finding.ruleId,
        title: finding.title,
        description: finding.description,
        standardRef: finding.standardRef,
        severity: finding.severity,
        sourceEngine: `guidepup-virtual-sr v${virtualSrPkgJson.version}`,
        isCustomRule: false,
        selector: finding.selector,
        htmlSnippet: finding.htmlSnippet,
        pageNumber: null,
        objectContext: null,
        box: croppedBox,
        screenshotPath,
        screenshotAlt,
        remediation: finding.remediation,
        helpUrl: finding.helpUrl,
      });
    }

    return {
      trace: {
        engine: `Guidepup Virtual Screen Reader v${virtualSrPkgJson.version}`,
        previewImageUrl: `/api/assets/${encodeURIComponent(scanId)}/${previewFile}`,
        previewWidth: 1280,
        previewHeight: dimensions.height,
        truncated: rawSteps.truncated,
        steps: rawSteps.steps,
      },
      issues: newIssues,
    };
  } catch {
    return { trace: null, issues: [] };
  }
}
