import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Frame, Page } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { config } from '../config.js';
import { validateScanTargetUrl } from '../security/urlValidator.js';
import { computeAutomatedCheckScore } from '../reports/scoring.js';
import { annotatePngWithBoxes } from './imageAnnotator.js';
import { launchChromiumBrowser } from './browserLauncher.js';
import { buildAxeSourceWithCustomRules } from './customRuleRunner.js';
import { runVirtualScreenReaderAudit } from './screenReaderRunner.js';
import type {
  AuthSessionType,
  BoundingBox,
  CustomRuleRecord,
  IssueCategory,
  IssueSeverity,
  ScanStep,
  ScanSummary,
  ScreenReaderTrace,
  WebStandard,
} from '../types.js';

const require = createRequire(import.meta.url);
const axePackageJson = require('axe-core/package.json') as { version: string };
const axeMinJsPath = require.resolve('axe-core/axe.min.js');

export class ScanCancelledError extends Error {
  constructor() {
    super('Scan was cancelled by user.');
    this.name = 'ScanCancelledError';
  }
}

const STANDARD_TAGS: Record<WebStandard, string[]> = {
  wcag22aa: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  wcag21aa: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  wcag22aaa: [
    'wcag2a',
    'wcag2aa',
    'wcag21a',
    'wcag21aa',
    'wcag22aa',
    'wcag2aaa',
    'wcag21aaa',
    'wcag22aaa',
  ],
};

function formatStandardRef(tags: string[]): string {
  const wcagTags = tags
    .filter((tag) => /^wcag\d{3,4}$/.test(tag))
    .map((tag) => {
      const digits = tag.slice(4);
      if (digits.length === 3) {
        return `WCAG ${digits[0]}.${digits[1]}.${digits[2]}`;
      }
      if (digits.length === 4) {
        return `WCAG ${digits[0]}.${digits[1]}.${digits.slice(2)}`;
      }
      return tag.toUpperCase();
    });

  if (wcagTags.length > 0) {
    return wcagTags.join(', ');
  }
  if (tags.includes('best-practice')) {
    return 'WCAG Best Practice';
  }
  return tags.slice(0, 2).join(', ') || 'WCAG 2.2';
}

function normalizeSeverity(impact: string | null | undefined): IssueSeverity {
  if (impact === 'critical' || impact === 'serious' || impact === 'moderate' || impact === 'minor') {
    return impact;
  }
  return 'moderate';
}

export interface ScannedIssueInput {
  issueNumber: number;
  category: IssueCategory;
  ruleId: string;
  title: string;
  description: string;
  standardRef: string;
  severity: IssueSeverity;
  sourceEngine: string;
  isCustomRule: boolean;
  selector: string | null;
  htmlSnippet: string | null;
  pageNumber: number | null;
  objectContext: string | null;
  box: BoundingBox | null;
  screenshotPath: string | null;
  screenshotAlt: string | null;
  remediation: string;
  helpUrl: string | null;
}

export interface WebScanResult {
  engineName: string;
  engineVersion: string;
  automatedScore: number;
  summary: ScanSummary;
  screenReaderTrace: ScreenReaderTrace | null;
  issues: ScannedIssueInput[];
}

type AxeTargetChain = Array<string | string[]>;

interface ResolvedTargetGeometry {
  found: boolean;
  visible: boolean;
  inViewport: boolean;
  box: BoundingBox | null;
}

async function inspectAxeTarget(
  page: Page,
  targetChain: AxeTargetChain,
  scrollIfNeeded: boolean
): Promise<ResolvedTargetGeometry> {
  if (targetChain.length === 0) {
    return { found: false, visible: false, inViewport: false, box: null };
  }

  let currentFrame: Frame = page.mainFrame();
  let offsetX = 0;
  let offsetY = 0;

  for (let i = 0; i < targetChain.length - 1; i++) {
    const frameSelector = targetChain[i];
    const segments = Array.isArray(frameSelector) ? frameSelector : [frameSelector];

    const frameInfo = await currentFrame.evaluate((segs: string[]) => {
      let root: Document | ShadowRoot = document;
      let el: Element | null = null;
      for (let s = 0; s < segs.length; s++) {
        el = root.querySelector(segs[s]);
        if (!el) return null;
        if (s < segs.length - 1) {
          if (!el.shadowRoot) return null;
          root = el.shadowRoot;
        }
      }
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return { left: rect.left, top: rect.top };
    }, segments);

    if (!frameInfo) {
      return { found: false, visible: false, inViewport: false, box: null };
    }

    offsetX += frameInfo.left;
    offsetY += frameInfo.top;

    const childHandle = await currentFrame.evaluateHandle((segs: string[]) => {
      let root: Document | ShadowRoot = document;
      let el: Element | null = null;
      for (let s = 0; s < segs.length; s++) {
        el = root.querySelector(segs[s]);
        if (!el) return null;
        if (s < segs.length - 1) {
          if (!el.shadowRoot) return null;
          root = el.shadowRoot;
        }
      }
      return el;
    }, segments);

    const frameElement = childHandle.asElement();
    const nextFrame = frameElement ? await frameElement.contentFrame() : null;
    await childHandle.dispose();
    if (!nextFrame) {
      return { found: false, visible: false, inViewport: false, box: null };
    }
    currentFrame = nextFrame;
  }

  const leafTarget = targetChain[targetChain.length - 1];
  const leafSegments = Array.isArray(leafTarget) ? leafTarget : [leafTarget];
  const viewport = page.viewportSize() || { width: 1280, height: 800 };

  return currentFrame.evaluate(
    ({
      segs,
      frameOffsetX,
      frameOffsetY,
      vpWidth,
      vpHeight,
      shouldScroll,
    }: {
      segs: string[];
      frameOffsetX: number;
      frameOffsetY: number;
      vpWidth: number;
      vpHeight: number;
      shouldScroll: boolean;
    }) => {
      let el: Element | null = null;
      {
        let root: Document | ShadowRoot = document;
        for (let i = 0; i < segs.length; i++) {
          try {
            el = root.querySelector(segs[i]);
          } catch {
            el = null;
            break;
          }
          if (!el) break;
          if (i < segs.length - 1) {
            if (!el.shadowRoot) {
              el = null;
              break;
            }
            root = el.shadowRoot;
          }
        }
      }

      if (!el) {
        return { found: false, visible: false, inViewport: false, box: null };
      }

      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity || '1') === 0
      ) {
        return { found: true, visible: false, inViewport: false, box: null };
      }

      let measured: {
        intersectsViewport: boolean;
        rawBox: { x: number; y: number; width: number; height: number };
      } | null = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt === 1) {
          if (!shouldScroll) break;
          el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        }

        const raw = el.getBoundingClientRect();
        if (raw.width < 1 || raw.height < 1) {
          measured = null;
          continue;
        }

        let left = raw.left;
        let top = raw.top;
        let right = raw.right;
        let bottom = raw.bottom;

        let parent: Node | null = el.parentNode;
        while (parent) {
          if (parent instanceof ShadowRoot) {
            parent = parent.host;
            continue;
          }
          if (!(parent instanceof Element)) break;
          if (parent === document.documentElement || parent === document.body) {
            parent = parent.parentNode;
            continue;
          }
          const pStyle = window.getComputedStyle(parent);
          const ox = pStyle.overflowX;
          const oy = pStyle.overflowY;
          if (
            ox === 'hidden' ||
            ox === 'clip' ||
            ox === 'auto' ||
            ox === 'scroll' ||
            oy === 'hidden' ||
            oy === 'clip' ||
            oy === 'auto' ||
            oy === 'scroll'
          ) {
            const pRect = parent.getBoundingClientRect();
            if (pRect.width > 0 && pRect.height > 0) {
              if (ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll') {
                left = Math.max(left, pRect.left);
                right = Math.min(right, pRect.right);
              }
              if (oy === 'hidden' || oy === 'clip' || oy === 'auto' || oy === 'scroll') {
                top = Math.max(top, pRect.top);
                bottom = Math.min(bottom, pRect.bottom);
              }
            }
          }
          parent = parent.parentNode;
        }

        const absLeft = left + frameOffsetX;
        const absTop = top + frameOffsetY;
        const absRight = right + frameOffsetX;
        const absBottom = bottom + frameOffsetY;

        if (absRight - absLeft < 2 || absBottom - absTop < 2) {
          measured = null;
          continue;
        }

        const intersectsViewport =
          absRight > 2 && absBottom > 2 && absLeft < vpWidth - 2 && absTop < vpHeight - 2;

        measured = {
          intersectsViewport,
          rawBox: {
            x: absLeft,
            y: absTop,
            width: absRight - absLeft,
            height: absBottom - absTop,
          },
        };

        if (measured.intersectsViewport) {
          break;
        }
      }

      if (!measured || !measured.intersectsViewport) {
        return {
          found: true,
          visible: Boolean(measured),
          inViewport: false,
          box: null,
        };
      }

      const clampedX = Math.max(0, Math.min(vpWidth - 12, Math.round(measured.rawBox.x)));
      const clampedY = Math.max(0, Math.min(vpHeight - 12, Math.round(measured.rawBox.y)));
      const clampedW = Math.max(
        12,
        Math.min(vpWidth - clampedX, Math.round(measured.rawBox.width))
      );
      const clampedH = Math.max(
        12,
        Math.min(vpHeight - clampedY, Math.round(measured.rawBox.height))
      );

      return {
        found: true,
        visible: true,
        inViewport: true,
        box: {
          x: clampedX,
          y: clampedY,
          width: clampedW,
          height: clampedH,
        },
      };
    },
    {
      segs: leafSegments,
      frameOffsetX: offsetX,
      frameOffsetY: offsetY,
      vpWidth: viewport.width,
      vpHeight: viewport.height,
      shouldScroll: scrollIfNeeded,
    }
  );
}

interface ParsedAuthSession {
  authType?: AuthSessionType;
  headers?: Record<string, string>;
  cookies?: Array<{
    name: string;
    value: string;
    domain?: string;
    path?: string;
    url?: string;
  }>;
  origins?: Array<{
    origin: string;
    localStorage: Array<{ name: string; value: string }>;
  }>;
  // Form login fields
  loginUrl?: string;
  usernameSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
  username?: string;
  password?: string;
  postLoginWaitMs?: number;
}

export async function runWebScan(params: {
  scanId: string;
  targetUrl: string;
  standard: WebStandard;
  allowlistPatterns: string[];
  authSessionJson?: string | null;
  customRules?: CustomRuleRecord[];
  onStep?: (step: ScanStep) => void;
  isCancelled?: () => boolean;
}): Promise<WebScanResult> {
  const {
    scanId,
    targetUrl,
    standard,
    allowlistPatterns,
    authSessionJson,
    customRules = [],
    onStep,
    isCancelled,
  } = params;

  const checkCancel = () => {
    if (isCancelled?.()) {
      throw new ScanCancelledError();
    }
  };

  onStep?.('loading');
  checkCancel();

  const initialValidation = await validateScanTargetUrl(targetUrl, allowlistPatterns);
  if (!initialValidation.valid || !initialValidation.normalizedUrl) {
    throw new Error(initialValidation.reason || 'URL failed security validation.');
  }

  const scanArtifactsDir = path.join(config.artifactsDir, scanId);
  fs.mkdirSync(scanArtifactsDir, { recursive: true });

  const browser = await launchChromiumBrowser(config.playwrightHeadless);

  try {
    let parsedAuth: ParsedAuthSession | null = null;
    if (authSessionJson) {
      try {
        parsedAuth = JSON.parse(authSessionJson) as ParsedAuthSession;
      } catch {
        throw new Error('Saved authentication session JSON is malformed.');
      }
    }

    const storageStatePayload =
      parsedAuth && (parsedAuth.authType === 'storage_state' || Array.isArray(parsedAuth.origins))
        ? {
            cookies: (parsedAuth.cookies || []).map((c) => ({
              name: c.name,
              value: c.value,
              domain: c.domain || new URL(initialValidation.normalizedUrl!).hostname,
              path: c.path || '/',
              expires: -1,
              httpOnly: false,
              secure: false,
              sameSite: 'Lax' as const,
            })),
            origins: parsedAuth.origins || [],
          }
        : undefined;

    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      ignoreHTTPSErrors: false,
      bypassCSP: true,
      extraHTTPHeaders: parsedAuth?.headers,
      storageState: storageStatePayload,
    });

    if (
      !storageStatePayload &&
      parsedAuth?.cookies &&
      Array.isArray(parsedAuth.cookies) &&
      parsedAuth.cookies.length > 0
    ) {
      const targetOrigin = new URL(initialValidation.normalizedUrl).origin;
      const preparedCookies = parsedAuth.cookies.map((c) => ({
        name: c.name,
        value: c.value,
        url: c.domain ? undefined : c.url || targetOrigin,
        domain: c.domain,
        path: c.domain ? c.path || '/' : undefined,
      }));
      await context.addCookies(preparedCookies);
    }

    const page = await context.newPage();

    await page.route('**/*', async (route) => {
      const req = route.request();
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
        const check = await validateScanTargetUrl(req.url(), allowlistPatterns);
        if (!check.valid) {
          await route.abort('accessdenied');
          return;
        }
      }
      await route.continue();
    });

    // Optional scripted form login before scanning target URL (F10)
    if (
      parsedAuth &&
      (parsedAuth.authType === 'form_login' || parsedAuth.loginUrl) &&
      parsedAuth.loginUrl &&
      parsedAuth.usernameSelector &&
      parsedAuth.passwordSelector &&
      parsedAuth.submitSelector
    ) {
      const loginValidation = await validateScanTargetUrl(parsedAuth.loginUrl, allowlistPatterns);
      if (!loginValidation.valid || !loginValidation.normalizedUrl) {
        throw new Error(loginValidation.reason || 'Login URL failed security validation.');
      }
      await page.goto(loginValidation.normalizedUrl, {
        waitUntil: 'load',
        timeout: config.scanTimeoutMs,
      });
      await page.fill(parsedAuth.usernameSelector, parsedAuth.username || '');
      await page.fill(parsedAuth.passwordSelector, parsedAuth.password || '');
      await Promise.all([
        page.waitForLoadState('load', { timeout: 10_000 }).catch(() => {}),
        page.click(parsedAuth.submitSelector),
      ]);
      await page.waitForTimeout(Math.min(5000, Math.max(300, parsedAuth.postLoginWaitMs ?? 800)));
      checkCancel();
    }

    await page.goto(initialValidation.normalizedUrl, {
      waitUntil: 'load',
      timeout: config.scanTimeoutMs,
    });

    checkCancel();
    try {
      await page.waitForLoadState('networkidle', { timeout: 4000 });
    } catch {
      // Dynamic pages with polling/analytics may never hit networkidle
    }
    await page.waitForTimeout(450);

    onStep?.('checking');
    checkCancel();

    const baseAxeSource = fs.readFileSync(axeMinJsPath, 'utf8');
    const { axeSource, customRuleMap } = buildAxeSourceWithCustomRules(baseAxeSource, customRules);

    const tags = [...(STANDARD_TAGS[standard] || STANDARD_TAGS.wcag22aa)];
    if (customRuleMap.size > 0) {
      tags.push('custom-rule');
    }

    const axeResults = await new AxeBuilder({ page, axeSource }).withTags(tags).analyze();

    interface PendingNodeCapture {
      issue: ScannedIssueInput;
      targetChain: AxeTargetChain;
    }

    const pendingItems: PendingNodeCapture[] = [];
    let issueNumber = 0;

    const collectAxeGroups = (
      groups: typeof axeResults.violations,
      category: IssueCategory
    ): void => {
      for (const rule of groups) {
        const customMeta = customRuleMap.get(rule.id);
        const standardRef = customMeta ? customMeta.standardRef : formatStandardRef(rule.tags || []);
        const severity = customMeta ? customMeta.severity : normalizeSeverity(rule.impact);

        for (const node of rule.nodes) {
          issueNumber += 1;
          const targetChain = (node.target || []) as AxeTargetChain;
          const rawSelector = targetChain
            .map((t) => (Array.isArray(t) ? t.join(' ') : String(t)))
            .join(' ');
          const selector = rawSelector || 'html';
          const htmlSnippet = (node.html || '').slice(0, 600);
          const remediation =
            (customMeta ? customMeta.remediation : node.failureSummary?.trim()) ||
            rule.description ||
            'Review and remediate according to WCAG guidance.';

          pendingItems.push({
            targetChain,
            issue: {
              issueNumber,
              category,
              ruleId: rule.id,
              title: customMeta ? customMeta.title : rule.help,
              description: customMeta ? customMeta.description : rule.description,
              standardRef,
              severity,
              sourceEngine: customMeta ? `axe-core (custom v${customMeta.version})` : 'axe-core',
              isCustomRule: Boolean(customMeta),
              selector,
              htmlSnippet,
              pageNumber: null,
              objectContext: null,
              box: null,
              screenshotPath: null,
              screenshotAlt: null,
              remediation,
              helpUrl: (customMeta ? customMeta.helpUrl : rule.helpUrl) || null,
            },
          });
        }
      }
    };

    collectAxeGroups(axeResults.violations, 'violation');
    collectAxeGroups(axeResults.incomplete, 'needs_review');

    onStep?.('capturing_screenshots');
    checkCancel();

    const saveAnnotatedScreenshot = async (
      item: PendingNodeCapture,
      box: BoundingBox
    ): Promise<void> => {
      const rawPng = await page.screenshot({ type: 'png' });
      const annotatedPng = await annotatePngWithBoxes(rawPng, [
        {
          issueNumber: item.issue.issueNumber,
          box,
          severity: item.issue.severity,
        },
      ]);
      const filename = `issue-${item.issue.issueNumber}.png`;
      fs.writeFileSync(path.join(scanArtifactsDir, filename), annotatedPng);
      item.issue.box = box;
      item.issue.screenshotPath = path.join(scanId, filename);
      item.issue.screenshotAlt = `Annotated screenshot for issue #${item.issue.issueNumber} (${item.issue.severity}): ${item.issue.title} at selector ${item.issue.selector}, highlighted inside numbered box #${item.issue.issueNumber}.`;
    };

    const deferredForScroll: PendingNodeCapture[] = [];
    for (const item of pendingItems) {
      checkCancel();
      const firstSeg = item.targetChain[0];
      if (item.targetChain.length === 0 || firstSeg === 'html' || firstSeg === ':root') {
        continue;
      }

      try {
        const geom = await inspectAxeTarget(page, item.targetChain, false);
        if (geom.inViewport && geom.box) {
          await saveAnnotatedScreenshot(item, geom.box);
        } else if (geom.found && geom.visible) {
          deferredForScroll.push(item);
        }
      } catch {
        deferredForScroll.push(item);
      }
    }

    for (const item of deferredForScroll) {
      checkCancel();
      try {
        const geom = await inspectAxeTarget(page, item.targetChain, true);
        if (geom.inViewport && geom.box) {
          await page.waitForTimeout(80);
          const confirmed = await inspectAxeTarget(page, item.targetChain, false);
          if (confirmed.inViewport && confirmed.box) {
            await saveAnnotatedScreenshot(item, confirmed.box);
          } else {
            await saveAnnotatedScreenshot(item, geom.box);
          }
        }
      } catch {
        // Keep issue details without screenshot if element vanished after scroll
      }
    }

    const axeIssues = pendingItems.map((p) => p.issue);

    // Run Guidepup Virtual Screen Reader simulation & reading-order review
    checkCancel();
    const srAudit = await runVirtualScreenReaderAudit({
      page,
      scanId,
      startIssueNumber: axeIssues.length,
      existingIssues: axeIssues,
    });
    const issues = [...axeIssues, ...srAudit.issues];

    const bySeverity: Record<IssueSeverity, number> = {
      critical: 0,
      serious: 0,
      moderate: 0,
      minor: 0,
    };
    const ruleMap = new Map<
      string,
      { ruleId: string; title: string; severity: IssueSeverity; standardRef: string; count: number }
    >();

    let violationCount = 0;
    let needsReviewCount = 0;

    for (const issue of issues) {
      if (issue.category === 'violation') violationCount++;
      if (issue.category === 'needs_review') needsReviewCount++;
      bySeverity[issue.severity]++;
      const existing = ruleMap.get(issue.ruleId);
      if (existing) {
        existing.count++;
      } else {
        ruleMap.set(issue.ruleId, {
          ruleId: issue.ruleId,
          title: issue.title,
          severity: issue.severity,
          standardRef: issue.standardRef,
          count: 1,
        });
      }
    }

    const passesCount = axeResults.passes.length;
    const automatedScore = computeAutomatedCheckScore(issues, passesCount);
    const axeVersion = axeResults.testEngine?.version || axePackageJson.version;

    return {
      engineName: 'Playwright + axe-core',
      engineVersion: `axe-core ${axeVersion} / Chromium ${browser.version()}`,
      automatedScore,
      screenReaderTrace: srAudit.trace,
      summary: {
        totalIssues: issues.length,
        violationCount,
        needsReviewCount,
        documentLevelCount: 0,
        validCount: 0,
        falsePositiveCount: 0,
        unreviewedCount: issues.length,
        bySeverity,
        byRule: Array.from(ruleMap.values()).sort((a, b) => b.count - a.count),
        passesCount,
      },
      issues,
    };
  } finally {
    await browser.close();
  }
}
