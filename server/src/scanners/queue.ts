import type { AppDatabase } from '../db/database.js';
import type { PdfStandard, WebStandard } from '../types.js';
import { runWebScan, ScanCancelledError } from './webScanner.js';
import { runPdfScan } from './pdfScanner.js';

export class ScanQueue {
  private readonly queue: string[] = [];
  private readonly cancelledIds = new Set<string>();
  private activeCount = 0;
  private readonly concurrency = 2;

  constructor(private readonly db: AppDatabase) {}

  recoverPendingScans(): void {
    const pendingIds = this.db.listQueuedScanIds();
    for (const id of pendingIds) {
      this.enqueue(id);
    }
  }

  enqueue(scanId: string): void {
    this.cancelledIds.delete(scanId);
    if (!this.queue.includes(scanId)) {
      this.queue.push(scanId);
    }
    this.pump();
  }

  cancel(scanId: string): boolean {
    const scan = this.db.getScanById(scanId);
    if (!scan) return false;
    if (scan.status !== 'queued' && scan.status !== 'running') {
      return false;
    }

    this.cancelledIds.add(scanId);
    const idx = this.queue.indexOf(scanId);
    if (idx !== -1) {
      this.queue.splice(idx, 1);
    }
    this.db.markScanCancelled(scanId);
    return true;
  }

  private pump(): void {
    while (this.activeCount < this.concurrency && this.queue.length > 0) {
      const scanId = this.queue.shift()!;
      if (this.cancelledIds.has(scanId)) continue;
      this.activeCount += 1;
      void this.executeScan(scanId).finally(() => {
        this.activeCount -= 1;
        this.pump();
      });
    }
  }

  private async executeScan(scanId: string): Promise<void> {
    const scan = this.db.getScanById(scanId);
    if (!scan || this.cancelledIds.has(scanId) || scan.status === 'cancelled') return;

    const isCancelled = () => this.cancelledIds.has(scanId);

    try {
      this.db.markScanRunning(scanId);

      if (scan.type === 'web') {
        const allowlist = this.db.listAllowlist().map((entry) => entry.pattern);
        const authSessionJson = this.db.getScanAuthSession(scanId);
        const customRules = this.db.listCustomRules('web', true);
        const result = await runWebScan({
          scanId,
          targetUrl: scan.target,
          standard: scan.standard as WebStandard,
          allowlistPatterns: allowlist,
          authSessionJson,
          customRules,
          onStep: (step) => {
            if (!isCancelled()) {
              this.db.updateScanProgressStep(scanId, step);
            }
          },
          isCancelled,
        });
        if (isCancelled()) return;
        this.db.insertIssues(scanId, result.issues);
        this.db.markScanCompleted(scanId, {
          engineName: result.engineName,
          engineVersion: result.engineVersion,
          automatedScore: result.automatedScore,
          summary: result.summary,
          screenReaderTrace: result.screenReaderTrace,
        });
      } else {
        const uploadPath = this.db.getScanUploadPath(scanId);
        if (!uploadPath) {
          throw new Error('Uploaded PDF file is no longer available on disk.');
        }
        const settings = this.db.getRuntimeSettings();
        const customRules = this.db.listCustomRules('pdf', true);
        const result = await runPdfScan({
          scanId,
          uploadPath,
          filename: scan.target,
          standard: scan.standard as PdfStandard,
          engineMode: settings.pdfEngineMode,
          verapdfUrl: settings.verapdfUrl,
          customRules,
          onStep: (step) => {
            if (!isCancelled()) {
              this.db.updateScanProgressStep(scanId, step);
            }
          },
          isCancelled,
        });
        if (isCancelled()) return;
        this.db.insertIssues(scanId, result.issues);
        this.db.markScanCompleted(scanId, {
          engineName: result.engineName,
          engineVersion: result.engineVersion,
          automatedScore: null,
          summary: result.summary,
        });
      }
    } catch (err) {
      if (err instanceof ScanCancelledError || isCancelled()) {
        this.db.markScanCancelled(scanId);
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Unexpected failure occurred while scanning.';
      this.db.markScanFailed(scanId, message);
    }
  }
}
