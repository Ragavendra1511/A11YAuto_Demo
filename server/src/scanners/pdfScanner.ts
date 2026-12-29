import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import type { PdfEngineMode } from '../config.js';
import type {
  BoundingBox,
  CustomRuleRecord,
  IssueSeverity,
  PdfStandard,
  ScanStep,
  ScanSummary,
} from '../types.js';
import { ScanCancelledError, type ScannedIssueInput } from './webScanner.js';
import { parseCustomRuleDefinition } from './customRuleRunner.js';
import { mapVeraPdfClause } from './severityMapping.js';
import { loadPdfDocument, renderAnnotatedPdfPage, renderPdfPageToPng, type RenderedPdfPage } from './pdfRenderer.js';

export interface PdfScanResult {
  engineName: string;
  engineVersion: string;
  summary: ScanSummary;
  issues: ScannedIssueInput[];
}

const VERAPDF_PROFILE_MAP: Record<PdfStandard, string> = {
  pdfua1: 'ua1',
  pdfua2: 'ua2',
  wcag_pdf: 'wcag22',
};

export async function checkVeraPdfHealth(verapdfUrl: string): Promise<{
  reachable: boolean;
  version?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${verapdfUrl}/api/info`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { reachable: false };
    const text = await res.text();
    try {
      const json = JSON.parse(text) as { build?: { version?: string }; version?: string };
      return { reachable: true, version: json.version || json.build?.version || 'REST' };
    } catch {
      return { reachable: true, version: 'REST' };
    }
  } catch {
    return { reachable: false };
  }
}

function parseVeraPdfLocation(location?: string, context?: string): {
  pageNumber: number | null;
  pdfRect: [number, number, number, number] | null;
} {
  const combined = `${location || ''} ${context || ''}`;
  const pageMatch = combined.match(/pages\[(\d+)\]/i) || combined.match(/page\s*(\d+)/i);
  let pageNumber: number | null = null;
  if (pageMatch) {
    const rawIndex = Number(pageMatch[1]);
    // veraPDF uses 0-based pages[0]
    pageNumber = combined.includes('pages[') ? rawIndex + 1 : Math.max(1, rawIndex);
  }

  const rectMatch = combined.match(
    /\((-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\)/
  );
  let pdfRect: [number, number, number, number] | null = null;
  if (rectMatch) {
    pdfRect = [
      Number(rectMatch[1]),
      Number(rectMatch[2]),
      Number(rectMatch[3]),
      Number(rectMatch[4]),
    ];
  }

  return { pageNumber, pdfRect };
}

interface VeraPdfCheck {
  context?: string;
  errorMessage?: string;
  location?: string;
  status?: string;
}

interface VeraPdfRuleSummary {
  specification?: string;
  clause?: string;
  testNumber?: number | string;
  description?: string;
  ruleStatus?: string;
  checks?: VeraPdfCheck[];
}

interface VeraPdfReportPayload {
  report?: {
    jobs?: Array<{
      validationResult?: Array<{
        profileName?: string;
        compliant?: boolean;
        details?: {
          ruleSummaries?: VeraPdfRuleSummary[];
        };
      }>;
    }>;
  };
  validationResult?: {
    profileName?: string;
    compliant?: boolean;
    details?: {
      ruleSummaries?: VeraPdfRuleSummary[];
    };
  };
}

async function runWithVeraPdfRest(params: {
  scanId: string;
  pdfBuffer: Buffer;
  filename: string;
  standard: PdfStandard;
  verapdfUrl: string;
  verapdfVersion: string;
}): Promise<PdfScanResult> {
  const { scanId, pdfBuffer, filename, standard, verapdfUrl, verapdfVersion } = params;
  const profile = VERAPDF_PROFILE_MAP[standard] || 'ua1';

  const formData = new FormData();
  const blob = new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' });
  formData.append('file', blob, filename);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.verapdfTimeoutMs);
  const response = await fetch(`${verapdfUrl}/api/validate/${profile}`, {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: formData,
    signal: controller.signal,
  });
  clearTimeout(timer);

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`veraPDF REST returned HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const payload = (await response.json()) as VeraPdfReportPayload;
  const validationResult =
    payload.validationResult || payload.report?.jobs?.[0]?.validationResult?.[0];
  const ruleSummaries = validationResult?.details?.ruleSummaries || [];

  const pdfDoc = await loadPdfDocument(pdfBuffer);
  const pageCount = pdfDoc.numPages;
  const pageCache = new Map<number, RenderedPdfPage>();
  const getRenderedPage = async (pageNum: number): Promise<RenderedPdfPage> => {
    const clamped = Math.max(1, Math.min(pageCount, pageNum));
    let cached = pageCache.get(clamped);
    if (!cached) {
      cached = await renderPdfPageToPng(pdfDoc, clamped);
      pageCache.set(clamped, cached);
    }
    return cached;
  };

  const scanArtifactsDir = path.join(config.artifactsDir, scanId);
  fs.mkdirSync(scanArtifactsDir, { recursive: true });

  const issues: ScannedIssueInput[] = [];
  let issueNumber = 0;

  for (const rule of ruleSummaries) {
    if (rule.ruleStatus && rule.ruleStatus.toLowerCase() === 'passed') continue;
    const checks = rule.checks && rule.checks.length > 0 ? rule.checks : [{}];

    for (const check of checks.slice(0, 25)) {
      if (check.status && check.status.toLowerCase() === 'passed') continue;
      issueNumber += 1;

      const clause = rule.clause || '7.1';
      const mapped = mapVeraPdfClause(rule.specification || standard.toUpperCase(), clause, rule.testNumber);
      const { pageNumber, pdfRect } = parseVeraPdfLocation(check.location, check.context);
      const hasVisiblePage = pageNumber !== null && pageNumber >= 1 && pageNumber <= pageCount;

      let box: BoundingBox | null = null;
      let screenshotPath: string | null = null;
      let screenshotAlt: string | null = null;

      if (hasVisiblePage && pageNumber !== null) {
        const rendered = await getRenderedPage(pageNumber);
        let bannerText: string | undefined;
        if (pdfRect) {
          box = rendered.convertPdfRectToPixelBox(pdfRect);
        } else {
          // Page-level fallback highlight when veraPDF does not provide exact coordinates
          box = {
            x: 16,
            y: 64,
            width: rendered.pixelWidth - 32,
            height: rendered.pixelHeight - 80,
          };
          bannerText = `Page ${pageNumber} — Issue #${issueNumber} (page-level highlight)`;
        }

        const annotatedPng = await renderAnnotatedPdfPage(
          rendered,
          [{ issueNumber, box, severity: mapped.severity }],
          bannerText
        );
        const imgName = `pdf-issue-${issueNumber}.png`;
        fs.writeFileSync(path.join(scanArtifactsDir, imgName), annotatedPng);
        screenshotPath = path.join(scanId, imgName);
        screenshotAlt = `Annotated PDF page ${pageNumber} for issue #${issueNumber} (${mapped.severity}): ${mapped.title}, highlighted inside box #${issueNumber}.`;
      }

      issues.push({
        issueNumber,
        category: hasVisiblePage ? 'violation' : 'document_level',
        ruleId: `verapdf-${clause}${rule.testNumber ? `-${rule.testNumber}` : ''}`,
        title: mapped.title,
        description: check.errorMessage || rule.description || mapped.title,
        standardRef: mapped.standardRef,
        severity: mapped.severity,
        sourceEngine: 'verapdf',
        isCustomRule: false,
        selector: null,
        htmlSnippet: null,
        pageNumber,
        objectContext: check.context || check.location || 'Document catalog / structure root',
        box,
        screenshotPath,
        screenshotAlt,
        remediation: mapped.remediation,
        helpUrl: mapped.helpUrl,
      });
    }
  }

  return buildPdfScanResult({
    engineName: 'veraPDF REST',
    engineVersion: verapdfVersion,
    pageCount,
    issues,
  });
}

interface FallbackFinding {
  category: 'violation' | 'needs_review' | 'document_level';
  ruleId: string;
  title: string;
  description: string;
  standardRef: string;
  severity: IssueSeverity;
  pageNumber: number | null;
  objectContext: string;
  pdfRect: [number, number, number, number] | null;
  remediation: string;
  helpUrl: string;
}

function collectStructTreeIssues(
  node: unknown,
  findings: Array<{
    role: string;
    alt?: string;
    lang?: string;
    hasChildren: boolean;
  }>
): void {
  if (!node || typeof node !== 'object') return;
  const item = node as {
    role?: string;
    alt?: string;
    lang?: string;
    children?: unknown[];
  };
  if (item.role) {
    findings.push({
      role: item.role,
      alt: item.alt,
      lang: item.lang,
      hasChildren: Array.isArray(item.children) && item.children.length > 0,
    });
  }
  if (Array.isArray(item.children)) {
    for (const child of item.children) {
      collectStructTreeIssues(child, findings);
    }
  }
}

async function runWithBuiltInPdfAnalyzer(params: {
  scanId: string;
  pdfBuffer: Buffer;
  standard: PdfStandard;
}): Promise<PdfScanResult> {
  const { scanId, pdfBuffer, standard } = params;
  const pdfDoc = await loadPdfDocument(pdfBuffer);
  const pageCount = pdfDoc.numPages;

  const rawText = pdfBuffer.toString('latin1');
  const metadataResult = await pdfDoc.getMetadata().catch(() => null);
  const info = (metadataResult?.info || {}) as Record<string, unknown>;
  const xmpTitle = metadataResult?.metadata?.get?.('dc:title') || '';

  const hasStructTreeRoot = /\/StructTreeRoot\b/.test(rawText);
  const hasMarkedTrue = /\/Marked\s+true\b/.test(rawText);
  const langMatch = rawText.match(/\/Lang\s*\(([^)]+)\)/);
  const docLang = (info.Language as string | undefined) || langMatch?.[1] || '';
  const docTitle = String(info.Title || xmpTitle || '').trim();
  const hasDisplayDocTitle = /\/DisplayDocTitle\s+true\b/.test(rawText);

  const rawFindings: FallbackFinding[] = [];
  const standardLabel =
    standard === 'pdfua2' ? 'PDF/UA-2' : standard === 'wcag_pdf' ? 'WCAG 2.2 PDF' : 'PDF/UA-1';

  // 1. Document-level checks (no screenshot per PRD)
  if (!hasStructTreeRoot || !hasMarkedTrue) {
    rawFindings.push({
      category: 'document_level',
      ruleId: 'pdf-tagged-root',
      title: 'PDF document is not tagged for accessibility',
      description:
        'Missing /StructTreeRoot or /MarkInfo << /Marked true >> in the PDF catalog. Screen readers rely on tags to determine reading order, headings, lists, and tables.',
      standardRef: `${standardLabel} 7.1 (WCAG 1.3.1)`,
      severity: 'critical',
      pageNumber: null,
      objectContext: 'Document Catalog (/MarkInfo, /StructTreeRoot)',
      pdfRect: null,
      remediation:
        'Export the source document with accessibility tagging enabled, or run Auto-Tag and verify the reading order in Adobe Acrobat / PAC.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF1',
    });
  }

  if (!docLang) {
    rawFindings.push({
      category: 'document_level',
      ruleId: 'pdf-document-lang',
      title: 'Document primary language is not specified',
      description:
        'The PDF catalog does not define a /Lang entry (e.g., "en-US"). Assistive technologies need the document language to select the right pronunciation rules.',
      standardRef: `${standardLabel} 7.2 (WCAG 3.1.1)`,
      severity: 'serious',
      pageNumber: null,
      objectContext: 'Document Catalog (/Lang)',
      pdfRect: null,
      remediation: 'Set the primary BCP-47 language tag in Document Properties -> Advanced -> Language.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF16',
    });
  }

  if (!docTitle) {
    rawFindings.push({
      category: 'document_level',
      ruleId: 'pdf-document-title',
      title: 'Document title metadata is missing',
      description:
        'No document title was found in PDF Info (/Title) or XMP metadata (dc:title). Users navigating between tabs or windows cannot identify the document.',
      standardRef: `${standardLabel} 7.1 / Metadata (WCAG 2.4.2)`,
      severity: 'moderate',
      pageNumber: null,
      objectContext: 'Document Info / XMP Metadata (/Title)',
      pdfRect: null,
      remediation: 'Add a concise, descriptive title in Document Properties -> Description -> Title.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF18',
    });
  } else if (!hasDisplayDocTitle) {
    rawFindings.push({
      category: 'document_level',
      ruleId: 'pdf-display-doc-title',
      title: 'ViewerPreferences DisplayDocTitle is not enabled',
      description:
        'A title is present in metadata, but /ViewerPreferences /DisplayDocTitle is not set to true so PDF viewers may display the filename instead of the title.',
      standardRef: `${standardLabel} 7.1 (WCAG 2.4.2)`,
      severity: 'minor',
      pageNumber: null,
      objectContext: 'Document Catalog (/ViewerPreferences /DisplayDocTitle)',
      pdfRect: null,
      remediation: 'Enable "Display Document Title" in Initial View / ViewerPreferences.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF18',
    });
  }

  // 2. Page-level & element-level checks (with visual bounding boxes)
  const pageCache = new Map<number, RenderedPdfPage>();
  let lastHeadingLevel = 0;
  let totalHeadingsFound = 0;

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const viewBox = page.view as [number, number, number, number];
    const [vx0, vy0, vx1, vy1] = viewBox;

    const textContent = await page.getTextContent().catch(() => ({ items: [] }));
    const textItems = (textContent.items || []) as Array<{
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
    }>;
    const totalChars = textItems.reduce((acc, item) => acc + (item.str?.trim().length || 0), 0);

    const annotations = await page.getAnnotations().catch(() => []);
    for (const annot of annotations as Array<{
      subtype?: string;
      rect?: [number, number, number, number];
      url?: string;
      contents?: string;
      alternativeText?: string;
      fieldName?: string;
    }>) {
      const rect = annot.rect && annot.rect.length === 4 ? annot.rect : null;
      if (annot.subtype === 'Link') {
        const label = (annot.alternativeText || annot.contents || '').trim();
        if (!label && annot.url && /^https?:\/\//i.test(annot.url)) {
          // Check if overlapping text exists inside link rect
          const overlappingText = rect
            ? textItems
                .filter((ti) => {
                  const tx = ti.transform?.[4] ?? 0;
                  const ty = ti.transform?.[5] ?? 0;
                  return tx >= rect[0] - 8 && tx <= rect[2] + 8 && ty >= rect[1] - 8 && ty <= rect[3] + 8;
                })
                .map((ti) => ti.str || '')
                .join(' ')
                .trim()
            : '';

          if (!overlappingText || /^https?:\/\//i.test(overlappingText)) {
            rawFindings.push({
              category: 'needs_review',
              ruleId: 'pdf-link-purpose',
              title: 'Link annotation lacks descriptive text',
              description: `A link on page ${pageNum} points to "${annot.url}" without descriptive link text or alternative contents.`,
              standardRef: `${standardLabel} 7.18 (WCAG 2.4.4)`,
              severity: 'moderate',
              pageNumber: pageNum,
              objectContext: `Page ${pageNum} · Link Annotation (${annot.url})`,
              pdfRect: rect,
              remediation:
                'Replace raw URL text with descriptive link text and ensure the Link structure tag includes meaningful /Alt text.',
              helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF11',
            });
          }
        }
      }

      if (annot.subtype === 'Widget') {
        const tooltip = (annot.alternativeText || annot.contents || '').trim();
        if (!tooltip) {
          rawFindings.push({
            category: 'violation',
            ruleId: 'pdf-form-field-label',
            title: 'Interactive form field missing accessible tooltip (/TU)',
            description: `Form field "${annot.fieldName || 'unnamed'}" on page ${pageNum} does not define an accessible label (/TU).`,
            standardRef: `${standardLabel} 7.18 (WCAG 4.1.2 / 1.3.1)`,
            severity: 'serious',
            pageNumber: pageNum,
            objectContext: `Page ${pageNum} · Form Widget (${annot.fieldName || 'Widget'})`,
            pdfRect: rect,
            remediation:
              'Set the Tooltip (/TU) property on every form field to match its visible label.',
            helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF10',
          });
        }
      }
    }

    // Inspect page structure tree when tagged
    const structTree = await page.getStructTree().catch(() => null);
    const structNodes: Array<{ role: string; alt?: string; hasChildren: boolean }> = [];
    if (structTree) {
      collectStructTreeIssues(structTree, structNodes);
    }

    let missingFigureAltCount = 0;
    for (const node of structNodes) {
      const headingMatch = node.role.match(/^H([1-6])$/);
      if (headingMatch) {
        totalHeadingsFound++;
        const level = Number(headingMatch[1]);
        if (lastHeadingLevel > 0 && level > lastHeadingLevel + 1) {
          rawFindings.push({
            category: 'violation',
            ruleId: 'pdf-heading-order',
            title: `Skipped heading level (H${lastHeadingLevel} to H${level})`,
            description: `Page ${pageNum} jumps from H${lastHeadingLevel} directly to H${level}, breaking logical outline navigation.`,
            standardRef: `${standardLabel} 7.4 (WCAG 1.3.1 / 2.4.6)`,
            severity: 'moderate',
            pageNumber: pageNum,
            objectContext: `Page ${pageNum} · Structure element <${node.role}>`,
            pdfRect: [vx0 + 24, vy1 - 120, vx1 - 24, vy1 - 40],
            remediation: 'Adjust heading levels so they descend sequentially without skipping levels.',
            helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF9',
          });
        }
        lastHeadingLevel = level;
      }

      if (node.role === 'Figure' && (!node.alt || !node.alt.trim())) {
        missingFigureAltCount++;
      }
    }

    if (missingFigureAltCount > 0) {
      rawFindings.push({
        category: 'violation',
        ruleId: 'pdf-figure-alt',
        title: `${missingFigureAltCount} figure(s) missing alternative text (/Alt)`,
        description: `Page ${pageNum} contains ${missingFigureAltCount} tagged Figure element(s) with no /Alt description.`,
        standardRef: `${standardLabel} 7.3 (WCAG 1.1.1)`,
        severity: 'critical',
        pageNumber: pageNum,
        objectContext: `Page ${pageNum} · <Figure> structure element(s)`,
        pdfRect: [vx0 + 24, vy0 + 48, vx1 - 24, vy1 - 48],
        remediation:
          'Add concise /Alt text describing the information conveyed by each figure, or mark decorative graphics as Artifacts.',
        helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF1',
      });
    }

    // Detect image-only / scanned pages (no extractable text)
    if (totalChars === 0) {
      rawFindings.push({
        category: 'violation',
        ruleId: 'pdf-scanned-image-page',
        title: 'Page contains no extractable text (possible scanned image)',
        description: `Page ${pageNum} has zero extractable text characters. Screen readers cannot read rasterized page scans unless OCR and tags are applied.`,
        standardRef: `${standardLabel} 7.1 (WCAG 1.1.1 / 1.4.5)`,
        severity: 'critical',
        pageNumber: pageNum,
        objectContext: `Page ${pageNum} · Page content stream`,
        pdfRect: [vx0 + 20, vy0 + 20, vx1 - 20, vy1 - 20],
        remediation:
          'Run OCR (Optical Character Recognition) on scanned pages and apply proper structure tags and alt text.',
        helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF7',
      });
    }
  }

  if (hasStructTreeRoot && pageCount >= 2 && totalHeadingsFound === 0) {
    rawFindings.push({
      category: 'needs_review',
      ruleId: 'pdf-no-headings',
      title: 'Multi-page tagged PDF has no heading tags (H1-H6)',
      description: `This ${pageCount}-page document contains a structure tree but no H1-H6 heading tags, making navigation slower for screen reader users.`,
      standardRef: `${standardLabel} 7.4 (WCAG 2.4.6 / 2.4.10)`,
      severity: 'moderate',
      pageNumber: 1,
      objectContext: 'Document Structure Tree (Headings H1-H6)',
      pdfRect: null,
      remediation: 'Tag section headings using H1-H6 elements matching the visual hierarchy.',
      helpUrl: 'https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF9',
    });
  }

  const scanArtifactsDir = path.join(config.artifactsDir, scanId);
  fs.mkdirSync(scanArtifactsDir, { recursive: true });

  const issues: ScannedIssueInput[] = [];
  let issueNumber = 0;

  for (const finding of rawFindings) {
    issueNumber += 1;
    let box: BoundingBox | null = null;
    let screenshotPath: string | null = null;
    let screenshotAlt: string | null = null;

    if (finding.pageNumber !== null && finding.category !== 'document_level') {
      let rendered = pageCache.get(finding.pageNumber);
      if (!rendered) {
        rendered = await renderPdfPageToPng(pdfDoc, finding.pageNumber);
        pageCache.set(finding.pageNumber, rendered);
      }

      let bannerText: string | undefined;
      if (finding.pdfRect) {
        box = rendered.convertPdfRectToPixelBox(finding.pdfRect);
      } else {
        box = {
          x: 16,
          y: 64,
          width: rendered.pixelWidth - 32,
          height: rendered.pixelHeight - 80,
        };
        bannerText = `Page ${finding.pageNumber} — Issue #${issueNumber} (page-level highlight)`;
      }

      const annotatedPng = await renderAnnotatedPdfPage(
        rendered,
        [{ issueNumber, box, severity: finding.severity }],
        bannerText
      );
      const imgName = `pdf-issue-${issueNumber}.png`;
      fs.writeFileSync(path.join(scanArtifactsDir, imgName), annotatedPng);
      screenshotPath = path.join(scanId, imgName);
      screenshotAlt = `Annotated PDF page ${finding.pageNumber} for issue #${issueNumber} (${finding.severity}): ${finding.title}, highlighted inside numbered box #${issueNumber}.`;
    }

    issues.push({
      issueNumber,
      category: finding.category,
      ruleId: finding.ruleId,
      title: finding.title,
      description: finding.description,
      standardRef: finding.standardRef,
      severity: finding.severity,
      sourceEngine: 'pdf-fallback',
      isCustomRule: false,
      selector: null,
      htmlSnippet: null,
      pageNumber: finding.pageNumber,
      objectContext: finding.objectContext,
      box,
      screenshotPath,
      screenshotAlt,
      remediation: finding.remediation,
      helpUrl: finding.helpUrl,
    });
  }

  return buildPdfScanResult({
    engineName: 'AccessLens PDF/UA Structural Analyzer (veraPDF fallback)',
    engineVersion: 'pdfjs-dist 4.10 / structural-ua-v1',
    pageCount,
    issues,
  });
}

function buildPdfScanResult(input: {
  engineName: string;
  engineVersion: string;
  pageCount: number;
  issues: ScannedIssueInput[];
}): PdfScanResult {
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
  let documentLevelCount = 0;

  for (const issue of input.issues) {
    if (issue.category === 'violation') violationCount++;
    else if (issue.category === 'needs_review') needsReviewCount++;
    else if (issue.category === 'document_level') documentLevelCount++;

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

  return {
    engineName: input.engineName,
    engineVersion: input.engineVersion,
    summary: {
      totalIssues: input.issues.length,
      violationCount,
      needsReviewCount,
      documentLevelCount,
      validCount: 0,
      falsePositiveCount: 0,
      unreviewedCount: input.issues.length,
      bySeverity,
      byRule: Array.from(ruleMap.values()).sort((a, b) => b.count - a.count),
      pageCount: input.pageCount,
    },
    issues: input.issues,
  };
}

export async function runPdfScan(params: {
  scanId: string;
  uploadPath: string;
  filename: string;
  standard: PdfStandard;
  engineMode: PdfEngineMode;
  verapdfUrl: string;
  customRules?: CustomRuleRecord[];
  onStep?: (step: ScanStep) => void;
  isCancelled?: () => boolean;
}): Promise<PdfScanResult> {
  const {
    scanId,
    uploadPath,
    filename,
    standard,
    engineMode,
    verapdfUrl,
    customRules = [],
    onStep,
    isCancelled,
  } = params;

  const checkCancel = () => {
    if (isCancelled?.()) throw new ScanCancelledError();
  };

  onStep?.('loading');
  checkCancel();
  const pdfBuffer = fs.readFileSync(uploadPath);

  onStep?.('checking');
  checkCancel();

  let result: PdfScanResult;
  if (engineMode === 'verapdf' || engineMode === 'auto') {
    const health = await checkVeraPdfHealth(verapdfUrl);
    if (health.reachable) {
      onStep?.('capturing_screenshots');
      checkCancel();
      result = await runWithVeraPdfRest({
        scanId,
        pdfBuffer,
        filename,
        standard,
        verapdfUrl,
        verapdfVersion: health.version || 'REST',
      });
    } else if (engineMode === 'verapdf') {
      throw new Error(
        `veraPDF REST service at ${verapdfUrl} is not reachable and PDF engine mode is set to strict "verapdf".`
      );
    } else {
      onStep?.('capturing_screenshots');
      checkCancel();
      result = await runWithBuiltInPdfAnalyzer({
        scanId,
        pdfBuffer,
        standard,
      });
    }
  } else {
    onStep?.('capturing_screenshots');
    checkCancel();
    result = await runWithBuiltInPdfAnalyzer({
      scanId,
      pdfBuffer,
      standard,
    });
  }

  // Evaluate enabled custom PDF rules (F12)
  const enabledPdfRules = customRules.filter((r) => r.enabled && r.type === 'pdf');
  if (enabledPdfRules.length > 0) {
    const rawText = pdfBuffer.toString('latin1');
    const pdfDoc = await loadPdfDocument(pdfBuffer);
    const meta = await pdfDoc.getMetadata().catch(() => null);
    const info = (meta?.info || {}) as Record<string, unknown>;
    let nextNum = result.issues.length;

    for (const rule of enabledPdfRules) {
      const def = parseCustomRuleDefinition(rule);
      const requiredKeys = def.requireNonEmptyMetadata || [];
      for (const key of requiredKeys) {
        const infoVal = info[key] ? String(info[key]).trim() : '';
        const regexPresent = new RegExp(`/${key}\\s*\\([^)]+\\)`).test(rawText);
        if (!infoVal && !regexPresent) {
          nextNum += 1;
          result.issues.push({
            issueNumber: nextNum,
            category: 'document_level',
            ruleId: rule.ruleCode,
            title: rule.title,
            description: rule.description,
            standardRef: rule.standardRef,
            severity: rule.severity,
            sourceEngine: `custom-rule v${rule.version}`,
            isCustomRule: true,
            selector: null,
            htmlSnippet: null,
            pageNumber: null,
            objectContext: `Document Metadata (/${key})`,
            box: null,
            screenshotPath: null,
            screenshotAlt: null,
            remediation: rule.remediation,
            helpUrl: rule.helpUrl,
          });
        }
      }
    }

    result = buildPdfScanResult({
      engineName: result.engineName,
      engineVersion: result.engineVersion,
      pageCount: result.summary.pageCount || 1,
      issues: result.issues,
    });
  }

  return result;
}
