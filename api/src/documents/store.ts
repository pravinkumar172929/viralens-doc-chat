import { createHash } from 'node:crypto';
import { config } from '../config.js';
import { withUser, type Tx } from '../db/pool.js';
import { detectType } from '../ingest/parse.js';
import { notFound, UserError } from '../lib/errors.js';
import { baseName } from './sketch.js';

export interface Upload {
  filename: string;
  data: Buffer;
  /** The document this is a new version of. */
  replaces?: string;
  /** The user was asked and said this is a separate document. */
  separate?: boolean;
}

export async function addDocument(userId: string, upload: Upload) {
  const mime = detectType(upload.data, upload.filename);
  const sha256 = createHash('sha256').update(upload.data).digest();

  return withUser(userId, async (tx) => {
    const { rows: existing } = await tx.query<{ id: string; name: string; sha256: Buffer; filename: string }>(
      `SELECT DISTINCT ON (d.id) d.id, d.name, v.sha256, v.filename
       FROM documents d JOIN document_versions v ON v.document_id = d.id
       ORDER BY d.id, v.version_no DESC`,
    );
    const same = existing.find((d) => d.sha256.equals(sha256));
    if (same) throw new UserError(409, `You already have this exact file, as "${same.name}".`, 'duplicate');

    let documentId = upload.replaces;
    if (documentId) {
      const { rowCount } = await tx.query('SELECT 1 FROM documents WHERE id = $1 FOR UPDATE', [documentId]);
      if (!rowCount) throw notFound('Document');
      await tx.query('UPDATE documents SET name = $2 WHERE id = $1', [documentId, upload.filename]);
    } else {
      if (!upload.separate) {
        const base = baseName(upload.filename);
        const match = existing.find((d) => d.name === upload.filename || (base && baseName(d.filename) === base));
        if (match) throw new PossibleNewVersion(match.id, match.name);
      }
      if (existing.length >= config.limits.documentsPerUser) {
        throw new UserError(409, `You have reached the limit of ${config.limits.documentsPerUser} documents.`);
      }
      const { rows } = await tx.query('INSERT INTO documents (user_id, name) VALUES ($1, $2) RETURNING id', [
        userId,
        upload.filename,
      ]);
      documentId = rows[0].id as string;
    }

    const { rows } = await tx.query(
      `INSERT INTO document_versions (document_id, user_id, version_no, filename, mime, size_bytes, sha256)
       SELECT $1, $2, coalesce(max(version_no), 0) + 1, $3, $4, $5, $6
       FROM document_versions WHERE document_id = $1
       RETURNING id`,
      [documentId, userId, upload.filename, mime, upload.data.length, sha256],
    );
    await tx.query('INSERT INTO document_files VALUES ($1, $2, $3)', [rows[0].id, userId, upload.data]);
    await tx.query('INSERT INTO jobs (user_id, version_id) VALUES ($1, $2)', [userId, rows[0].id]);
    return { id: documentId, versionId: rows[0].id as string };
  });
}

/** Asks instead of guessing: treating a separate document as a new version would delete the old one. */
export class PossibleNewVersion extends UserError {
  constructor(
    readonly documentId: string,
    readonly documentName: string,
  ) {
    super(409, `Is this a new version of "${documentName}"?`, 'possible_new_version');
  }
}

export const listDocuments = (userId: string) =>
  withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `SELECT DISTINCT ON (d.id) d.id, d.name, d.created_at AS "createdAt",
              v.id AS "versionId", v.version_no AS "versionNo", v.status, v.error, v.mime,
              v.page_count AS "pageCount", v.size_bytes AS "sizeBytes", v.warnings,
              v.created_at AS "uploadedAt",
              v.version_no > 1 AND EXISTS (SELECT 1 FROM document_versions o
                WHERE o.document_id = d.id AND o.version_no < v.version_no) AS "hasPrevious",
              s.id AS "similarId", s.name AS "similarName"
       FROM documents d
       JOIN document_versions v ON v.document_id = d.id
       LEFT JOIN documents s ON s.id = v.similar_to
       ORDER BY d.id, v.version_no DESC`,
    );
    return rows.sort((a, b) => b.uploadedAt - a.uploadedAt);
  });

/**
 * Removes the document, every version, file, passage and embedding. Answers that used it lose their
 * text too, because they contain quotes from it.
 */
export const deleteDocument = (userId: string, documentId: string) =>
  withUser(userId, async (tx) => {
    // Lock first: an answer being saved right now holds these rows, and must be visible below.
    await tx.query('SELECT 1 FROM document_versions WHERE document_id = $1 FOR UPDATE', [documentId]);
    await eraseAnswers(tx, documentId);
    const { rowCount } = await tx.query('DELETE FROM documents WHERE id = $1', [documentId]);
    if (!rowCount) throw notFound('Document');
  });

async function eraseAnswers(tx: Tx, documentId: string) {
  await tx.query(
    `WITH used AS (DELETE FROM message_documents WHERE message_id IN
       (SELECT message_id FROM message_documents WHERE document_id = $1) RETURNING message_id)
     UPDATE messages SET body = '{"status": "removed"}' WHERE id IN (SELECT message_id FROM used)`,
    [documentId],
  );
}

/** After a new version failed to process: drop it and go back to the one before. */
export const restorePrevious = (userId: string, documentId: string) =>
  withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `SELECT id, status, filename FROM document_versions WHERE document_id = $1 ORDER BY version_no DESC FOR UPDATE`,
      [documentId],
    );
    if (!rows.length) throw notFound('Document');
    if (rows.length < 2 || rows[0].status !== 'failed') throw new UserError(409, 'There is no earlier version to go back to.');
    await tx.query('DELETE FROM document_versions WHERE id = $1', [rows[0].id]);
    await tx.query('UPDATE documents SET name = $2 WHERE id = $1', [documentId, rows[1].filename]);
  });

/** The user confirmed that `newerId` is really a new version of the document it resembles. */
export const mergeAsNewVersion = (userId: string, newerId: string) =>
  withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      `SELECT v.id, v.similar_to FROM searchable_versions s JOIN document_versions v ON v.id = s.id
       WHERE s.document_id = $1`,
      [newerId],
    );
    const olderId = rows[0]?.similar_to;
    if (!olderId) throw new UserError(409, 'These documents can no longer be merged.');
    await tx.query('SELECT 1 FROM documents WHERE id = ANY($1) ORDER BY id FOR UPDATE', [[newerId, olderId]]);
    await tx.query(
      `UPDATE document_versions SET document_id = $2, similar_to = NULL,
         version_no = (SELECT max(version_no) + 1 FROM document_versions WHERE document_id = $2)
       WHERE id = $1`,
      [rows[0].id, olderId],
    );
    await tx.query('DELETE FROM document_versions WHERE document_id = $1 AND id <> $2', [olderId, rows[0].id]);
    await tx.query('UPDATE message_documents SET document_id = $2 WHERE document_id = $1', [newerId, olderId]);
    await tx.query('UPDATE documents SET name = (SELECT name FROM documents WHERE id = $1) WHERE id = $2', [newerId, olderId]);
    await tx.query('DELETE FROM documents WHERE id = $1', [newerId]);
    return { id: olderId as string };
  });

export const keepSeparate = (userId: string, documentId: string) =>
  withUser(userId, (tx) => tx.query('UPDATE document_versions SET similar_to = NULL WHERE document_id = $1', [documentId]));

export const readFile = (userId: string, versionId: string) =>
  withUser(userId, async (tx) => {
    const { rows } = await tx.query<{ filename: string; mime: string; data: Buffer }>(
      `SELECT v.filename, v.mime, f.data FROM document_versions v JOIN document_files f ON f.version_id = v.id
       WHERE v.id = $1`,
      [versionId],
    );
    if (!rows[0]) throw notFound('File');
    return rows[0];
  });

export const readPassage = (userId: string, chunkId: string) =>
  withUser(userId, async (tx) => {
    const { rows } = await tx.query('SELECT kind, heading, context, content FROM chunks WHERE id = $1', [chunkId]);
    if (!rows[0]) throw notFound('Passage');
    return rows[0];
  });
