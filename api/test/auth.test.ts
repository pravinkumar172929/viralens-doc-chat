import { afterAll, beforeAll, expect, test } from 'vitest';
import { pool } from '../src/db/pool.js';
import { Client, signUp, startApp } from './helpers.js';

let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => void (app = await startApp()));
afterAll(() => app.close());

test('sign up, log out, log in', async () => {
  const user = await signUp(app.base);
  expect((await user.send('GET', '/auth/me')).json.email).toBe(user.email);

  const stolen = user.cookie;
  await user.send('POST', '/auth/logout');
  user.cookie = stolen;
  expect((await user.send('GET', '/auth/me')).status).toBe(401); // logout ends the session itself

  const wrong = await user.send('POST', '/auth/login', { email: user.email, password: 'wrong password' });
  expect(wrong.status).toBe(401);
  const unknown = await user.send('POST', '/auth/login', { email: 'nobody@example.com', password: 'wrong password' });
  expect(unknown.json).toEqual(wrong.json); // does not reveal which emails have accounts

  const right = await user.send('POST', '/auth/login', { email: user.email.toUpperCase(), password: 'correct horse' });
  expect(right.status).toBe(200);
});

test('writes from another site are blocked', async () => {
  const logout = async (headers: Record<string, string>) =>
    (await new Client(app.base).send('POST', '/auth/logout', {}, headers)).status;
  expect(await logout({ origin: 'https://evil.example' })).toBe(403);
  expect(await logout({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).toBe(403);
  expect(await logout({ origin: 'http://127.0.0.1:3000', 'sec-fetch-site': 'same-origin' })).toBe(204);
});

test('a query that forgets to set the user sees no documents at all', async () => {
  const { rows } = await pool.query("SELECT current_user, count(*)::int AS n FROM documents");
  expect(rows[0]).toEqual({ current_user: 'docchat_app', n: 0 });
  await expect(pool.query("INSERT INTO documents (user_id, name) VALUES (gen_random_uuid(), 'x')")).rejects.toThrow(
    /row-level security/,
  );
});
