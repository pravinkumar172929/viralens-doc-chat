import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { ZodError } from 'zod';
import { authRoutes } from './auth/routes.js';
import { requireUser } from './auth/sessions.js';
import { chatRoutes } from './chat/routes.js';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { documentRoutes } from './documents/routes.js';
import { UserError } from './lib/errors.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // the Next.js server sits in front and forwards the client address
  app.use(helmet({ xFrameOptions: { action: 'sameorigin' }, crossOriginResourcePolicy: { policy: 'same-origin' } }));
  app.use(blockCrossSiteWrites);
  app.use(express.json({ limit: '100kb' }));
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store'); // nothing here may sit in a shared cache
    next();
  });

  app.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true, aiProvider: config.ai.provider });
  });
  app.use('/api/auth', authRoutes);
  app.use('/api/documents', requireUser, documentRoutes);
  app.use('/api/chats', requireUser, chatRoutes);

  app.use('/api', () => {
    throw new UserError(404, 'Not found.');
  });
  app.use(onError);
  return app;
}

/** SameSite cookies already stop most CSRF. This rejects any write a browser says is from elsewhere. */
function blockCrossSiteWrites(req: Request, _res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && origin && origin !== config.webOrigin) {
    throw new UserError(403, 'Request blocked: unexpected origin.');
  }
  next();
}

function onError(err: unknown, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  if (err instanceof UserError) {
    res.status(err.status).json({ error: err.message, code: err.code });
  } else if (err instanceof ZodError) {
    res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid request.' });
  } else if (err instanceof Error && 'status' in err && typeof err.status === 'number' && err.status < 500) {
    res.status(err.status).json({ error: 'Invalid request.' });
  } else {
    console.error(`${req.method} ${req.path} failed:`, err instanceof Error ? err.stack : err);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  }
}
