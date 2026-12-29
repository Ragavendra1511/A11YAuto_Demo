import { createRequire } from 'node:module';
import { AxeBuilder } from '@axe-core/playwright';
import { launchChromiumBrowser } from './browserLauncher.js';
import type { CustomRuleRecord } from '../types.js';

const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');

export interface WebRuleDefinition {
  // Declarative shorthand
  selector?: string;
  forbiddenExactText?: string[];
  requiredAttribute?: string;
  disallowedSelector?: string;
  // Native axe-core custom rule & check format
  rule?: {
    id?: string;
    selector?: string;
    any?: string[];
    all?: string[];
    none?: string[];
    tags?: string[];
    impact?: string;
    metadata?: Record<string, unknown>;
  };
  checks?: Array<{
    id: string;
    evaluate: string;
    options?: unknown;
    metadata?: Record<string, unknown>;
  }>;
}

export interface PdfRuleDefinition {
  requireNonEmptyMetadata?: string[];
}

export function parseCustomRuleDefinition(
  rule: Pick<CustomRuleRecord, 'definitionJson'>
): WebRuleDefinition & PdfRuleDefinition {
  try {
    return JSON.parse(rule.definitionJson) as WebRuleDefinition & PdfRuleDefinition;
  } catch {
    return {};
  }
}

export function buildAxeSourceWithCustomRules(
  baseAxeSource: string,
  rules: CustomRuleRecord[]
): { axeSource: string; customRuleMap: Map<string, CustomRuleRecord> } {
  const customRuleMap = new Map<string, CustomRuleRecord>();
  const axeRules: Array<Record<string, unknown>> = [];
  const axeCheckDefs: string[] = [];

  for (const rule of rules) {
    if (!rule.enabled || rule.type !== 'web') continue;
    const def = parseCustomRuleDefinition(rule);
    customRuleMap.set(rule.ruleCode, rule);

    // 1. Native axe-core custom rule + checks format
    if (def.rule && Array.isArray(def.checks)) {
      for (const chk of def.checks) {
        axeCheckDefs.push(
          `{ id: ${JSON.stringify(chk.id)}, options: ${JSON.stringify(chk.options ?? {})}, evaluate: ${chk.evaluate}, metadata: ${JSON.stringify(
            chk.metadata ?? {
              messages: {
                pass: 'Custom check passed',
                fail: rule.description,
                incomplete: 'Needs review',
              },
            }
          )} }`
        );
      }

      axeRules.push({
        id: rule.ruleCode,
        selector: def.rule.selector || '*',
        any: def.rule.any || [],
        all: def.rule.all || [],
        none: def.rule.none || [],
        tags: ['custom-rule'],
        impact: rule.severity,
        metadata: {
          help: rule.title,
          description: rule.description,
          helpUrl: rule.helpUrl || undefined,
          ...(def.rule.metadata || {}),
        },
      });
      continue;
    }

    // 2. Declarative rule compiled into native axe-core check + rule format
    const checkId = `custom-check-${rule.ruleCode}`;
    const selector = def.disallowedSelector || def.selector || '*';

    let evaluateFn: string;
    if (def.disallowedSelector) {
      evaluateFn = `function() { return false; }`;
    } else if (Array.isArray(def.forbiddenExactText) && def.forbiddenExactText.length > 0) {
      const forbiddenList = JSON.stringify(def.forbiddenExactText.map((s) => s.toLowerCase().trim()));
      evaluateFn = `function(node) {
        var forbidden = ${forbiddenList};
        var ariaLabel = (node.getAttribute('aria-label') || '').trim().toLowerCase();
        if (ariaLabel) return true;
        var text = (node.textContent || '').trim().toLowerCase();
        return forbidden.indexOf(text) === -1;
      }`;
    } else if (def.requiredAttribute) {
      const attr = JSON.stringify(def.requiredAttribute);
      evaluateFn = `function(node) { return node.hasAttribute(${attr}); }`;
    } else {
      evaluateFn = `function() { return true; }`;
    }

    axeCheckDefs.push(
      `{ id: ${JSON.stringify(checkId)}, evaluate: ${evaluateFn}, metadata: { messages: { pass: 'Custom rule check passed', fail: ${JSON.stringify(
        rule.remediation || rule.description
      )}, incomplete: 'Needs manual review' } } }`
    );

    axeRules.push({
      id: rule.ruleCode,
      selector,
      all: [checkId],
      tags: ['custom-rule'],
      impact: rule.severity,
      metadata: {
        help: rule.title,
        description: rule.description,
        helpUrl: rule.helpUrl || undefined,
      },
    });
  }

  if (axeRules.length === 0) {
    return { axeSource: baseAxeSource, customRuleMap };
  }

  const configScript = `\n;(function(){ if (typeof axe !== 'undefined' && axe.configure) { axe.configure({ checks: [${axeCheckDefs.join(
    ','
  )}], rules: ${JSON.stringify(axeRules)} }); } })();\n`;

  return {
    axeSource: baseAxeSource + configScript,
    customRuleMap,
  };
}

export function getBaseAxeSource(fsRead: (p: string) => string): string {
  return fsRead(axePath);
}

/**
 * Verifies a custom rule against passing and failing test samples/files using the real engine logic.
 */
export async function verifyCustomRuleSamples(rule: {
  ruleCode: string;
  title: string;
  type: 'web' | 'pdf';
  severity: CustomRuleRecord['severity'];
  standardRef: string;
  description: string;
  remediation: string;
  helpUrl?: string | null;
  version: string;
  definitionJson: string;
  passingTestSample: string;
  failingTestSample: string;
}): Promise<{ valid: boolean; reason?: string }> {
  if (!rule.passingTestSample.trim() || !rule.failingTestSample.trim()) {
    return {
      valid: false,
      reason: 'Both a passing test sample/file and a failing test sample/file are required before enabling.',
    };
  }

  try {
    JSON.parse(rule.definitionJson);
  } catch {
    return { valid: false, reason: 'Rule definition must be valid JSON.' };
  }

  if (rule.type === 'pdf') {
    const def = parseCustomRuleDefinition({ definitionJson: rule.definitionJson });
    const requiredKeys = def.requireNonEmptyMetadata || [];
    if (requiredKeys.length === 0) {
      return { valid: true };
    }
    const key = requiredKeys[0];
    const passOk = rule.passingTestSample.includes(key);
    const failTriggered = !rule.failingTestSample.includes(`/${key} (`);
    if (!passOk) {
      return { valid: false, reason: `Passing PDF sample did not include /${key} metadata.` };
    }
    if (!failTriggered) {
      return { valid: false, reason: `Failing PDF sample must omit /${key} metadata.` };
    }
    return { valid: true };
  }

  // Real Playwright + axe-core verification for web custom rules
  const fs = await import('node:fs');
  const baseAxe = fs.readFileSync(axePath, 'utf8');
  const syntheticRule: CustomRuleRecord = {
    id: 'verify',
    ruleCode: rule.ruleCode || 'custom-verify-rule',
    title: rule.title || 'Custom verify rule',
    type: 'web',
    severity: rule.severity || 'moderate',
    standardRef: rule.standardRef || 'WCAG 2.2',
    description: rule.description || 'Custom rule verification',
    remediation: rule.remediation || 'Fix issue',
    helpUrl: rule.helpUrl ?? null,
    version: rule.version || '1.0.0',
    enabled: true,
    definitionJson: rule.definitionJson,
    passingTestSample: rule.passingTestSample,
    failingTestSample: rule.failingTestSample,
    testVerified: false,
    createdBy: 'verifier',
    updatedAt: new Date().toISOString(),
  };

  const { axeSource } = buildAxeSourceWithCustomRules(baseAxe, [syntheticRule]);
  const browser = await launchChromiumBrowser(true);

  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    const wrapHtml = (snippet: string) =>
      snippet.toLowerCase().includes('<html')
        ? snippet
        : `<!doctype html><html lang="en"><head><title>Verify</title></head><body>${snippet}</body></html>`;

    await page.setContent(wrapHtml(rule.passingTestSample));
    const passRes = await new AxeBuilder({ page, axeSource })
      .withRules([syntheticRule.ruleCode])
      .analyze();
    const passCount = passRes.violations.length + passRes.incomplete.length;
    if (passCount > 0) {
      return {
        valid: false,
        reason: `Passing test file triggered ${passCount} finding(s) for ${syntheticRule.ruleCode}.`,
      };
    }

    await page.setContent(wrapHtml(rule.failingTestSample));
    const failRes = await new AxeBuilder({ page, axeSource })
      .withRules([syntheticRule.ruleCode])
      .analyze();
    const failCount = failRes.violations.length + failRes.incomplete.length;
    if (failCount === 0) {
      return {
        valid: false,
        reason: `Failing test file did not trigger any violation or review item for ${syntheticRule.ruleCode}. Check that "Rule definition JSON" matches the elements in your failing HTML file.`,
      };
    }

    return { valid: true };
  } finally {
    await browser.close();
  }
}
