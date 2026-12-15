import { ai } from '../ai/index.js';
import { withSystem, withUser } from '../db/pool.js';
import { chunkBlocks, type Chunk } from '../ingest/chunk.js';
import { parseInSandbox } from '../ingest/sandbox.js';
import { UserError } from '../lib/errors.js';
import { similarity, sketch } from './sketch.js';

const MAX_ATTEMPTS = 3;
const SIMILAR = 0.3;

interface Job {
  id: string;
  user_id: string;
  version_id: string;
  attempts: number;
}

/** Processes uploads in the background, so a 300-page file does not hold up a web request. */
export function startWorker(concurrency = 2) {
  let stopped = false;
  const loop = async () => {
    while (!stopped) {
      const worked = await runNextJob().catch((err: Error) => {
        console.error('worker:', err.message);
        return false;
      });
      if (!worked) await new Promise((r) => setTimeout(r, 1000));
    }
  };
  const loops = Array.from({ length: concurrency }, loop);
  return async () => {
    stopped = true;
    await Promise.all(loops);
  };
}

export async function runNextJob(): Promise<boolean> {
  // Claiming a job hides it for a while. If this process dies, the job comes back by itself.
  const job = await withSystem(async (tx) => {
    const { rows } = await tx.query<Job>(
      `UPDATE jobs SET attempts = attempts + 1, run_after = now() + interval '15 minutes'
       WHERE id = (SELECT id FROM jobs WHERE run_after <= now() ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
    );
    return rows[0];
  });
  if (!job) return false;

  const started = Date.now();
  try {
    const count = await processVersion(job);
    console.log(`processed version ${job.version_id}: ${count} passages in ${Date.now() - started} ms`);
  } catch (err) {
    await onFailure(job, err);
  }
  return true;
}

async function processVersion({ id: jobId, user_id: userId, version_id: versionId }: Job): Promise<number> {
  const file = await withUser(userId, async (tx) => {
    const { rows } = await tx.query<{ data: Buffer; mime: string; filename: string }>(
      `SELECT f.data, v.mime, v.filename FROM document_versions v JOIN document_files f ON f.version_id = v.id
       WHERE v.id = $1`,
      [versionId],
    );
    return rows[0];
  });
  if (!file) return 0; // deleted while waiting

  const parsed = await parseInSandbox(file.data, file.mime);
  const chunks = chunkBlocks(parsed.blocks).map(clean);
  if (!chunks.length) throw new UserError(422, 'No readable text was found in this file.');
  const { embeddingModel, embed } = ai();
  const embeddings = await embed(
    chunks.map((c) => [file.filename, c.heading, c.context, c.content].filter(Boolean).join('\n')),
  );
  const fingerprint = sketch(chunks.map((c) => c.content).join('\n'));

  return withUser(userId, async (tx) => {
    const { rows } = await tx.query<{ document_id: string; version_no: number }>(
      'SELECT document_id, version_no FROM document_versions WHERE id = $1',
      [versionId],
    );
    if (!rows[0]) return 0; // deleted while we were working: store nothing
    const { document_id: documentId, version_no: versionNo } = rows[0];
    await tx.query('SELECT 1 FROM documents WHERE id = $1 FOR UPDATE', [documentId]);
    const others = await tx.query<{ id: string; version_no: number }>(
      'SELECT id, version_no FROM document_versions WHERE document_id = $1 FOR UPDATE',
      [documentId],
    );
    if (!others.rows.some((v) => v.id === versionId)) return 0;
    if (others.rows.some((v) => v.version_no > versionNo)) {
      // An even newer version was uploaded meanwhile, so this one will never be used.
      await tx.query('DELETE FROM document_versions WHERE id = $1', [versionId]);
      return 0;
    }

    await tx.query('DELETE FROM chunks WHERE version_id = $1', [versionId]); // when re-processing
    await tx.query(
      `INSERT INTO chunks (version_id, user_id, ord, kind, heading, context, content, pages, embedding, embedding_model)
       SELECT $1, $2, c.ord, c.kind, c.heading, c.context, c.content, c.pages, c.embedding::vector, $4
       FROM jsonb_to_recordset($3::jsonb)
         AS c(ord int, kind text, heading text, context text, content text, pages jsonb, embedding text)`,
      [
        versionId,
        userId,
        JSON.stringify(chunks.map((c, ord) => ({ ...c, ord, embedding: JSON.stringify(embeddings[ord]) }))),
        embeddingModel,
      ],
    );
    const similarTo = versionNo === 1 ? await findSimilar(tx, documentId, fingerprint) : null;
    await tx.query(
      `UPDATE document_versions SET status = 'ready', error = NULL, page_count = $2, warnings = $3,
         sketch = $4, similar_to = $5 WHERE id = $1`,
      [versionId, parsed.pageCount, JSON.stringify(parsed.warnings), fingerprint, similarTo],
    );
    // The new version is live, so the old one goes: file, passages and embeddings.
    await tx.query('DELETE FROM document_versions WHERE document_id = $1 AND version_no < $2', [documentId, versionNo]);
    await tx.query('DELETE FROM jobs WHERE id = $1', [jobId]);
    return chunks.length;
  });
}

async function findSimilar(tx: Parameters<Parameters<typeof withUser>[1]>[0], documentId: string, mine: number[]) {
  const { rows } = await tx.query<{ document_id: string; sketch: number[] }>(
    `SELECT v.document_id, v.sketch FROM searchable_versions s JOIN document_versions v ON v.id = s.id
     WHERE v.document_id <> $1 AND v.sketch IS NOT NULL`,
    [documentId],
  );
  const best = rows
    .map((r) => ({ id: r.document_id, score: similarity(mine, r.sketch) }))
    .sort((a, b) => b.score - a.score)[0];
  return best && best.score >= SIMILAR ? best.id : null;
}

/** Postgres text cannot hold NUL characters, and broken Unicode breaks JSON. */
const clean = (chunk: Chunk): Chunk => {
  const fix = (s: string) => s.replaceAll('\0', ' ').toWellFormed();
  return { ...chunk, heading: fix(chunk.heading), context: fix(chunk.context), content: fix(chunk.content) };
};

async function onFailure(job: Job, err: unknown) {
  const known = err instanceof UserError;
  if (!known) console.error(`version ${job.version_id}, attempt ${job.attempts}:`, (err as Error).message);
  if (!known && job.attempts < MAX_ATTEMPTS) {
    await withSystem((tx) =>
      tx.query(`UPDATE jobs SET run_after = now() + make_interval(secs => $2) WHERE id = $1`, [job.id, 5 * 4 ** job.attempts]),
    );
    return;
  }
  const message = known ? err.message : 'Processing failed because of a problem on our side. Try uploading it again.';
  await withUser(job.user_id, async (tx) => {
    await tx.query(`UPDATE document_versions SET status = 'failed', error = $2 WHERE id = $1`, [job.version_id, message]);
    await tx.query('DELETE FROM jobs WHERE id = $1', [job.id]);
  });
}
