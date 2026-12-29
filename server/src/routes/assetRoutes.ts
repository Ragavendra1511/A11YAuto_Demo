import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { config } from '../config.js';
import { createAuthMiddleware } from '../auth/auth.js';
import type { AppDatabase } from '../db/database.js';

export function createAssetRouter(db: AppDatabase): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get('/:scanId/:filename', (req, res) => {
    const scanId = path.basename(req.params.scanId);
    const filename = path.basename(req.params.filename);

    if (!filename.endsWith('.png')) {
      res.status(400).json({ error: 'Invalid asset format.' });
      return;
    }

    const baseDir = path.resolve(config.artifactsDir);
    const targetPath = path.resolve(baseDir, scanId, filename);
    if (!targetPath.startsWith(baseDir + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Asset not found.' });
      return;
    }

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(targetPath);
  });

  return router;
}
