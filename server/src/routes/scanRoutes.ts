import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { createAuthMiddleware } from '../auth/auth.js';
import type { AppDatabase } from '../db/database.js';
import type { ScanQueue } from '../scanners/queue.js';
import { validateScanTargetUrl } from '../security/urlValidator.js';
import { validatePdfBuffer } from '../security/uploadValidator.js';
import { generateHtmlReport } from '../reports/htmlExporter.js';
import { generateCsvReport } from '../reports/csvExporter.js';
import { compareTwoScans } from '../reports/scanCompare.js';
import type { PdfStandard, ScanStatus, ScanType, WebStandard } from '../types.js';

const WEB_STANDARDS = new Set<WebStandard>(['wcag22aa', 'wcag21aa', 'wcag22aaa']);
const PDF_STANDARDS = new Set<PdfStandard>(['pdfua1', 'pdfua2', 'wcag_pdf']);
const MAX_BATCH_URLS = 50;

export function createScanRouter(db: AppDatabase, queue: ScanQueue): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(db);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
  });

  router.use(requireAuth);

  router.get('/', (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 100)));
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const type =
      req.query.type === 'web' || req.query.type === 'pdf' ? (req.query.type as ScanType) : undefined;
    const status =
      req.query.status === 'queued' ||
      req.query.status === 'running' ||
      req.query.status === 'completed' ||
      req.query.status === 'failed' ||
      req.query.status === 'cancelled'
        ? (req.query.status as ScanStatus)
        : undefined;
    const sortBy =
      req.query.sortBy === 'target' ||
      req.query.sortBy === 'type' ||
      req.query.sortBy === 'status' ||
      req.query.sortBy === 'created_at'
        ? req.query.sortBy
        : 'created_at';
    const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';

    const scans = db.listScans({ limit, search, type, status, sortBy, sortDir });
    res.json({ scans });
  });

  // F14: Compare two completed scans (must be registered before /:id)
  router.get('/compare', (req, res) => {
    const baselineId = typeof req.query.baseline === 'string' ? req.query.baseline : '';
    const targetId = typeof req.query.target === 'string' ? req.query.target : '';

    if (!baselineId || !targetId) {
      res.status(400).json({ error: 'Both baseline and target scan IDs are required.' });
      return;
    }

    const baselineScan = db.getScanById(baselineId);
    const targetScan = db.getScanById(targetId);
    if (!baselineScan || !targetScan) {
      res.status(404).json({ error: 'One or both scans were not found.' });
      return;
    }
    if (baselineScan.status !== 'completed' || targetScan.status !== 'completed') {
      res.status(400).json({ error: 'Only completed scans can be compared.' });
      return;
    }

    const baselineIssues = db.listIssuesForScan(baselineScan.id);
    const targetIssues = db.listIssuesForScan(targetScan.id);
    const comparison = compareTwoScans(baselineScan, baselineIssues, targetScan, targetIssues);
    res.json(comparison);
  });

  // F13: Multi-URL batch routes (must be registered before /:id)
  router.get('/batches', (_req, res) => {
    res.json({ batches: db.listScanBatches() });
  });

  router.get('/batches/:batchId', (req, res) => {
    const batch = db.getScanBatchById(req.params.batchId);
    if (!batch) {
      res.status(404).json({ error: 'Batch not found.' });
      return;
    }
    const scans = db.listScansByBatchId(batch.id);
    res.json({ batch, scans });
  });

  router.post('/batches/:batchId/cancel', (req, res) => {
    const batch = db.getScanBatchById(req.params.batchId);
    if (!batch) {
      res.status(404).json({ error: 'Batch not found.' });
      return;
    }
    if (req.user!.role !== 'administrator' && batch.createdBy !== req.user!.id) {
      res.status(403).json({ error: 'Only administrators or the batch creator can cancel it.' });
      return;
    }
    const scans = db.listScansByBatchId(batch.id);
    let cancelledCount = 0;
    for (const scan of scans) {
      if (queue.cancel(scan.id)) cancelledCount += 1;
    }
    res.json({ cancelledCount, scans: db.listScansByBatchId(batch.id) });
  });

  router.post('/batch', async (req, res) => {
    const { urls, name, standard, authSessionJson, savedSessionId } = req.body as {
      urls?: string[] | string;
      name?: string;
      standard?: WebStandard;
      authSessionJson?: string;
      savedSessionId?: string;
    };

    const rawList = Array.isArray(urls)
      ? urls
      : typeof urls === 'string'
        ? urls.split(/[\r\n,]+/)
        : [];
    const uniqueUrls = Array.from(
      new Set(rawList.map((u) => u.trim()).filter((u) => u.length > 0))
    );

    if (uniqueUrls.length === 0) {
      res.status(400).json({ error: 'Enter at least one web page URL.' });
      return;
    }
    if (uniqueUrls.length > MAX_BATCH_URLS) {
      res.status(400).json({
        error: `A batch can include at most ${MAX_BATCH_URLS} URLs at a time.`,
      });
      return;
    }

    let resolvedAuthJson: string | null = null;
    if (savedSessionId && savedSessionId.trim()) {
      const saved = db.getSavedSessionPayload(savedSessionId.trim());
      if (!saved) {
        res.status(404).json({ error: 'Selected saved login session was not found.' });
        return;
      }
      resolvedAuthJson = saved.payloadJson;
    } else if (authSessionJson && authSessionJson.trim()) {
      try {
        JSON.parse(authSessionJson);
        resolvedAuthJson = authSessionJson.trim();
      } catch {
        res.status(400).json({ error: 'Saved authentication session must be valid JSON.' });
        return;
      }
    }

    const chosenStandard: WebStandard =
      standard && WEB_STANDARDS.has(standard) ? standard : 'wcag22aa';
    const allowlist = db.listAllowlist().map((entry) => entry.pattern);

    const normalizedUrls: string[] = [];
    for (const candidate of uniqueUrls) {
      const check = await validateScanTargetUrl(candidate, allowlist);
      if (!check.valid || !check.normalizedUrl) {
        res.status(400).json({
          error: `URL "${candidate}" failed validation: ${check.reason || 'Invalid or blocked URL.'}`,
        });
        return;
      }
      normalizedUrls.push(check.normalizedUrl);
    }

    const batchId = crypto.randomUUID();
    const batchName =
      name?.trim() || `${normalizedUrls[0]} (+${Math.max(0, normalizedUrls.length - 1)} more)`;
    const batch = db.createScanBatch({
      id: batchId,
      name: batchName,
      standard: chosenStandard,
      totalUrls: normalizedUrls.length,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
    });

    const createdScans = normalizedUrls.map((targetUrl) => {
      const scanId = crypto.randomUUID();
      const scan = db.createScan({
        id: scanId,
        batchId,
        type: 'web',
        target: targetUrl,
        standard: chosenStandard,
        authSessionJson: resolvedAuthJson,
        createdBy: req.user!.id,
        createdByName: req.user!.name,
      });
      queue.enqueue(scanId);
      return scan;
    });

    res.status(202).json({ batch, scans: createdScans });
  });

  router.post('/web', async (req, res) => {
    const { url, standard, authSessionJson, savedSessionId } = req.body as {
      url?: string;
      standard?: WebStandard;
      authSessionJson?: string;
      savedSessionId?: string;
    };
    if (!url || typeof url !== 'string') {
      res.status(400).json({ error: 'A valid target URL is required.' });
      return;
    }

    let resolvedAuthJson: string | null = null;
    if (savedSessionId && savedSessionId.trim()) {
      const saved = db.getSavedSessionPayload(savedSessionId.trim());
      if (!saved) {
        res.status(404).json({ error: 'Selected saved login session was not found.' });
        return;
      }
      resolvedAuthJson = saved.payloadJson;
    } else if (authSessionJson && authSessionJson.trim()) {
      try {
        JSON.parse(authSessionJson);
        resolvedAuthJson = authSessionJson.trim();
      } catch {
        res.status(400).json({
          error: 'Saved authentication session must be valid JSON (e.g. {"headers":{...},"cookies":[...]}).',
        });
        return;
      }
    }

    const chosenStandard: WebStandard =
      standard && WEB_STANDARDS.has(standard) ? standard : 'wcag22aa';

    const allowlist = db.listAllowlist().map((entry) => entry.pattern);
    const validation = await validateScanTargetUrl(url, allowlist);
    if (!validation.valid || !validation.normalizedUrl) {
      res.status(400).json({ error: validation.reason || 'URL validation failed.' });
      return;
    }

    const scanId = crypto.randomUUID();
    const scan = db.createScan({
      id: scanId,
      type: 'web',
      target: validation.normalizedUrl,
      standard: chosenStandard,
      authSessionJson: resolvedAuthJson,
      createdBy: req.user!.id,
      createdByName: req.user!.name,
    });

    queue.enqueue(scanId);
    res.status(202).json({ scan });
  });

  router.post('/pdf', (req, res) => {
    upload.single('file')(req, res, (uploadErr) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          const maxMb = Math.round(config.maxUploadBytes / (1024 * 1024));
          res.status(400).json({ error: `PDF exceeds the maximum allowed size of ${maxMb} MB.` });
          return;
        }
        res.status(400).json({ error: uploadErr.message || 'PDF upload failed.' });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Please select a PDF file to upload.' });
        return;
      }

      const rawStandard = (req.body as { standard?: PdfStandard }).standard;
      const chosenStandard: PdfStandard =
        rawStandard && PDF_STANDARDS.has(rawStandard) ? rawStandard : 'pdfua1';

      const check = validatePdfBuffer(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
        config.maxUploadBytes
      );
      if (!check.valid) {
        res.status(400).json({ error: check.reason || 'Invalid PDF upload.' });
        return;
      }

      const scanId = crypto.randomUUID();
      const diskPath = path.join(config.uploadsDir, `${scanId}.pdf`);
      fs.writeFileSync(diskPath, req.file.buffer);

      const scan = db.createScan({
        id: scanId,
        type: 'pdf',
        target: check.sanitizedFilename,
        standard: chosenStandard,
        uploadPath: diskPath,
        createdBy: req.user!.id,
        createdByName: req.user!.name,
      });

      queue.enqueue(scanId);
      res.status(202).json({ scan });
    });
  });

  router.get('/:id', (req, res) => {
    const scan = db.getScanById(req.params.id);
    if (!scan) {
      res.status(404).json({ error: 'Scan not found.' });
      return;
    }
    const issues = db.listIssuesForScan(scan.id);
    res.json({ scan, issues });
  });

  router.post('/:id/cancel', (req, res) => {
    const scan = db.getScanById(req.params.id);
    if (!scan) {
      res.status(404).json({ error: 'Scan not found.' });
      return;
    }
    if (req.user!.role !== 'administrator' && scan.createdBy !== req.user!.id) {
      res.status(403).json({ error: 'Only administrators or the scan creator can cancel this scan.' });
      return;
    }
    const cancelled = queue.cancel(scan.id);
    if (!cancelled) {
      res.status(400).json({ error: 'Scan can only be cancelled while queued or running.' });
      return;
    }
    res.json({ scan: db.getScanById(scan.id) });
  });

  router.delete('/:id', (req, res) => {
    const scan = db.getScanById(req.params.id);
    if (!scan) {
      res.status(404).json({ error: 'Scan not found.' });
      return;
    }
    if (req.user!.role !== 'administrator' && scan.createdBy !== req.user!.id) {
      res.status(403).json({ error: 'Only administrators or the scan creator can delete this scan.' });
      return;
    }

    const uploadPath = db.getScanUploadPath(scan.id);
    if (uploadPath && fs.existsSync(uploadPath)) {
      fs.rmSync(uploadPath, { force: true });
    }
    const scanArtifactsDir = path.join(config.artifactsDir, scan.id);
    if (fs.existsSync(scanArtifactsDir)) {
      fs.rmSync(scanArtifactsDir, { recursive: true, force: true });
    }

    db.deleteScan(scan.id);
    res.json({ ok: true });
  });

  router.get('/:id/export/html', (req, res) => {
    const scan = db.getScanById(req.params.id);
    if (!scan) {
      res.status(404).json({ error: 'Scan not found.' });
      return;
    }
    if (scan.status !== 'completed') {
      res.status(400).json({ error: 'Reports can only be exported once the scan is completed.' });
      return;
    }
    const issues = db.listIssuesForScan(scan.id);
    const html = generateHtmlReport(scan, issues);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="accesslens-report-${scan.id.slice(0, 8)}.html"`
    );
    res.send(html);
  });

  router.get('/:id/export/csv', (req, res) => {
    const scan = db.getScanById(req.params.id);
    if (!scan) {
      res.status(404).json({ error: 'Scan not found.' });
      return;
    }
    if (scan.status !== 'completed') {
      res.status(400).json({ error: 'Reports can only be exported once the scan is completed.' });
      return;
    }
    const issues = db.listIssuesForScan(scan.id);
    const csv = generateCsvReport(scan, issues);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="accesslens-report-${scan.id.slice(0, 8)}.csv"`
    );
    res.send(csv);
  });

  return router;
}
