import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { UserError } from '../lib/errors.js';

const COOKIE = 'session';
const DAYS = 14;
const cookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: config.cookieSecure,
  path: '/',
};

const hash = (token: string) => createHash('sha256').update(token).digest();

function readToken(req: Request) {
  const pair = req.headers.cookie?.split('; ').find((c) => c.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

export async function startSession(res: Response, userId: string) {
  const token = randomBytes(32).toString('base64url');
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  await pool.query(
    `INSERT INTO sessions VALUES ($1, $2, now() + make_interval(days => $3))`,
    [hash(token), userId, DAYS],
  );
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: DAYS * 86_400_000 });
}

export async function endSession(req: Request, res: Response) {
  const token = readToken(req);
  if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hash(token)]);
  res.clearCookie(COOKIE, cookieOptions);
}

export interface SessionUser {
  id: string;
  email: string;
}

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const token = readToken(req);
  const { rows } = token
    ? await pool.query<SessionUser>(
        `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [hash(token)],
      )
    : { rows: [] };
  if (!rows[0]) throw new UserError(401, 'Please log in.', 'unauthenticated');
  res.locals.user = rows[0];
  next();
}

export const currentUser = (res: Response) => res.locals.user as SessionUser;
