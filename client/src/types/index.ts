export type UserRole = 'tester' | 'administrator';

export type ScanType = 'web' | 'pdf';
export type WebStandard = 'wcag22aa' | 'wcag21aa' | 'wcag22aaa';
export type PdfStandard = 'pdfua1' | 'pdfua2' | 'wcag_pdf';
export type ScanStandard = WebStandard | PdfStandard;
export type ScanStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type ScanStep =
  | 'queued'
  | 'loading'
  | 'checking'
  | 'capturing_screenshots'
  | 'completed'
  | 'failed'
  | 'cancelled';
export type IssueSeverity = 'critical' | 'serious' | 'moderate' | 'minor';
export type IssueCategory = 'violation' | 'needs_review' | 'document_level';
export type ReviewStatus = 'unreviewed' | 'valid' | 'false_positive';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export interface ScanSummary {
  totalIssues: number;
  violationCount: number;
  needsReviewCount: number;
  documentLevelCount: number;
  validCount: number;
  falsePositiveCount: number;
  unreviewedCount: number;
  bySeverity: Record<IssueSeverity, number>;
  byRule: Array<{
    ruleId: string;
    title: string;
    severity: IssueSeverity;
    standardRef: string;
    count: number;
  }>;
  pageCount?: number;
  passesCount?: number;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenReaderStep {
  stepNumber: number;
  phrase: string;
  itemText: string;
  tag: string | null;
  role: string | null;
  selector: string | null;
  htmlSnippet: string | null;
  box: BoundingBox | null;
  flagReason: string | null;
}

export interface ScreenReaderTrace {
  engine: string;
  previewImageUrl: string | null;
  previewWidth: number;
  previewHeight: number;
  truncated: boolean;
  steps: ScreenReaderStep[];
}

export interface ScanRecord {
  id: string;
  batchId: string | null;
  type: ScanType;
  target: string;
  standard: ScanStandard;
  status: ScanStatus;
  progressStep: ScanStep;
  hasAuthSession: boolean;
  failureReason: string | null;
  engineName: string | null;
  engineVersion: string | null;
  automatedScore: number | null;
  summary: ScanSummary | null;
  screenReaderTrace: ScreenReaderTrace | null;
  uploadDeleted: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface ScanBatchRecord {
  id: string;
  name: string;
  standard: WebStandard;
  totalUrls: number;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface ScanCompareResult {
  baselineScan: ScanRecord;
  targetScan: ScanRecord;
  scoreDelta: number | null;
  counts: {
    newCount: number;
    fixedCount: number;
    remainingCount: number;
  };
  newIssues: IssueRecord[];
  fixedIssues: IssueRecord[];
  remainingIssues: IssueRecord[];
}

export interface IssueRecord {
  id: string;
  scanId: string;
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
  screenshotUrl: string | null;
  screenshotAlt: string | null;
  remediation: string;
  helpUrl: string | null;
  reviewStatus: ReviewStatus;
  testerNotes: string;
  jiraIssueKey: string | null;
  jiraIssueUrl: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

export interface AllowlistEntry {
  id: string;
  pattern: string;
  note: string;
  createdBy: string;
  createdAt: string;
}

export type AuthSessionType = 'headers_cookies' | 'storage_state' | 'form_login';

export interface SavedSession {
  id: string;
  name: string;
  authType: AuthSessionType;
  targetHint: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface CustomRuleRecord {
  id: string;
  ruleCode: string;
  title: string;
  type: ScanType;
  severity: IssueSeverity;
  standardRef: string;
  description: string;
  remediation: string;
  helpUrl: string | null;
  version: string;
  enabled: boolean;
  definitionJson: string;
  passingTestSample: string;
  failingTestSample: string;
  testVerified: boolean;
  createdBy: string;
  updatedAt: string;
}

export interface AdminOverview {
  users: User[];
  allowlist: AllowlistEntry[];
  settings: {
    retentionDays: number;
    pdfEngineMode: 'auto' | 'verapdf' | 'fallback';
    verapdfUrl: string;
    jiraConfigured: boolean;
    jiraBaseUrl: string;
    jiraProjectKey: string;
    jiraIssueType: string;
    jiraEmail: string;
  };
  engines: {
    web: { name: string; available: boolean };
    pdf: {
      mode: 'auto' | 'verapdf' | 'fallback';
      verapdfUrl: string;
      verapdfReachable: boolean;
      verapdfVersion: string | null;
      fallbackAvailable: boolean;
    };
  };
}
