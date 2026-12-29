import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { config } from '../config.js';
import { createAuthMiddleware } from '../auth/auth.js';
import type { AppDatabase } from '../db/database.js';
import type { IssueRecord, ReviewStatus, ScanRecord } from '../types.js';

const VALID_REVIEW_STATUSES = new Set<ReviewStatus>(['unreviewed', 'valid', 'false_positive']);

async function createJiraIssueForRecord(
  db: AppDatabase,
  jira: NonNullable<ReturnType<AppDatabase['getJiraCredentials']>>,
  scan: ScanRecord,
  issue: IssueRecord
): Promise<{ issue: IssueRecord; jiraIssueKey: string; jiraIssueUrl: string }> {
  const authHeader = `Basic ${Buffer.from(`${jira.email}:${jira.apiToken}`).toString('base64')}`;
  const locationText =
    scan.type === 'web'
      ? `Selector: ${issue.selector || 'html'}\nHTML: ${issue.htmlSnippet || 'N/A'}`
      : `Page: ${issue.pageNumber ?? 'Document level'}\nContext: ${issue.objectContext || 'N/A'}`;

  const descriptionText = [
    `Target: ${scan.target}`,
    `Standard: ${issue.standardRef} | Severity: ${issue.severity}`,
    `Rule ID: ${issue.ruleId} | Issue #${issue.issueNumber}`,
    '',
    `What is wrong: ${issue.description}`,
    `How to fix: ${issue.remediation}`,
    '',
    locationText,
    issue.testerNotes ? `\nTester notes: ${issue.testerNotes}` : '',
    issue.helpUrl ? `\nReference: ${issue.helpUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const jiraRes = await fetch(`${jira.baseUrl}/rest/api/3/issue`, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      fields: {
        project: { key: jira.projectKey },
        summary: `[Accessibility][${issue.severity}] ${issue.title}`.slice(0, 250),
        issuetype: { name: jira.issueType },
        description: {
          type: 'doc',
          version: 1,
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: descriptionText }],
            },
          ],
        },
      },
    }),
  });

  if (!jiraRes.ok) {
    const errText = await jiraRes.text().catch(() => '');
    throw new Error(`Jira returned HTTP ${jiraRes.status}: ${errText.slice(0, 240)}`);
  }

  const created = (await jiraRes.json()) as { key: string };
  const issueKey = created.key;
  const issueUrl = `${jira.baseUrl}/browse/${encodeURIComponent(issueKey)}`;

  if (issue.screenshotPath) {
    const imgPath = path.resolve(config.artifactsDir, issue.screenshotPath);
    if (imgPath.startsWith(path.resolve(config.artifactsDir)) && fs.existsSync(imgPath)) {
      const form = new FormData();
      const bytes = fs.readFileSync(imgPath);
      form.append(
        'file',
        new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
        path.basename(imgPath)
      );
      await fetch(`${jira.baseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}/attachments`, {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'X-Atlassian-Token': 'no-check',
        },
        body: form,
      }).catch(() => {});
    }
  }

  const updated = db.setIssueJiraDefect(issue.id, issueKey, issueUrl)!;
  return { issue: updated, jiraIssueKey: issueKey, jiraIssueUrl: issueUrl };
}

export function createIssueRouter(db: AppDatabase): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(db);

  router.use(requireAuth);

  router.patch('/:id/review', (req, res) => {
    const { reviewStatus, testerNotes } = req.body as {
      reviewStatus?: ReviewStatus;
      testerNotes?: string;
    };

    if (reviewStatus !== undefined && !VALID_REVIEW_STATUSES.has(reviewStatus)) {
      res.status(400).json({ error: 'Invalid reviewStatus value.' });
      return;
    }

    if (testerNotes !== undefined && typeof testerNotes !== 'string') {
      res.status(400).json({ error: 'testerNotes must be a string.' });
      return;
    }

    const updated = db.updateIssueReview(req.params.id, {
      reviewStatus,
      testerNotes,
      reviewedBy: req.user!.name,
    });

    if (!updated) {
      res.status(404).json({ error: 'Issue not found.' });
      return;
    }

    const scan = db.getScanById(updated.scanId);
    res.json({
      issue: updated,
      summary: scan?.summary ?? null,
      automatedScore: scan?.automatedScore ?? null,
    });
  });

  router.post('/:id/jira', async (req, res) => {
    const issue = db.getIssueById(req.params.id);
    if (!issue) {
      res.status(404).json({ error: 'Issue not found.' });
      return;
    }
    const scan = db.getScanById(issue.scanId);
    if (!scan) {
      res.status(404).json({ error: 'Parent scan not found.' });
      return;
    }

    const jira = db.getJiraCredentials();
    if (!jira) {
      res.status(400).json({
        error:
          'Jira integration is not configured. Ask an administrator to configure Jira URL, project key, email, and API token in Admin settings.',
      });
      return;
    }

    try {
      const result = await createJiraIssueForRecord(db, jira, scan, issue);
      res.status(201).json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to create Jira defect.',
      });
    }
  });

  router.post('/jira/bulk', async (req, res) => {
    const { issueIds } = req.body as { issueIds?: string[] };
    if (!Array.isArray(issueIds) || issueIds.length === 0) {
      res.status(400).json({ error: 'Select at least one issue to send to Jira.' });
      return;
    }

    const jira = db.getJiraCredentials();
    if (!jira) {
      res.status(400).json({
        error:
          'Jira integration is not configured. Ask an administrator to configure Jira URL, project key, email, and API token in Admin settings.',
      });
      return;
    }

    const created: Array<{ issueId: string; jiraIssueKey: string; jiraIssueUrl: string; issue: IssueRecord }> = [];
    const skipped: Array<{ issueId: string; reason: string }> = [];

    for (const issueId of issueIds.slice(0, 25)) {
      const issue = db.getIssueById(issueId);
      if (!issue) {
        skipped.push({ issueId, reason: 'Not found' });
        continue;
      }
      if (issue.reviewStatus === 'false_positive') {
        skipped.push({ issueId, reason: 'Marked as false positive' });
        continue;
      }
      if (issue.jiraIssueKey) {
        skipped.push({ issueId, reason: `Already linked to ${issue.jiraIssueKey}` });
        continue;
      }
      const scan = db.getScanById(issue.scanId);
      if (!scan) {
        skipped.push({ issueId, reason: 'Scan not found' });
        continue;
      }

      try {
        const result = await createJiraIssueForRecord(db, jira, scan, issue);
        created.push({
          issueId,
          jiraIssueKey: result.jiraIssueKey,
          jiraIssueUrl: result.jiraIssueUrl,
          issue: result.issue,
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed creating Jira defect.',
          created,
          skipped,
        });
        return;
      }
    }

    res.status(201).json({ created, skipped });
  });

  return router;
}
