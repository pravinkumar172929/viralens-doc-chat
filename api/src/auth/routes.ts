import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { UserError } from '../lib/errors.js';
import { perIp } from '../lib/limits.js';
import { checkPassword, hashPassword } from './password.js';
import { currentUser, endSession, requireUser, startSession } from './sessions.js';

const Email = z.email('Enter a valid email address.').max(254).transform((e) => e.toLowerCase());
const Credentials = z.object({
  email: Email,
  password: z.string().min(8, 'Use at least 8 characters for the password.').max(200),
});

export const authRoutes = Router();

authRoutes.post('/signup', perIp(20), async (req, res) => {
  const { email, password } = Credentials.parse(req.body);
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash) VALUES ($1, $2)
     ON CONFLICT (email) DO NOTHING RETURNING id, email`,
    [email, await hashPassword(password)],
  );
  if (!rows[0]) throw new UserError(409, 'An account with this email already exists. Try logging in.');
  await startSession(res, rows[0].id);
  res.status(201).json(rows[0]);
});

authRoutes.post('/login', perIp(20), async (req, res) => {
  const { email, password } = z.object({ email: Email, password: z.string().max(200) }).parse(req.body);
  const { rows } = await pool.query('SELECT id, email, password_hash FROM users WHERE email = $1', [email]);
  if (!(await checkPassword(password, rows[0]?.password_hash))) {
    throw new UserError(401, 'That email and password do not match.');
  }
  await startSession(res, rows[0].id);
  res.json({ id: rows[0].id, email: rows[0].email });
});

authRoutes.post('/logout', async (req, res) => {
  await endSession(req, res);
  res.status(204).end();
});

authRoutes.get('/me', requireUser, (_req, res) => {
  res.json(currentUser(res));
});

/** Deletes the account and, through cascading keys, every document, answer and session. */
authRoutes.delete('/me', requireUser, perIp(20), async (req, res) => {
  const { password } = z.object({ password: z.string().max(200) }).parse(req.body);
  const user = currentUser(res);
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [user.id]);
  if (!(await checkPassword(password, rows[0]?.password_hash))) {
    throw new UserError(403, 'That password is not correct.');
  }
  await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
  await endSession(req, res);
  res.status(204).end();
});
