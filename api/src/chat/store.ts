import type { Turn } from '../ai/types.js';
import { withUser } from '../db/pool.js';
import { notFound, UserError } from '../lib/errors.js';
import { writeAnswer, type Answer } from './answer.js';

export interface Question {
  question: string;
  conversationId?: string;
  /** Limits the search to these documents. Empty or missing means all of them. */
  documentIds?: string[];
}

type AssistantBody = Answer | { status: 'removed' };

export async function ask(userId: string, { question, conversationId, documentIds }: Question) {
  const { history, documents, skipped } = await withUser(userId, async (tx) => {
    const scope = documentIds?.length ? documentIds : null;
    const { rows } = await tx.query<{ id: string; name: string; ready: boolean }>(
      `SELECT d.id, d.name, s.id IS NOT NULL AS ready
       FROM documents d LEFT JOIN searchable_versions s ON s.document_id = d.id
       WHERE $1::uuid[] IS NULL OR d.id = ANY($1) ORDER BY d.name`,
      [scope],
    );
    if (scope && rows.length < scope.length) throw notFound('One of the selected documents was');
    return {
      documents: rows.filter((r) => r.ready),
      skipped: rows.filter((r) => !r.ready).map((r) => r.name),
      history: conversationId ? await readHistory(userId, conversationId) : [],
    };
  });

  const started = Date.now();
  const { answer, used } = await writeAnswer(userId, question, history, documents);
  console.log(`answer: ${answer.status}, ${answer.claims.length} kept, ${answer.removed} removed, ${Date.now() - started} ms`);
  const body: Answer = { ...answer, skipped };

  return withUser(userId, async (tx) => {
    // A document can be deleted or replaced while the answer is being written. Lock what the answer
    // used, and drop the answer if any of it is gone, so deleted text is never saved again.
    const versions = [...new Set(used.map((p) => p.versionId))];
    await tx.query('SELECT 1 FROM document_versions WHERE id = ANY($1) ORDER BY id FOR SHARE', [versions]);
    const { rows: current } = await tx.query('SELECT id FROM searchable_versions WHERE id = ANY($1)', [versions]);
    if (current.length !== versions.length) {
      throw new UserError(409, 'A document changed while this answer was being written. Please ask again.');
    }

    let id = conversationId;
    if (!id) {
      const title = question.length > 80 ? `${question.slice(0, 77)}…` : question;
      const { rows } = await tx.query('INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING id', [userId, title]);
      id = rows[0].id as string;
    } else {
      const { rowCount } = await tx.query('UPDATE conversations SET updated_at = now() WHERE id = $1', [id]);
      if (!rowCount) throw notFound('Chat');
    }
    const insert = `INSERT INTO messages (conversation_id, user_id, role, body) VALUES ($1, $2, $3, $4) RETURNING id`;
    await tx.query(insert, [id, userId, 'user', { text: question }]);
    const { rows } = await tx.query(insert, [id, userId, 'assistant', body]);
    const messageId = rows[0].id as string;
    for (const versionId of versions) {
      const documentId = used.find((p) => p.versionId === versionId)!.documentId;
      await tx.query('INSERT INTO message_documents (message_id, user_id, document_id, version_id) VALUES ($1, $2, $3, $4)', [
        messageId,
        userId,
        documentId,
        versionId,
      ]);
    }
    return { conversationId: id, message: { id: messageId, role: 'assistant', outdated: [], ...body } };
  });
}

/** The chat so far, without answers whose documents were since deleted or replaced. */
async function readHistory(userId: string, conversationId: string): Promise<Turn[]> {
  const messages = await readMessages(userId, conversationId);
  return messages.slice(-8).flatMap((m): Turn[] => {
    if (m.role === 'user') return [{ role: 'user', text: m.text }];
    if (!('claims' in m) || m.outdated.length) return [];
    return [{ role: 'assistant', text: m.claims.map((c) => c.text).join(' ').slice(0, 1500) }];
  });
}

type Message = { id: string } & (
  | { role: 'user'; text: string }
  | ({ role: 'assistant'; outdated: string[] } & AssistantBody)
);

export const readMessages = (userId: string, conversationId: string) =>
  withUser(userId, async (tx) => {
    const { rowCount } = await tx.query('SELECT 1 FROM conversations WHERE id = $1', [conversationId]);
    if (!rowCount) throw notFound('Chat');
    const { rows } = await tx.query<{ id: string; role: string; body: object; outdated: string[] }>(
      `SELECT m.id, m.role, m.body, coalesce(array_agg(md.version_id) FILTER (
                WHERE md.version_id IS NOT NULL AND s.id IS NULL), '{}') AS outdated
       FROM messages m
       LEFT JOIN message_documents md ON md.message_id = m.id
       LEFT JOIN searchable_versions s ON s.id = md.version_id
       WHERE m.conversation_id = $1 GROUP BY m.id ORDER BY m.seq`,
      [conversationId],
    );
    return rows.map(({ body, outdated, ...m }) => ({ ...m, ...(m.role === 'assistant' ? { outdated } : {}), ...body }) as Message);
  });

export const listConversations = (userId: string) =>
  withUser(userId, async (tx) => {
    const { rows } = await tx.query(
      'SELECT id, title, updated_at AS "updatedAt" FROM conversations ORDER BY updated_at DESC LIMIT 100',
    );
    return rows;
  });

export const deleteConversation = (userId: string, id: string) =>
  withUser(userId, async (tx) => {
    const { rowCount } = await tx.query('DELETE FROM conversations WHERE id = $1', [id]);
    if (!rowCount) throw notFound('Chat');
  });
