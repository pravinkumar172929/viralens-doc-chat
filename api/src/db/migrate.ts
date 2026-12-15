import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { config } from '../config.js';

/** Applies pending .sql files as the admin, then (re)grants the app role its limited rights. */
export async function migrate() {
  const client = new pg.Client({ connectionString: config.adminDatabaseUrl });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727274)'); // two instances may start at once
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');

    const dir = new URL('./migrations/', import.meta.url);
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      const done = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
      if (done.rowCount) continue;
      await client.query('BEGIN');
      try {
        await client.query(await readFile(new URL(name, dir), 'utf8'));
        await client.query('INSERT INTO schema_migrations VALUES ($1)', [name]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
    await ensureAppRole(client);
    await requeueWork(client);
  } finally {
    await client.end();
  }
}

async function ensureAppRole(client: pg.Client) {
  const url = new URL(config.databaseUrl);
  const role = decodeURIComponent(url.username);
  const { rows } = await client.query(
    'SELECT rolsuper OR rolbypassrls AS unsafe FROM pg_roles WHERE rolname = $1',
    [role],
  );
  // Row-level security does not apply to superusers, so refuse to run as one.
  if (rows[0]?.unsafe) throw new Error(`DATABASE_URL must not use "${role}": it bypasses row-level security`);

  const ident = client.escapeIdentifier(role);
  if (!rows.length) {
    const password = client.escapeLiteral(decodeURIComponent(url.password));
    await client.query(`CREATE ROLE ${ident} LOGIN PASSWORD ${password}`);
  }
  await client.query(`GRANT USAGE ON SCHEMA public TO ${ident}`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ident}`);
  await client.query(`REVOKE ALL ON schema_migrations FROM ${ident}`);
}

/** Runs at start-up, when no worker is busy. */
async function requeueWork(client: pg.Client) {
  // Vectors from different models cannot be compared, so switching provider re-processes the files.
  const { rowCount } = await client.query(
    `WITH stale AS (
       UPDATE document_versions v SET status = 'processing'
       WHERE status = 'ready' AND EXISTS
         (SELECT 1 FROM chunks c WHERE c.version_id = v.id AND c.embedding_model <> $1)
       RETURNING id, user_id)
     INSERT INTO jobs (user_id, version_id) SELECT user_id, id FROM stale ON CONFLICT DO NOTHING`,
    [config.ai.embeddingModel],
  );
  if (rowCount) console.log(`AI provider changed: re-processing ${rowCount} documents`);
  // Pick up uploads that were interrupted by a restart now, not when their claim runs out.
  await client.query('UPDATE jobs SET run_after = now(), attempts = 0');
}
