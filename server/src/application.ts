import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { AppDatabase } from './db/database.js';
import { ScanQueue } from './scanners/queue.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createScanRouter } from './routes/scanRoutes.js';
import { createIssueRouter } from './routes/issueRoutes.js';
import { createAdminRouter } from './routes/adminRoutes.js';
import { createRulesRouter } from './routes/rulesRoutes.js';
import { createSessionRouter } from './routes/sessionRoutes.js';
import { createAssetRouter } from './routes/assetRoutes.js';

export function createApp(options?: { dbPath?: string; startQueue?: boolean }): {
  app: Express;
  db: AppDatabase;
  queue: ScanQueue;
} {
  const db = new AppDatabase(options?.dbPath);
  const queue = new ScanQueue(db);

  if (options?.startQueue !== false) {
    queue.recoverPendingScans();
  }

  const app = express();
  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'AccessLens' });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/scans', createScanRouter(db, queue));
  app.use('/api/issues', createIssueRouter(db));
  app.use('/api/admin', createAdminRouter(db));
  app.use('/api/rules', createRulesRouter(db));
  app.use('/api/sessions', createSessionRouter(db));
  app.use('/api/assets', createAssetRouter(db));

  const clientDistDir = path.join(config.repoRoot, 'client', 'dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  return { app, db, queue };
}
