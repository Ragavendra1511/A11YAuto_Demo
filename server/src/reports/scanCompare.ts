import type { IssueRecord, ScanCompareResult, ScanRecord } from '../types.js';

function baseFingerprint(issue: IssueRecord, scanType: 'web' | 'pdf'): string {
  if (scanType === 'web') {
    return `${issue.category}::${issue.ruleId}::${issue.selector || 'html'}`;
  }
  return `${issue.category}::${issue.ruleId}::${issue.pageNumber ?? 'doc'}::${issue.objectContext || ''}`;
}

function buildIndexedList(
  issues: IssueRecord[],
  scanType: 'web' | 'pdf'
): Array<{ key: string; issue: IssueRecord }> {
  const counts = new Map<string, number>();
  const result: Array<{ key: string; issue: IssueRecord }> = [];

  for (const issue of issues) {
    if (issue.reviewStatus === 'false_positive') continue;
    const base = baseFingerprint(issue, scanType);
    const idx = counts.get(base) ?? 0;
    counts.set(base, idx + 1);
    result.push({ key: `${base}#${idx}`, issue });
  }
  return result;
}

export function compareTwoScans(
  baselineScan: ScanRecord,
  baselineIssues: IssueRecord[],
  targetScan: ScanRecord,
  targetIssues: IssueRecord[]
): ScanCompareResult {
  const baseIndexed = buildIndexedList(baselineIssues, baselineScan.type);
  const targetIndexed = buildIndexedList(targetIssues, targetScan.type);

  const baseKeys = new Set(baseIndexed.map((item) => item.key));
  const targetKeys = new Set(targetIndexed.map((item) => item.key));

  const newIssues: IssueRecord[] = [];
  const remainingIssues: IssueRecord[] = [];
  const fixedIssues: IssueRecord[] = [];

  for (const item of targetIndexed) {
    if (baseKeys.has(item.key)) {
      remainingIssues.push(item.issue);
    } else {
      newIssues.push(item.issue);
    }
  }

  for (const item of baseIndexed) {
    if (!targetKeys.has(item.key)) {
      fixedIssues.push(item.issue);
    }
  }

  const scoreDelta =
    baselineScan.automatedScore !== null && targetScan.automatedScore !== null
      ? targetScan.automatedScore - baselineScan.automatedScore
      : null;

  return {
    baselineScan,
    targetScan,
    scoreDelta,
    counts: {
      newCount: newIssues.length,
      fixedCount: fixedIssues.length,
      remainingCount: remainingIssues.length,
    },
    newIssues,
    fixedIssues,
    remainingIssues,
  };
}
