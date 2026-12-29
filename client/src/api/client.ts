import type {
  AdminOverview,
  AuthSessionType,
  CustomRuleRecord,
  IssueRecord,
  IssueSeverity,
  PdfStandard,
  ReviewStatus,
  SavedSession,
  ScanBatchRecord,
  ScanCompareResult,
  ScanRecord,
  ScanStatus,
  ScanSummary,
  ScanType,
  User,
  UserRole,
  WebStandard,
} from '../types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error((errBody as { error?: string }).error || `Request failed (${res.status})`);
  }

  return res.json() as Promise<T>;
}

export const api = {
  // Auth
  login(email: string, password: string) {
    return request<{ user: User; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },
  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  me() {
    return request<{ user: User }>('/api/auth/me');
  },

  // Scans & History
  listScans(params?: {
    limit?: number;
    search?: string;
    type?: ScanType | '';
    status?: ScanStatus | '';
    sortBy?: 'created_at' | 'target' | 'type' | 'status';
    sortDir?: 'asc' | 'desc';
  }) {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.search) qs.set('search', params.search);
    if (params?.type) qs.set('type', params.type);
    if (params?.status) qs.set('status', params.status);
    if (params?.sortBy) qs.set('sortBy', params.sortBy);
    if (params?.sortDir) qs.set('sortDir', params.sortDir);
    const query = qs.toString();
    return request<{ scans: ScanRecord[] }>(`/api/scans${query ? `?${query}` : ''}`);
  },
  startWebScan(
    url: string,
    standard: WebStandard,
    options?: { authSessionJson?: string; savedSessionId?: string }
  ) {
    return request<{ scan: ScanRecord }>('/api/scans/web', {
      method: 'POST',
      body: JSON.stringify({
        url,
        standard,
        authSessionJson: options?.authSessionJson,
        savedSessionId: options?.savedSessionId,
      }),
    });
  },
  startBatchScan(
    urls: string[],
    standard: WebStandard,
    options?: { name?: string; authSessionJson?: string; savedSessionId?: string }
  ) {
    return request<{ batch: ScanBatchRecord; scans: ScanRecord[] }>('/api/scans/batch', {
      method: 'POST',
      body: JSON.stringify({
        urls,
        standard,
        name: options?.name,
        authSessionJson: options?.authSessionJson,
        savedSessionId: options?.savedSessionId,
      }),
    });
  },
  listBatches() {
    return request<{ batches: ScanBatchRecord[] }>('/api/scans/batches');
  },
  getBatch(batchId: string) {
    return request<{ batch: ScanBatchRecord; scans: ScanRecord[] }>(
      `/api/scans/batches/${encodeURIComponent(batchId)}`
    );
  },
  cancelBatch(batchId: string) {
    return request<{ cancelledCount: number; scans: ScanRecord[] }>(
      `/api/scans/batches/${encodeURIComponent(batchId)}/cancel`,
      { method: 'POST' }
    );
  },
  compareScans(baselineId: string, targetId: string) {
    return request<ScanCompareResult>(
      `/api/scans/compare?baseline=${encodeURIComponent(baselineId)}&target=${encodeURIComponent(
        targetId
      )}`
    );
  },
  listSessions() {
    return request<{ sessions: SavedSession[] }>('/api/sessions');
  },
  createSession(payload: {
    name: string;
    authType: AuthSessionType;
    targetHint: string;
    payload: unknown;
  }) {
    return request<{ session: SavedSession }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  deleteSession(id: string) {
    return request<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  startPdfScan(file: File, standard: PdfStandard) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('standard', standard);
    return request<{ scan: ScanRecord }>('/api/scans/pdf', {
      method: 'POST',
      body: formData,
    });
  },
  getScan(id: string) {
    return request<{ scan: ScanRecord; issues: IssueRecord[] }>(`/api/scans/${encodeURIComponent(id)}`);
  },
  cancelScan(id: string) {
    return request<{ scan: ScanRecord }>(`/api/scans/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    });
  },
  deleteScan(id: string) {
    return request<{ ok: boolean }>(`/api/scans/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // Issue review & Jira
  reviewIssue(
    issueId: string,
    payload: { reviewStatus?: ReviewStatus; testerNotes?: string }
  ) {
    return request<{ issue: IssueRecord; summary: ScanSummary | null; automatedScore: number | null }>(
      `/api/issues/${encodeURIComponent(issueId)}/review`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },
  createJiraDefect(issueId: string) {
    return request<{ issue: IssueRecord; jiraIssueKey: string; jiraIssueUrl: string }>(
      `/api/issues/${encodeURIComponent(issueId)}/jira`,
      { method: 'POST' }
    );
  },
  bulkCreateJiraDefects(issueIds: string[]) {
    return request<{
      created: Array<{ issueId: string; jiraIssueKey: string; jiraIssueUrl: string; issue: IssueRecord }>;
      skipped: Array<{ issueId: string; reason: string }>;
    }>('/api/issues/jira/bulk', {
      method: 'POST',
      body: JSON.stringify({ issueIds }),
    });
  },

  // Custom Rules (Admin)
  listRules() {
    return request<{ rules: CustomRuleRecord[] }>('/api/rules');
  },
  verifyRule(payload: {
    ruleCode: string;
    title: string;
    type: ScanType;
    severity: IssueSeverity;
    standardRef: string;
    description: string;
    remediation: string;
    version: string;
    definitionJson: string;
    passingTestSample: string;
    failingTestSample: string;
  }) {
    return request<{ valid: boolean }>('/api/rules/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  createRule(payload: {
    ruleCode: string;
    title: string;
    type: ScanType;
    severity: IssueSeverity;
    standardRef: string;
    description: string;
    remediation: string;
    version: string;
    definitionJson: string;
    passingTestSample: string;
    failingTestSample: string;
    enabled: boolean;
  }) {
    return request<{ rule: CustomRuleRecord }>('/api/rules', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  updateRule(id: string, patch: { enabled?: boolean }) {
    return request<{ rule: CustomRuleRecord }>(`/api/rules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  deleteRule(id: string) {
    return request<{ ok: boolean }>(`/api/rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // Admin
  getAdminOverview() {
    return request<AdminOverview>('/api/admin/overview');
  },
  createUser(payload: { email: string; name: string; role: UserRole; password: string }) {
    return request<{ user: User }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  updateUser(id: string, patch: { role?: UserRole; isActive?: boolean }) {
    return request<{ user: User }>(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  addAllowlist(pattern: string, note: string) {
    return request('/api/admin/allowlist', {
      method: 'POST',
      body: JSON.stringify({ pattern, note }),
    });
  },
  removeAllowlist(id: string) {
    return request(`/api/admin/allowlist/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  updateSettings(patch: {
    retentionDays?: number;
    pdfEngineMode?: 'auto' | 'verapdf' | 'fallback';
    verapdfUrl?: string;
    jiraBaseUrl?: string;
    jiraProjectKey?: string;
    jiraIssueType?: string;
    jiraEmail?: string;
    jiraApiToken?: string;
  }) {
    return request('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  runRetention() {
    return request<{ deletedCount: number; retentionDays: number }>('/api/admin/retention/run', {
      method: 'POST',
    });
  },
  testJiraConnection() {
    return request<{ ok: boolean; account: string }>('/api/admin/jira/test', {
      method: 'POST',
    });
  },
};
