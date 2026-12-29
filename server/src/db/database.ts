import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, ensureStorageDirs, type PdfEngineMode } from '../config.js';
import { computeAutomatedCheckScore } from '../reports/scoring.js';
import { decryptSecret, encryptSecret } from '../security/credentials.js';
import type {
  AllowlistEntry,
  AuthSessionType,
  BoundingBox,
  CustomRuleRecord,
  IssueCategory,
  IssueRecord,
  IssueSeverity,
  ReviewStatus,
  SavedSessionPublic,
  ScanBatchRecord,
  ScanRecord,
  ScanStandard,
  ScanStatus,
  ScanStep,
  ScanSummary,
  ScanType,
  ScreenReaderTrace,
  UserPublic,
  UserRole,
} from '../types.js';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export class AppDatabase {
  public readonly db: DatabaseSync;

  constructor(dbPath: string = config.dbPath) {
    ensureStorageDirs();
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedDefaults();
    this.recalculateCompletedWebScores();
  }

  private recalculateCompletedWebScores(): void {
    const rows = this.db
      .prepare("SELECT id FROM scans WHERE type = 'web' AND status = 'completed'")
      .all() as Array<{ id: string }>;
    for (const row of rows) {
      this.recomputeScanSummary(row.id);
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('tester', 'administrator')),
        password_hash TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS allowlist (
        id TEXT PRIMARY KEY,
        pattern TEXT NOT NULL UNIQUE,
        note TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_sessions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        auth_type TEXT NOT NULL CHECK(auth_type IN ('headers_cookies', 'storage_state', 'form_login')),
        target_hint TEXT NOT NULL DEFAULT '',
        encrypted_payload TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS custom_rules (
        id TEXT PRIMARY KEY,
        rule_code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('web', 'pdf')),
        severity TEXT NOT NULL CHECK(severity IN ('critical', 'serious', 'moderate', 'minor')),
        standard_ref TEXT NOT NULL,
        description TEXT NOT NULL,
        remediation TEXT NOT NULL,
        help_url TEXT,
        version TEXT NOT NULL DEFAULT '1.0.0',
        enabled INTEGER NOT NULL DEFAULT 0,
        definition_json TEXT NOT NULL,
        passing_test_sample TEXT NOT NULL DEFAULT '',
        failing_test_sample TEXT NOT NULL DEFAULT '',
        test_verified INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scan_batches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        standard TEXT NOT NULL,
        total_urls INTEGER NOT NULL,
        created_by TEXT NOT NULL,
        created_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scans (
        id TEXT PRIMARY KEY,
        batch_id TEXT,
        type TEXT NOT NULL CHECK(type IN ('web', 'pdf')),
        target TEXT NOT NULL,
        standard TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
        progress_step TEXT NOT NULL DEFAULT 'queued',
        auth_session_enc TEXT,
        failure_reason TEXT,
        engine_name TEXT,
        engine_version TEXT,
        automated_score INTEGER,
        summary_json TEXT,
        upload_path TEXT,
        upload_deleted INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS issues (
        id TEXT PRIMARY KEY,
        scan_id TEXT NOT NULL,
        issue_number INTEGER NOT NULL,
        category TEXT NOT NULL CHECK(category IN ('violation', 'needs_review', 'document_level')),
        rule_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        standard_ref TEXT NOT NULL,
        severity TEXT NOT NULL CHECK(severity IN ('critical', 'serious', 'moderate', 'minor')),
        source_engine TEXT NOT NULL,
        is_custom_rule INTEGER NOT NULL DEFAULT 0,
        selector TEXT,
        html_snippet TEXT,
        page_number INTEGER,
        object_context TEXT,
        box_json TEXT,
        screenshot_path TEXT,
        screenshot_alt TEXT,
        remediation TEXT NOT NULL,
        help_url TEXT,
        review_status TEXT NOT NULL DEFAULT 'unreviewed' CHECK(review_status IN ('unreviewed', 'valid', 'false_positive')),
        tester_notes TEXT NOT NULL DEFAULT '',
        jira_issue_key TEXT,
        jira_issue_url TEXT,
        reviewed_by TEXT,
        reviewed_at TEXT,
        FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_scans_created_at ON scans(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_issues_scan_id ON issues(scan_id, issue_number);
    `);

    // Migrate existing databases created before Phase 3/4/SR columns existed
    this.ensureColumn('scans', 'progress_step', "TEXT NOT NULL DEFAULT 'queued'");
    this.ensureColumn('scans', 'auth_session_enc', 'TEXT');
    this.ensureColumn('scans', 'batch_id', 'TEXT');
    this.ensureColumn('scans', 'sr_trace_json', 'TEXT');
    this.ensureColumn('issues', 'jira_issue_key', 'TEXT');
    this.ensureColumn('issues', 'jira_issue_url', 'TEXT');
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();
    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    if (countRow.cnt === 0) {
      const insertUser = this.db.prepare(
        `INSERT INTO users (id, email, name, role, password_hash, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      );
      insertUser.run(
        crypto.randomUUID(),
        config.seedAdminEmail.toLowerCase(),
        'AccessLens Admin',
        'administrator',
        hashPassword(config.seedAdminPassword),
        now
      );
      insertUser.run(
        crypto.randomUUID(),
        config.seedTesterEmail.toLowerCase(),
        'Ragav (Tester)',
        'tester',
        hashPassword(config.seedTesterPassword),
        now
      );
    }

    const rulesCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM custom_rules').get() as {
      cnt: number;
    };
    if (rulesCount.cnt === 0) {
      const insertRule = this.db.prepare(
        `INSERT INTO custom_rules (
          id, rule_code, title, type, severity, standard_ref, description,
          remediation, help_url, version, enabled, definition_json,
          passing_test_sample, failing_test_sample, test_verified, created_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      insertRule.run(
        crypto.randomUUID(),
        'team-generic-link-text',
        'Avoid generic "click here" or "read more" link text',
        'web',
        'moderate',
        'WCAG 2.4.4 (Team Rule)',
        'Links whose accessible text is only "click here", "read more", or "learn more" do not describe the destination out of context.',
        'Replace generic link labels with specific text describing the target page or action.',
        'https://www.w3.org/WAI/WCAG22/Understanding/link-purpose-in-context.html',
        '1.0.0',
        0,
        JSON.stringify({
          selector: 'a[href]',
          forbiddenExactText: ['click here', 'read more', 'learn more', 'more', 'here'],
        }),
        '<a href="/pricing">View AccessLens pricing</a>',
        '<a href="/pricing">Click here</a>',
        1,
        'system',
        now
      );
      insertRule.run(
        crypto.randomUUID(),
        'team-pdf-producer-check',
        'PDF requires explicit Creator/Producer metadata for audit traceability',
        'pdf',
        'minor',
        'PDF/UA-1 7.1 (Team Rule)',
        'Team publishing policy expects PDFs to include non-empty Producer metadata.',
        'Export the PDF using a compliant authoring tool that preserves Producer metadata.',
        'https://docs.verapdf.org/validation/pdfua-1/',
        '1.0.0',
        0,
        JSON.stringify({
          requireNonEmptyMetadata: ['Producer'],
        }),
        '/Producer (AccessLens Publisher)',
        'Missing /Producer metadata',
        1,
        'system',
        now
      );
    }

    const upsertSetting = this.db.prepare(
      `INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)`
    );
    upsertSetting.run('retention_days', String(config.retentionDays), now);
    upsertSetting.run('pdf_engine_mode', config.pdfEngineMode, now);
    upsertSetting.run('verapdf_url', config.verapdfUrl, now);
    upsertSetting.run('jira_base_url', '', now);
    upsertSetting.run('jira_project_key', '', now);
    upsertSetting.run('jira_issue_type', 'Bug', now);
    upsertSetting.run('jira_email', '', now);
    upsertSetting.run('jira_api_token_enc', '', now);
  }

  // --- Users ---
  findUserByEmail(email: string): (UserPublic & { passwordHash: string }) | null {
    const row = this.db
      .prepare('SELECT id, email, name, role, password_hash, is_active, created_at FROM users WHERE email = ?')
      .get(email.trim().toLowerCase()) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      role: row.role as UserRole,
      passwordHash: String(row.password_hash),
      isActive: Boolean(row.is_active),
      createdAt: String(row.created_at),
    };
  }

  findUserById(id: string): UserPublic | null {
    const row = this.db
      .prepare('SELECT id, email, name, role, is_active, created_at FROM users WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      role: row.role as UserRole,
      isActive: Boolean(row.is_active),
      createdAt: String(row.created_at),
    };
  }

  listUsers(): UserPublic[] {
    const rows = this.db
      .prepare('SELECT id, email, name, role, is_active, created_at FROM users ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      role: row.role as UserRole,
      isActive: Boolean(row.is_active),
      createdAt: String(row.created_at),
    }));
  }

  createUser(input: { email: string; name: string; role: UserRole; password: string }): UserPublic {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const email = input.email.trim().toLowerCase();
    this.db
      .prepare(
        `INSERT INTO users (id, email, name, role, password_hash, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      )
      .run(id, email, input.name.trim(), input.role, hashPassword(input.password), now);
    return {
      id,
      email,
      name: input.name.trim(),
      role: input.role,
      isActive: true,
      createdAt: now,
    };
  }

  updateUser(id: string, patch: { role?: UserRole; isActive?: boolean; name?: string }): UserPublic | null {
    const existing = this.findUserById(id);
    if (!existing) return null;
    const role = patch.role ?? existing.role;
    const isActive = patch.isActive ?? existing.isActive;
    const name = patch.name?.trim() || existing.name;
    this.db
      .prepare('UPDATE users SET role = ?, is_active = ?, name = ? WHERE id = ?')
      .run(role, isActive ? 1 : 0, name, id);
    return { ...existing, role, isActive, name };
  }

  // --- Settings & Credentials ---
  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setSetting(key: string, value: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, now);
  }

  getRuntimeSettings(): {
    retentionDays: number;
    pdfEngineMode: PdfEngineMode;
    verapdfUrl: string;
    jiraConfigured: boolean;
    jiraBaseUrl: string;
    jiraProjectKey: string;
    jiraIssueType: string;
    jiraEmail: string;
  } {
    const jiraBaseUrl = (this.getSetting('jira_base_url') || '').replace(/\/+$/, '');
    const jiraProjectKey = this.getSetting('jira_project_key') || '';
    const jiraIssueType = this.getSetting('jira_issue_type') || 'Bug';
    const jiraEmail = this.getSetting('jira_email') || '';
    const jiraTokenEnc = this.getSetting('jira_api_token_enc') || '';
    return {
      retentionDays: Math.max(1, Number(this.getSetting('retention_days') || config.retentionDays)),
      pdfEngineMode: (this.getSetting('pdf_engine_mode') || config.pdfEngineMode) as PdfEngineMode,
      verapdfUrl: (this.getSetting('verapdf_url') || config.verapdfUrl).replace(/\/+$/, ''),
      jiraConfigured: Boolean(jiraBaseUrl && jiraProjectKey && jiraEmail && jiraTokenEnc),
      jiraBaseUrl,
      jiraProjectKey,
      jiraIssueType,
      jiraEmail,
    };
  }

  getJiraCredentials(): {
    baseUrl: string;
    projectKey: string;
    issueType: string;
    email: string;
    apiToken: string;
  } | null {
    const settings = this.getRuntimeSettings();
    const enc = this.getSetting('jira_api_token_enc') || '';
    const apiToken = decryptSecret(enc);
    if (!settings.jiraBaseUrl || !settings.jiraProjectKey || !settings.jiraEmail || !apiToken) {
      return null;
    }
    return {
      baseUrl: settings.jiraBaseUrl,
      projectKey: settings.jiraProjectKey,
      issueType: settings.jiraIssueType || 'Bug',
      email: settings.jiraEmail,
      apiToken,
    };
  }

  setJiraApiToken(rawToken: string): void {
    this.setSetting('jira_api_token_enc', encryptSecret(rawToken));
  }

  // --- Allowlist ---
  listAllowlist(): AllowlistEntry[] {
    const rows = this.db
      .prepare('SELECT id, pattern, note, created_by, created_at FROM allowlist ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      pattern: String(row.pattern),
      note: String(row.note),
      createdBy: String(row.created_by),
      createdAt: String(row.created_at),
    }));
  }

  addAllowlistEntry(pattern: string, note: string, createdBy: string): AllowlistEntry {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const cleaned = pattern.trim().toLowerCase();
    this.db
      .prepare('INSERT INTO allowlist (id, pattern, note, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, cleaned, note.trim(), createdBy, now);
    return { id, pattern: cleaned, note: note.trim(), createdBy, createdAt: now };
  }

  removeAllowlistEntry(id: string): boolean {
    const result = this.db.prepare('DELETE FROM allowlist WHERE id = ?').run(id);
    return result.changes > 0;
  }

  // --- Saved Auth Sessions (F10) ---
  listSavedSessions(): SavedSessionPublic[] {
    const rows = this.db
      .prepare(
        'SELECT id, name, auth_type, target_hint, created_by, created_by_name, created_at FROM saved_sessions ORDER BY created_at DESC'
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      authType: row.auth_type as AuthSessionType,
      targetHint: String(row.target_hint || ''),
      createdBy: String(row.created_by),
      createdByName: String(row.created_by_name),
      createdAt: String(row.created_at),
    }));
  }

  createSavedSession(input: {
    name: string;
    authType: AuthSessionType;
    targetHint: string;
    payloadJson: string;
    createdBy: string;
    createdByName: string;
  }): SavedSessionPublic {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const encrypted = encryptSecret(input.payloadJson);
    this.db
      .prepare(
        `INSERT INTO saved_sessions (
          id, name, auth_type, target_hint, encrypted_payload, created_by, created_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name.trim(),
        input.authType,
        input.targetHint.trim(),
        encrypted,
        input.createdBy,
        input.createdByName,
        now
      );
    return {
      id,
      name: input.name.trim(),
      authType: input.authType,
      targetHint: input.targetHint.trim(),
      createdBy: input.createdBy,
      createdByName: input.createdByName,
      createdAt: now,
    };
  }

  getSavedSessionPayload(id: string): { authType: AuthSessionType; payloadJson: string } | null {
    const row = this.db
      .prepare('SELECT auth_type, encrypted_payload FROM saved_sessions WHERE id = ?')
      .get(id) as { auth_type: AuthSessionType; encrypted_payload: string } | undefined;
    if (!row) return null;
    const payloadJson = decryptSecret(row.encrypted_payload);
    if (!payloadJson) return null;
    return { authType: row.auth_type, payloadJson };
  }

  deleteSavedSession(id: string): boolean {
    const result = this.db.prepare('DELETE FROM saved_sessions WHERE id = ?').run(id);
    return result.changes > 0;
  }

  // --- Custom Rules (F12) ---
  listCustomRules(type?: ScanType, enabledOnly = false): CustomRuleRecord[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (type) {
      clauses.push('type = ?');
      params.push(type);
    }
    if (enabledOnly) {
      clauses.push('enabled = 1');
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM custom_rules ${where} ORDER BY updated_at DESC`)
      .all(...(params as Array<string | number>)) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCustomRuleRow(r));
  }

  getCustomRuleById(id: string): CustomRuleRecord | null {
    const row = this.db.prepare('SELECT * FROM custom_rules WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapCustomRuleRow(row) : null;
  }

  createCustomRule(input: {
    ruleCode: string;
    title: string;
    type: ScanType;
    severity: IssueSeverity;
    standardRef: string;
    description: string;
    remediation: string;
    helpUrl?: string | null;
    version: string;
    definitionJson: string;
    passingTestSample: string;
    failingTestSample: string;
    testVerified: boolean;
    enabled: boolean;
    createdBy: string;
  }): CustomRuleRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO custom_rules (
          id, rule_code, title, type, severity, standard_ref, description,
          remediation, help_url, version, enabled, definition_json,
          passing_test_sample, failing_test_sample, test_verified, created_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.ruleCode.trim(),
        input.title.trim(),
        input.type,
        input.severity,
        input.standardRef.trim(),
        input.description.trim(),
        input.remediation.trim(),
        input.helpUrl ?? null,
        input.version.trim() || '1.0.0',
        input.enabled ? 1 : 0,
        input.definitionJson,
        input.passingTestSample,
        input.failingTestSample,
        input.testVerified ? 1 : 0,
        input.createdBy,
        now
      );
    return this.getCustomRuleById(id)!;
  }

  updateCustomRule(
    id: string,
    patch: {
      enabled?: boolean;
      testVerified?: boolean;
      passingTestSample?: string;
      failingTestSample?: string;
      severity?: IssueSeverity;
      title?: string;
      version?: string;
    }
  ): CustomRuleRecord | null {
    const existing = this.getCustomRuleById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const enabled = patch.enabled ?? existing.enabled;
    const testVerified = patch.testVerified ?? existing.testVerified;
    const passingTestSample = patch.passingTestSample ?? existing.passingTestSample;
    const failingTestSample = patch.failingTestSample ?? existing.failingTestSample;
    const severity = patch.severity ?? existing.severity;
    const title = patch.title ?? existing.title;
    const version = patch.version ?? existing.version;

    this.db
      .prepare(
        `UPDATE custom_rules
         SET enabled = ?, test_verified = ?, passing_test_sample = ?, failing_test_sample = ?,
             severity = ?, title = ?, version = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        enabled ? 1 : 0,
        testVerified ? 1 : 0,
        passingTestSample,
        failingTestSample,
        severity,
        title,
        version,
        now,
        id
      );
    return this.getCustomRuleById(id);
  }

  deleteCustomRule(id: string): boolean {
    const result = this.db.prepare('DELETE FROM custom_rules WHERE id = ?').run(id);
    return result.changes > 0;
  }

  // --- Scans & Batches ---
  createScanBatch(input: {
    id: string;
    name: string;
    standard: ScanStandard;
    totalUrls: number;
    createdBy: string;
    createdByName: string;
  }): ScanBatchRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO scan_batches (id, name, standard, total_urls, created_by, created_by_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.name.trim(),
        input.standard,
        input.totalUrls,
        input.createdBy,
        input.createdByName,
        now
      );
    return this.getScanBatchById(input.id)!;
  }

  getScanBatchById(id: string): ScanBatchRecord | null {
    const row = this.db.prepare('SELECT * FROM scan_batches WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      name: String(row.name),
      standard: row.standard as ScanBatchRecord['standard'],
      totalUrls: Number(row.total_urls),
      createdBy: String(row.created_by),
      createdByName: String(row.created_by_name),
      createdAt: String(row.created_at),
    };
  }

  listScanBatches(limit = 50): ScanBatchRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM scan_batches ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      standard: row.standard as ScanBatchRecord['standard'],
      totalUrls: Number(row.total_urls),
      createdBy: String(row.created_by),
      createdByName: String(row.created_by_name),
      createdAt: String(row.created_at),
    }));
  }

  listScansByBatchId(batchId: string): ScanRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM scans WHERE batch_id = ? ORDER BY created_at ASC')
      .all(batchId) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapScanRow(row));
  }

  createScan(input: {
    id: string;
    batchId?: string | null;
    type: ScanType;
    target: string;
    standard: ScanStandard;
    uploadPath?: string | null;
    authSessionJson?: string | null;
    createdBy: string;
    createdByName: string;
  }): ScanRecord {
    const now = new Date().toISOString();
    const encAuth = input.authSessionJson ? encryptSecret(input.authSessionJson) : null;
    this.db
      .prepare(
        `INSERT INTO scans (
          id, batch_id, type, target, standard, status, progress_step, auth_session_enc, upload_path, upload_deleted,
          created_by, created_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, 'queued', 'queued', ?, ?, 0, ?, ?, ?)`
      )
      .run(
        input.id,
        input.batchId ?? null,
        input.type,
        input.target,
        input.standard,
        encAuth,
        input.uploadPath ?? null,
        input.createdBy,
        input.createdByName,
        now
      );
    return this.getScanById(input.id)!;
  }

  getScanAuthSession(id: string): string | null {
    const row = this.db.prepare('SELECT auth_session_enc FROM scans WHERE id = ?').get(id) as
      | { auth_session_enc: string | null }
      | undefined;
    if (!row?.auth_session_enc) return null;
    return decryptSecret(row.auth_session_enc) || null;
  }

  getScanById(id: string): ScanRecord | null {
    const row = this.db.prepare('SELECT * FROM scans WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapScanRow(row) : null;
  }

  getScanUploadPath(id: string): string | null {
    const row = this.db.prepare('SELECT upload_path FROM scans WHERE id = ?').get(id) as
      | { upload_path: string | null }
      | undefined;
    return row?.upload_path ?? null;
  }

  listScans(options?: {
    limit?: number;
    search?: string;
    type?: ScanType;
    status?: ScanStatus;
    sortBy?: 'created_at' | 'target' | 'type' | 'status';
    sortDir?: 'asc' | 'desc';
  }): ScanRecord[] {
    const limit = Math.min(500, Math.max(1, options?.limit ?? 100));
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (options?.search && options.search.trim()) {
      const q = `%${options.search.trim().toLowerCase()}%`;
      where.push('(LOWER(target) LIKE ? OR LOWER(created_by_name) LIKE ? OR LOWER(standard) LIKE ?)');
      params.push(q, q, q);
    }
    if (options?.type) {
      where.push('type = ?');
      params.push(options.type);
    }
    if (options?.status) {
      where.push('status = ?');
      params.push(options.status);
    }

    const allowedSort: Record<string, string> = {
      created_at: 'created_at',
      target: 'LOWER(target)',
      type: 'type',
      status: 'status',
    };
    const sortCol = allowedSort[options?.sortBy || 'created_at'] || 'created_at';
    const sortDir = options?.sortDir === 'asc' ? 'ASC' : 'DESC';
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    params.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM scans ${whereSql} ORDER BY ${sortCol} ${sortDir} LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapScanRow(row));
  }

  listQueuedScanIds(): string[] {
    const rows = this.db
      .prepare("SELECT id FROM scans WHERE status IN ('queued', 'running') ORDER BY created_at ASC")
      .all() as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  markScanRunning(id: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE scans SET status = 'running', progress_step = 'loading', started_at = ?, failure_reason = NULL WHERE id = ?"
      )
      .run(now, id);
  }

  updateScanProgressStep(id: string, step: ScanStep): void {
    this.db.prepare('UPDATE scans SET progress_step = ? WHERE id = ?').run(step, id);
  }

  markScanCancelled(id: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE scans SET status = 'cancelled', progress_step = 'cancelled', failure_reason = 'Cancelled by user.', completed_at = ? WHERE id = ?"
      )
      .run(now, id);
  }

  markScanFailed(id: string, reason: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE scans SET status = 'failed', progress_step = 'failed', failure_reason = ?, completed_at = ? WHERE id = ?"
      )
      .run(reason, now, id);
  }

  markScanCompleted(
    id: string,
    payload: {
      engineName: string;
      engineVersion: string;
      automatedScore: number | null;
      summary: ScanSummary;
      screenReaderTrace?: ScreenReaderTrace | null;
    }
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE scans
         SET status = 'completed',
             progress_step = 'completed',
             engine_name = ?,
             engine_version = ?,
             automated_score = ?,
             summary_json = ?,
             sr_trace_json = ?,
             completed_at = ?
         WHERE id = ?`
      )
      .run(
        payload.engineName,
        payload.engineVersion,
        payload.automatedScore,
        JSON.stringify(payload.summary),
        payload.screenReaderTrace ? JSON.stringify(payload.screenReaderTrace) : null,
        now,
        id
      );
  }

  insertIssues(
    scanId: string,
    issues: Array<
      Omit<
        IssueRecord,
        | 'id'
        | 'scanId'
        | 'screenshotUrl'
        | 'reviewStatus'
        | 'testerNotes'
        | 'jiraIssueKey'
        | 'jiraIssueUrl'
        | 'reviewedBy'
        | 'reviewedAt'
      >
    >
  ): void {
    const stmt = this.db.prepare(
      `INSERT INTO issues (
        id, scan_id, issue_number, category, rule_id, title, description,
        standard_ref, severity, source_engine, is_custom_rule, selector,
        html_snippet, page_number, object_context, box_json, screenshot_path,
        screenshot_alt, remediation, help_url, review_status, tester_notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', '')`
    );

    this.db.exec('BEGIN');
    try {
      for (const issue of issues) {
        stmt.run(
          crypto.randomUUID(),
          scanId,
          issue.issueNumber,
          issue.category,
          issue.ruleId,
          issue.title,
          issue.description,
          issue.standardRef,
          issue.severity,
          issue.sourceEngine,
          issue.isCustomRule ? 1 : 0,
          issue.selector,
          issue.htmlSnippet,
          issue.pageNumber,
          issue.objectContext,
          issue.box ? JSON.stringify(issue.box) : null,
          issue.screenshotPath,
          issue.screenshotAlt,
          issue.remediation,
          issue.helpUrl
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  listIssuesForScan(scanId: string): IssueRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM issues WHERE scan_id = ? ORDER BY issue_number ASC')
      .all(scanId) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapIssueRow(row));
  }

  getIssueById(issueId: string): IssueRecord | null {
    const row = this.db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapIssueRow(row) : null;
  }

  updateIssueReview(
    issueId: string,
    patch: { reviewStatus?: ReviewStatus; testerNotes?: string; reviewedBy: string }
  ): IssueRecord | null {
    const existing = this.getIssueById(issueId);
    if (!existing) return null;
    const reviewStatus = patch.reviewStatus ?? existing.reviewStatus;
    const testerNotes = patch.testerNotes !== undefined ? patch.testerNotes : existing.testerNotes;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE issues
         SET review_status = ?, tester_notes = ?, reviewed_by = ?, reviewed_at = ?
         WHERE id = ?`
      )
      .run(reviewStatus, testerNotes, patch.reviewedBy, now, issueId);

    this.recomputeScanSummary(existing.scanId);
    return this.getIssueById(issueId);
  }

  setIssueJiraDefect(issueId: string, key: string, url: string): IssueRecord | null {
    this.db
      .prepare('UPDATE issues SET jira_issue_key = ?, jira_issue_url = ? WHERE id = ?')
      .run(key, url, issueId);
    return this.getIssueById(issueId);
  }

  recomputeScanSummary(scanId: string): ScanSummary | null {
    const scan = this.getScanById(scanId);
    if (!scan) return null;
    const issues = this.listIssuesForScan(scanId);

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
    let validCount = 0;
    let falsePositiveCount = 0;
    let unreviewedCount = 0;

    for (const issue of issues) {
      if (issue.category === 'violation') violationCount++;
      else if (issue.category === 'needs_review') needsReviewCount++;
      else if (issue.category === 'document_level') documentLevelCount++;

      if (issue.reviewStatus === 'valid') validCount++;
      else if (issue.reviewStatus === 'false_positive') falsePositiveCount++;
      else unreviewedCount++;

      if (issue.reviewStatus !== 'false_positive') {
        bySeverity[issue.severity]++;
        const existingRule = ruleMap.get(issue.ruleId);
        if (existingRule) {
          existingRule.count++;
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
    }

    const summary: ScanSummary = {
      totalIssues: issues.length,
      violationCount,
      needsReviewCount,
      documentLevelCount,
      validCount,
      falsePositiveCount,
      unreviewedCount,
      bySeverity,
      byRule: Array.from(ruleMap.values()).sort((a, b) => b.count - a.count),
      pageCount: scan.summary?.pageCount,
      passesCount: scan.summary?.passesCount,
    };

    if (scan.type === 'web') {
      const updatedScore = computeAutomatedCheckScore(issues, summary.passesCount ?? 0);
      this.db
        .prepare('UPDATE scans SET summary_json = ?, automated_score = ? WHERE id = ?')
        .run(JSON.stringify(summary), updatedScore, scanId);
    } else {
      this.db
        .prepare('UPDATE scans SET summary_json = ? WHERE id = ?')
        .run(JSON.stringify(summary), scanId);
    }
    return summary;
  }

  findExpiredScansWithUploads(cutoffIso: string): Array<{ id: string; uploadPath: string }> {
    const rows = this.db
      .prepare(
        `SELECT id, upload_path FROM scans
         WHERE upload_deleted = 0 AND upload_path IS NOT NULL AND created_at < ?`
      )
      .all(cutoffIso) as Array<{ id: string; upload_path: string }>;
    return rows.map((r) => ({ id: r.id, uploadPath: r.upload_path }));
  }

  markUploadDeleted(scanId: string): void {
    this.db
      .prepare('UPDATE scans SET upload_deleted = 1, upload_path = NULL WHERE id = ?')
      .run(scanId);
  }

  deleteScan(scanId: string): boolean {
    const result = this.db.prepare('DELETE FROM scans WHERE id = ?').run(scanId);
    return result.changes > 0;
  }

  private mapCustomRuleRow(row: Record<string, unknown>): CustomRuleRecord {
    return {
      id: String(row.id),
      ruleCode: String(row.rule_code),
      title: String(row.title),
      type: row.type as ScanType,
      severity: row.severity as IssueSeverity,
      standardRef: String(row.standard_ref),
      description: String(row.description),
      remediation: String(row.remediation),
      helpUrl: row.help_url ? String(row.help_url) : null,
      version: String(row.version),
      enabled: Boolean(row.enabled),
      definitionJson: String(row.definition_json),
      passingTestSample: String(row.passing_test_sample || ''),
      failingTestSample: String(row.failing_test_sample || ''),
      testVerified: Boolean(row.test_verified),
      createdBy: String(row.created_by),
      updatedAt: String(row.updated_at),
    };
  }

  private mapScanRow(row: Record<string, unknown>): ScanRecord {
    return {
      id: String(row.id),
      batchId: row.batch_id ? String(row.batch_id) : null,
      type: row.type as ScanType,
      target: String(row.target),
      standard: row.standard as ScanStandard,
      status: row.status as ScanStatus,
      progressStep: (row.progress_step ? String(row.progress_step) : row.status) as ScanStep,
      hasAuthSession: Boolean(row.auth_session_enc),
      failureReason: row.failure_reason ? String(row.failure_reason) : null,
      engineName: row.engine_name ? String(row.engine_name) : null,
      engineVersion: row.engine_version ? String(row.engine_version) : null,
      automatedScore:
        row.automated_score !== null && row.automated_score !== undefined
          ? Number(row.automated_score)
          : null,
      summary: row.summary_json ? (JSON.parse(String(row.summary_json)) as ScanSummary) : null,
      screenReaderTrace: row.sr_trace_json
        ? (JSON.parse(String(row.sr_trace_json)) as ScreenReaderTrace)
        : null,
      uploadDeleted: Boolean(row.upload_deleted),
      createdBy: String(row.created_by),
      createdByName: String(row.created_by_name),
      createdAt: String(row.created_at),
      startedAt: row.started_at ? String(row.started_at) : null,
      completedAt: row.completed_at ? String(row.completed_at) : null,
    };
  }

  private mapIssueRow(row: Record<string, unknown>): IssueRecord {
    const screenshotPath = row.screenshot_path ? String(row.screenshot_path) : null;
    const scanId = String(row.scan_id);
    const id = String(row.id);
    return {
      id,
      scanId,
      issueNumber: Number(row.issue_number),
      category: row.category as IssueCategory,
      ruleId: String(row.rule_id),
      title: String(row.title),
      description: String(row.description),
      standardRef: String(row.standard_ref),
      severity: row.severity as IssueSeverity,
      sourceEngine: String(row.source_engine),
      isCustomRule: Boolean(row.is_custom_rule),
      selector: row.selector ? String(row.selector) : null,
      htmlSnippet: row.html_snippet ? String(row.html_snippet) : null,
      pageNumber:
        row.page_number !== null && row.page_number !== undefined ? Number(row.page_number) : null,
      objectContext: row.object_context ? String(row.object_context) : null,
      box: row.box_json ? (JSON.parse(String(row.box_json)) as BoundingBox) : null,
      screenshotPath,
      screenshotUrl: screenshotPath
        ? `/api/assets/${encodeURIComponent(scanId)}/${encodeURIComponent(path.basename(screenshotPath))}`
        : null,
      screenshotAlt: row.screenshot_alt ? String(row.screenshot_alt) : null,
      remediation: String(row.remediation),
      helpUrl: row.help_url ? String(row.help_url) : null,
      reviewStatus: row.review_status as ReviewStatus,
      testerNotes: String(row.tester_notes ?? ''),
      jiraIssueKey: row.jira_issue_key ? String(row.jira_issue_key) : null,
      jiraIssueUrl: row.jira_issue_url ? String(row.jira_issue_url) : null,
      reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
      reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    };
  }
}
