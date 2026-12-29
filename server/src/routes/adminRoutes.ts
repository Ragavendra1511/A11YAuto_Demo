import { Router } from 'express';
import { createAuthMiddleware } from '../auth/auth.js';
import type { PdfEngineMode } from '../config.js';
import type { AppDatabase } from '../db/database.js';
import { runRetentionCleanup } from '../jobs/retention.js';
import { checkVeraPdfHealth } from '../scanners/pdfScanner.js';
import type { UserRole } from '../types.js';

export function createAdminRouter(db: AppDatabase): Router {
  const router = Router();
  const { requireAuth, requireAdmin } = createAuthMiddleware(db);

  router.use(requireAuth, requireAdmin);

  router.get('/overview', async (_req, res) => {
    const settings = db.getRuntimeSettings();
    const verapdfHealth = await checkVeraPdfHealth(settings.verapdfUrl);
    res.json({
      users: db.listUsers(),
      allowlist: db.listAllowlist(),
      settings,
      engines: {
        web: { name: 'Playwright + axe-core', available: true },
        pdf: {
          mode: settings.pdfEngineMode,
          verapdfUrl: settings.verapdfUrl,
          verapdfReachable: verapdfHealth.reachable,
          verapdfVersion: verapdfHealth.version || null,
          fallbackAvailable: true,
        },
      },
    });
  });

  router.post('/users', (req, res) => {
    const { email, name, role, password } = req.body as {
      email?: string;
      name?: string;
      role?: UserRole;
      password?: string;
    };

    if (!email || !name || !password || password.length < 8) {
      res.status(400).json({
        error: 'Email, name, and a password of at least 8 characters are required.',
      });
      return;
    }

    if (role !== 'tester' && role !== 'administrator') {
      res.status(400).json({ error: 'Role must be "tester" or "administrator".' });
      return;
    }

    if (db.findUserByEmail(email)) {
      res.status(409).json({ error: 'A user with that email already exists.' });
      return;
    }

    const user = db.createUser({ email, name, role, password });
    res.status(201).json({ user });
  });

  router.patch('/users/:id', (req, res) => {
    const { role, isActive, name } = req.body as {
      role?: UserRole;
      isActive?: boolean;
      name?: string;
    };

    if (req.params.id === req.user!.id && isActive === false) {
      res.status(400).json({ error: 'You cannot disable your own administrator account.' });
      return;
    }

    if (role !== undefined && role !== 'tester' && role !== 'administrator') {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }

    const updated = db.updateUser(req.params.id, { role, isActive, name });
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user: updated });
  });

  router.post('/allowlist', (req, res) => {
    const { pattern, note } = req.body as { pattern?: string; note?: string };
    if (!pattern || !pattern.trim()) {
      res.status(400).json({ error: 'Allowlist hostname or URL prefix is required.' });
      return;
    }
    try {
      const entry = db.addAllowlistEntry(pattern, note || '', req.user!.email);
      res.status(201).json({ entry });
    } catch {
      res.status(409).json({ error: 'This pattern is already in the allowlist.' });
    }
  });

  router.delete('/allowlist/:id', (req, res) => {
    const deleted = db.removeAllowlistEntry(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Allowlist entry not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.patch('/settings', (req, res) => {
    const {
      retentionDays,
      pdfEngineMode,
      verapdfUrl,
      jiraBaseUrl,
      jiraProjectKey,
      jiraIssueType,
      jiraEmail,
      jiraApiToken,
    } = req.body as {
      retentionDays?: number;
      pdfEngineMode?: PdfEngineMode;
      verapdfUrl?: string;
      jiraBaseUrl?: string;
      jiraProjectKey?: string;
      jiraIssueType?: string;
      jiraEmail?: string;
      jiraApiToken?: string;
    };

    if (retentionDays !== undefined) {
      const parsed = Number(retentionDays);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 3650) {
        res.status(400).json({ error: 'retentionDays must be between 1 and 3650.' });
        return;
      }
      db.setSetting('retention_days', String(Math.round(parsed)));
    }

    if (pdfEngineMode !== undefined) {
      if (pdfEngineMode !== 'auto' && pdfEngineMode !== 'verapdf' && pdfEngineMode !== 'fallback') {
        res.status(400).json({ error: 'pdfEngineMode must be auto, verapdf, or fallback.' });
        return;
      }
      db.setSetting('pdf_engine_mode', pdfEngineMode);
    }

    if (verapdfUrl !== undefined) {
      try {
        const parsedUrl = new URL(verapdfUrl.trim());
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          throw new Error('Invalid protocol');
        }
        db.setSetting('verapdf_url', parsedUrl.href.replace(/\/+$/, ''));
      } catch {
        res.status(400).json({ error: 'verapdfUrl must be a valid http(s) URL.' });
        return;
      }
    }

    if (jiraBaseUrl !== undefined) {
      const trimmed = jiraBaseUrl.trim();
      if (trimmed) {
        try {
          const parsedUrl = new URL(trimmed);
          if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
            throw new Error('Invalid protocol');
          }
          db.setSetting('jira_base_url', parsedUrl.href.replace(/\/+$/, ''));
        } catch {
          res.status(400).json({ error: 'Jira URL must be a valid http(s) URL.' });
          return;
        }
      } else {
        db.setSetting('jira_base_url', '');
      }
    }

    if (jiraProjectKey !== undefined) {
      db.setSetting('jira_project_key', jiraProjectKey.trim().toUpperCase());
    }
    if (jiraIssueType !== undefined) {
      db.setSetting('jira_issue_type', jiraIssueType.trim() || 'Bug');
    }
    if (jiraEmail !== undefined) {
      db.setSetting('jira_email', jiraEmail.trim());
    }
    if (jiraApiToken !== undefined && jiraApiToken.trim()) {
      db.setJiraApiToken(jiraApiToken.trim());
    }

    res.json({ settings: db.getRuntimeSettings() });
  });

  router.post('/retention/run', (_req, res) => {
    const result = runRetentionCleanup(db);
    res.json(result);
  });

  router.post('/jira/test', async (_req, res) => {
    const jira = db.getJiraCredentials();
    if (!jira) {
      res.status(400).json({ error: 'Save Jira URL, project key, email, and API token first.' });
      return;
    }

    const authHeader = `Basic ${Buffer.from(`${jira.email}:${jira.apiToken}`).toString('base64')}`;
    try {
      const response = await fetch(`${jira.baseUrl}/rest/api/3/myself`, {
        headers: { Authorization: authHeader, Accept: 'application/json' },
      });
      if (!response.ok) {
        res.status(502).json({ error: `Jira returned HTTP ${response.status}. Check credentials.` });
        return;
      }
      const profile = (await response.json()) as { displayName?: string; emailAddress?: string };
      res.json({
        ok: true,
        account: profile.displayName || profile.emailAddress || jira.email,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Could not reach Jira server.',
      });
    }
  });

  return router;
}
