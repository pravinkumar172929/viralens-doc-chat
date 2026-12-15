import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';

/** Runs the real app on a random port against the test database. */
export async function startApp() {
  await migrate();
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

/** A tiny browser: keeps its own cookie. */
export class Client {
  cookie = '';
  constructor(readonly base: string) {}

  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const isForm = body instanceof FormData;
    const res = await fetch(this.base + path, {
      method,
      headers: {
        cookie: this.cookie,
        ...(body && !isForm ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: isForm ? body : body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie().find((c) => c.startsWith('session='));
    if (set) this.cookie = set.split(';')[0]!;
    const text = await res.text();
    const isJson = res.headers.get('content-type')?.includes('json');
    return { status: res.status, headers: res.headers, text, json: isJson ? JSON.parse(text) : undefined };
  }
}

let n = 0;
export async function signUp(base: string) {
  const client = new Client(base);
  const email = `user${++n}-${Date.now()}@example.com`;
  const res = await client.send('POST', '/auth/signup', { email, password: 'correct horse' });
  return Object.assign(client, { email, id: res.json.id as string });
}
