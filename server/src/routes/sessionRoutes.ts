import { Router } from 'express';
import { createAuthMiddleware } from '../auth/auth.js';
import type { AppDatabase } from '../db/database.js';
import type { AuthSessionType } from '../types.js';

const VALID_TYPES = new Set<AuthSessionType>(['headers_cookies', 'storage_state', 'form_login']);

export function createSessionRouter(db: AppDatabase): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get('/', (_req, res) => {
    res.json({ sessions: db.listSavedSessions() });
  });

  router.post('/', (req, res) => {
    const { name, authType, targetHint, payload } = req.body as {
      name?: string;
      authType?: AuthSessionType;
      targetHint?: string;
      payload?: unknown;
    };

    if (!name?.trim()) {
      res.status(400).json({ error: 'Session name is required.' });
      return;
    }

    const resolvedType: AuthSessionType =
      authType && VALID_TYPES.has(authType) ? authType : 'headers_cookies';

    let payloadObj: Record<string, unknown>;
    if (typeof payload === 'string') {
      try {
        payloadObj = JSON.parse(payload) as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'Session payload must be valid JSON.' });
        return;
      }
    } else if (payload && typeof payload === 'object') {
      payloadObj = payload as Record<string, unknown>;
    } else {
      res.status(400).json({ error: 'Session configuration payload is required.' });
      return;
    }

    if (resolvedType === 'form_login') {
      if (
        typeof payloadObj.loginUrl !== 'string' ||
        typeof payloadObj.usernameSelector !== 'string' ||
        typeof payloadObj.passwordSelector !== 'string' ||
        typeof payloadObj.submitSelector !== 'string' ||
        typeof payloadObj.username !== 'string' ||
        typeof payloadObj.password !== 'string'
      ) {
        res.status(400).json({
          error:
            'Form login requires loginUrl, usernameSelector, passwordSelector, submitSelector, username, and password.',
        });
        return;
      }
    }

    const session = db.createSavedSession({
      name,
      authType: resolvedType,
      targetHint: targetHint || '',
      payloadJson: JSON.stringify({ authType: resolvedType, ...payloadObj }),
      createdBy: req.user!.id,
      createdByName: req.user!.name,
    });

    res.status(201).json({ session });
  });

  router.delete('/:id', (req, res) => {
    const existing = db.listSavedSessions().find((s) => s.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Saved session not found.' });
      return;
    }
    if (req.user!.role !== 'administrator' && existing.createdBy !== req.user!.id) {
      res.status(403).json({ error: 'Only the creator or an administrator can delete this session.' });
      return;
    }
    db.deleteSavedSession(req.params.id);
    res.json({ ok: true });
  });

  return router;
}
