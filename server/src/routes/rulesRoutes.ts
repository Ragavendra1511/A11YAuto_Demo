import { Router } from 'express';
import { createAuthMiddleware } from '../auth/auth.js';
import type { AppDatabase } from '../db/database.js';
import { verifyCustomRuleSamples } from '../scanners/customRuleRunner.js';
import type { IssueSeverity, ScanType } from '../types.js';

const VALID_SEVERITIES = new Set<IssueSeverity>(['critical', 'serious', 'moderate', 'minor']);

export function createRulesRouter(db: AppDatabase): Router {
  const router = Router();
  const { requireAuth, requireAdmin } = createAuthMiddleware(db);

  router.use(requireAuth, requireAdmin);

  router.get('/', (_req, res) => {
    res.json({ rules: db.listCustomRules() });
  });

  router.post('/verify', async (req, res) => {
    const {
      ruleCode,
      title,
      type,
      severity,
      standardRef,
      description,
      remediation,
      version,
      definitionJson,
      passingTestSample,
      failingTestSample,
    } = req.body as {
      ruleCode?: string;
      title?: string;
      type?: ScanType;
      severity?: IssueSeverity;
      standardRef?: string;
      description?: string;
      remediation?: string;
      version?: string;
      definitionJson?: string;
      passingTestSample?: string;
      failingTestSample?: string;
    };

    const result = await verifyCustomRuleSamples({
      ruleCode: ruleCode || 'custom-verify-rule',
      title: title || 'Custom rule',
      type: type === 'pdf' ? 'pdf' : 'web',
      severity: severity && VALID_SEVERITIES.has(severity) ? severity : 'moderate',
      standardRef: standardRef || 'WCAG 2.2',
      description: description || 'Custom rule check',
      remediation: remediation || 'Fix element',
      version: version || '1.0.0',
      definitionJson: definitionJson || '{}',
      passingTestSample: passingTestSample || '',
      failingTestSample: failingTestSample || '',
    });

    if (!result.valid) {
      res.status(400).json({ valid: false, error: result.reason });
      return;
    }
    res.json({ valid: true });
  });

  router.post('/', async (req, res) => {
    const {
      ruleCode,
      title,
      type,
      severity,
      standardRef,
      description,
      remediation,
      helpUrl,
      version,
      definitionJson,
      passingTestSample,
      failingTestSample,
      enabled,
    } = req.body as {
      ruleCode?: string;
      title?: string;
      type?: ScanType;
      severity?: IssueSeverity;
      standardRef?: string;
      description?: string;
      remediation?: string;
      helpUrl?: string;
      version?: string;
      definitionJson?: string;
      passingTestSample?: string;
      failingTestSample?: string;
      enabled?: boolean;
    };

    if (!ruleCode?.trim() || !title?.trim() || !standardRef?.trim() || !description?.trim()) {
      res.status(400).json({ error: 'Rule ID, title, standard reference, and description are required.' });
      return;
    }
    if (type !== 'web' && type !== 'pdf') {
      res.status(400).json({ error: 'Type must be "web" or "pdf".' });
      return;
    }
    if (!severity || !VALID_SEVERITIES.has(severity)) {
      res.status(400).json({ error: 'Valid severity is required.' });
      return;
    }

    const defStr = definitionJson?.trim() || '{}';
    const passStr = passingTestSample || '';
    const failStr = failingTestSample || '';
    const sampleCheck = await verifyCustomRuleSamples({
      ruleCode,
      title,
      type,
      severity,
      standardRef,
      description,
      remediation: remediation?.trim() || description.trim(),
      helpUrl,
      version: version?.trim() || '1.0.0',
      definitionJson: defStr,
      passingTestSample: passStr,
      failingTestSample: failStr,
    });

    if (enabled && !sampleCheck.valid) {
      res.status(400).json({
        error:
          sampleCheck.reason ||
          'A rule must pass both a passing and failing test sample before it can be enabled.',
      });
      return;
    }

    try {
      const rule = db.createCustomRule({
        ruleCode,
        title,
        type,
        severity,
        standardRef,
        description,
        remediation: remediation?.trim() || description.trim(),
        helpUrl: helpUrl?.trim() || null,
        version: version?.trim() || '1.0.0',
        definitionJson: defStr,
        passingTestSample: passStr,
        failingTestSample: failStr,
        testVerified: sampleCheck.valid,
        enabled: Boolean(enabled && sampleCheck.valid),
        createdBy: req.user!.email,
      });
      res.status(201).json({ rule });
    } catch {
      res.status(409).json({ error: `A custom rule with ID "${ruleCode}" already exists.` });
    }
  });

  router.patch('/:id', async (req, res) => {
    const existing = db.getCustomRuleById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Custom rule not found.' });
      return;
    }

    const { enabled, passingTestSample, failingTestSample, severity, title, version } = req.body as {
      enabled?: boolean;
      passingTestSample?: string;
      failingTestSample?: string;
      severity?: IssueSeverity;
      title?: string;
      version?: string;
    };

    const nextPass = passingTestSample ?? existing.passingTestSample;
    const nextFail = failingTestSample ?? existing.failingTestSample;
    const sampleCheck = await verifyCustomRuleSamples({
      ruleCode: existing.ruleCode,
      title: title ?? existing.title,
      type: existing.type,
      severity: severity ?? existing.severity,
      standardRef: existing.standardRef,
      description: existing.description,
      remediation: existing.remediation,
      helpUrl: existing.helpUrl,
      version: version ?? existing.version,
      definitionJson: existing.definitionJson,
      passingTestSample: nextPass,
      failingTestSample: nextFail,
    });

    if (enabled === true && !sampleCheck.valid) {
      res.status(400).json({
        error:
          sampleCheck.reason ||
          'Add valid passing and failing test samples before enabling this rule.',
      });
      return;
    }

    const updated = db.updateCustomRule(req.params.id, {
      enabled,
      testVerified: sampleCheck.valid,
      passingTestSample: nextPass,
      failingTestSample: nextFail,
      severity,
      title,
      version,
    });
    res.json({ rule: updated });
  });

  router.delete('/:id', (req, res) => {
    const deleted = db.deleteCustomRule(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Custom rule not found.' });
      return;
    }
    res.json({ ok: true });
  });

  return router;
}
