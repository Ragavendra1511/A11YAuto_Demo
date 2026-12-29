import type { IssueSeverity } from '../types.js';

export interface ScoreInputIssue {
  ruleId?: string;
  severity: IssueSeverity;
  category: 'violation' | 'needs_review' | 'document_level';
  reviewStatus?: 'unreviewed' | 'valid' | 'false_positive';
}

const RULE_WEIGHT: Record<IssueSeverity, number> = {
  critical: 10,
  serious: 7,
  moderate: 3,
  minor: 1,
};

const SEVERITY_RANK: Record<IssueSeverity, number> = {
  critical: 4,
  serious: 3,
  moderate: 2,
  minor: 1,
};

/**
 * Computes a Lighthouse-style rule-weighted automated-check score (0-100) for web scans only.
 * Groups violations by rule so repeated instances of a single template issue do not collapse
 * the score to 0, while still scaling mildly with instance volume.
 * Explicitly NOT a WCAG conformance score; manual testing is always required.
 */
export function computeAutomatedCheckScore(
  issues: ScoreInputIssue[],
  passesCount: number
): number {
  const activeViolations = issues.filter(
    (issue) => issue.category === 'violation' && issue.reviewStatus !== 'false_positive'
  );

  if (activeViolations.length === 0) {
    return 100;
  }

  if (passesCount <= 0) {
    return 0;
  }

  const ruleGroups = new Map<string, { severity: IssueSeverity; count: number }>();
  for (let i = 0; i < activeViolations.length; i++) {
    const issue = activeViolations[i];
    const key = issue.ruleId || `__anon_${i}`;
    const existing = ruleGroups.get(key);
    if (existing) {
      existing.count += 1;
      if (SEVERITY_RANK[issue.severity] > SEVERITY_RANK[existing.severity]) {
        existing.severity = issue.severity;
      }
    } else {
      ruleGroups.set(key, { severity: issue.severity, count: 1 });
    }
  }

  let failedWeight = 0;
  for (const group of ruleGroups.values()) {
    const baseWeight = RULE_WEIGHT[group.severity] ?? 3;
    const instanceFactor = 1 + Math.min(0.5, Math.log10(group.count) * 0.25);
    failedWeight += baseWeight * instanceFactor;
  }

  const passedWeight = passesCount * 5;
  const score = (passedWeight / (passedWeight + failedWeight)) * 100;
  return Math.max(0, Math.min(100, Math.round(score)));
}
