import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { currentUser } from '../auth/sessions.js';

const message = { error: 'Too many requests. Please wait a few minutes and try again.' };
const shared = { message, standardHeaders: 'draft-8', legacyHeaders: false } as const;

/** Slows down password guessing and bulk sign-ups. */
export const perIp = (limit: number) =>
  rateLimit({ ...shared, windowMs: 15 * 60_000, limit, keyGenerator: (req) => ipKeyGenerator(req.ip ?? '') });

/** Each question and upload costs money, and anyone can sign up. */
export const perUser = (limit: number, minutes: number) =>
  rateLimit({ ...shared, windowMs: minutes * 60_000, limit, keyGenerator: (_req, res) => currentUser(res).id });
