import { Router } from 'express';
import { config } from '../config.js';
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  createAuthMiddleware,
} from '../auth/auth.js';
import { verifyPassword, type AppDatabase } from '../db/database.js';

export function createAuthRouter(db: AppDatabase): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(db);

  router.post('/login', (req, res) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const userRecord = db.findUserByEmail(email);
    if (!userRecord || !userRecord.isActive || !verifyPassword(password, userRecord.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = {
      id: userRecord.id,
      email: userRecord.email,
      name: userRecord.name,
      role: userRecord.role,
      isActive: userRecord.isActive,
      createdAt: userRecord.createdAt,
    };

    const token = createSessionToken(user);
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      maxAge: 12 * 60 * 60 * 1000,
    });

    res.json({ user, token });
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE_NAME);
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
