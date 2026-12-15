import pg from 'pg';
import { config } from '../config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
pool.on('error', (err) => console.error('idle database connection failed:', err.message));

export type Tx = pg.PoolClient;

async function transaction<T>(userId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let broken: Error | undefined;
  try {
    await tx.query('BEGIN');
    // "true" = local to this transaction, so the setting cannot leak to the next request.
    if (userId) await tx.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(tx);
    await tx.query('COMMIT');
    return result;
  } catch (err) {
    await tx.query('ROLLBACK').catch((e: Error) => (broken = e));
    throw err;
  } finally {
    tx.release(broken);
  }
}

/** The only way to touch user data. Row-level security hides every other user's rows. */
export const withUser = <T>(userId: string, fn: (tx: Tx) => Promise<T>) => transaction(userId, fn);

/** For tables that exist outside any one user: logins and the job queue. */
export const withSystem = <T>(fn: (tx: Tx) => Promise<T>) => transaction(null, fn);
