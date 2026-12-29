import fs from 'node:fs';
import type { AppDatabase } from '../db/database.js';

export function runRetentionCleanup(db: AppDatabase): { deletedCount: number; retentionDays: number } {
  const { retentionDays } = db.getRuntimeSettings();
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const cutoffIso = new Date(cutoffMs).toISOString();

  const expired = db.findExpiredScansWithUploads(cutoffIso);
  let deletedCount = 0;

  for (const item of expired) {
    try {
      if (item.uploadPath && fs.existsSync(item.uploadPath)) {
        fs.unlinkSync(item.uploadPath);
      }
      db.markUploadDeleted(item.id);
      deletedCount += 1;
    } catch {
      // Continue cleaning remaining uploads even if one file is locked
    }
  }

  return { deletedCount, retentionDays };
}
