import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

function loadEnvFile(envPath: string): void {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.join(repoRoot, '.env'));

const dataDir = path.resolve(repoRoot, process.env.DATA_DIR || './data');
const uploadsDir = path.join(dataDir, 'uploads');
const artifactsDir = path.join(dataDir, 'artifacts');

export type PdfEngineMode = 'auto' | 'verapdf' | 'fallback';

export const config = {
  repoRoot,
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  sessionSecret:
    process.env.SESSION_SECRET ||
    'accesslens-dev-session-secret-replace-in-production-2026',
  dataDir,
  uploadsDir,
  artifactsDir,
  dbPath: path.join(dataDir, 'accesslens.db'),
  retentionDays: Math.max(1, Number(process.env.RETENTION_DAYS || 30)),
  scanTimeoutMs: Math.max(10_000, Number(process.env.SCAN_TIMEOUT_MS || 60_000)),
  playwrightHeadless: process.env.PLAYWRIGHT_HEADLESS !== 'false',
  pdfEngineMode: (process.env.PDF_ENGINE_MODE || 'auto') as PdfEngineMode,
  verapdfUrl: (process.env.VERAPDF_URL || 'http://localhost:8080').replace(/\/+$/, ''),
  verapdfTimeoutMs: Math.max(10_000, Number(process.env.VERAPDF_TIMEOUT_MS || 180_000)),
  maxUploadBytes: Math.max(1, Number(process.env.MAX_UPLOAD_MB || 50)) * 1024 * 1024,
  seedAdminEmail: process.env.SEED_ADMIN_EMAIL || 'admin@accesslens.local',
  seedAdminPassword: process.env.SEED_ADMIN_PASSWORD || 'AdminPass123!',
  seedTesterEmail: process.env.SEED_TESTER_EMAIL || 'tester@accesslens.local',
  seedTesterPassword: process.env.SEED_TESTER_PASSWORD || 'TesterPass123!',
};

export function ensureStorageDirs(): void {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.mkdirSync(config.artifactsDir, { recursive: true });
}
