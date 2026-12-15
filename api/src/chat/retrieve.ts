import { ai } from '../ai/index.js';
import type { Plan } from '../ai/types.js';
import { withUser, type Tx } from '../db/pool.js';

export interface Passage {
  id: string;
  versionId: string;
  documentId: string;
  documentName: string;
  versionNo: number;
  kind: 'text' | 'table';
  heading: string;
  context: string;
  content: string;
  pages: { offset: number; page: number }[];
}

export interface Retrieved {
  passages: Passage[];
  /** Set for overviews that could not include the whole document. */
  sampled?: { used: number; total: number };
}

const CANDIDATES = 40;
const LOOKUP_PASSAGES = 14;
const OVERVIEW_PASSAGES = 40;

const COLUMNS = `c.id, c.version_id AS "versionId", v.document_id AS "documentId", v.name AS "documentName",
  v.version_no AS "versionNo", c.kind, c.heading, c.context, c.content, c.pages`;

export async function retrieve(userId: string, plan: Plan, documentIds: string[]): Promise<Retrieved> {
  if (plan.mode === 'overview') return withUser(userId, (tx) => sampleEvenly(tx, documentIds));

  const searches = [...new Set([plan.question, ...plan.searches])];
  const { embed, embeddingModel } = ai();
  const vectors = await embed(searches);

  return withUser(userId, async (tx) => {
    const scores = new Map<string, number>();
    for (const [i, search] of searches.entries()) {
      // Meaning finds "how do I leave the contract" -> "termination". Words find "HL-1087".
      const { rows: byMeaning } = await tx.query<{ id: string }>(
        `SELECT c.id FROM chunks c JOIN searchable_versions v ON v.id = c.version_id
         WHERE v.document_id = ANY($1) AND c.embedding_model = $2
         ORDER BY c.embedding <=> $3::vector LIMIT ${CANDIDATES}`,
        [documentIds, embeddingModel, JSON.stringify(vectors[i])],
      );
      const { rows: byWords } = await tx.query<{ id: string }>(
        `WITH q AS (SELECT replace(plainto_tsquery('english', $2)::text, '&', '|')::tsquery AS query)
         SELECT c.id FROM q, chunks c JOIN searchable_versions v ON v.id = c.version_id
         WHERE v.document_id = ANY($1) AND c.tsv @@ q.query
         ORDER BY ts_rank_cd(c.tsv, q.query, 1) DESC, c.id LIMIT ${CANDIDATES}`,
        [documentIds, search],
      );
      // Reciprocal rank fusion: combine by position, since the two scores are not comparable.
      for (const list of [byMeaning, byWords]) {
        list.forEach(({ id }, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (60 + rank)));
      }
    }
    const best = [...scores].sort((a, b) => b[1] - a[1]).slice(0, LOOKUP_PASSAGES).map(([id]) => id);
    const { rows } = await tx.query<Passage>(
      `SELECT ${COLUMNS} FROM chunks c JOIN searchable_versions v ON v.id = c.version_id WHERE c.id = ANY($1)`,
      [best],
    );
    return { passages: rows.sort((a, b) => best.indexOf(a.id) - best.indexOf(b.id)) };
  });
}

/** For "summarise this": the start of each document plus passages spread over the rest of it. */
async function sampleEvenly(tx: Tx, documentIds: string[]): Promise<Retrieved> {
  const perDocument = Math.max(2, Math.floor(OVERVIEW_PASSAGES / documentIds.length));
  const { rows } = await tx.query<Passage & { total: number }>(
    `SELECT * FROM (
       SELECT ${COLUMNS}, c.ord, count(*) OVER (PARTITION BY c.version_id) AS n,
              (count(*) OVER ())::int AS total
       FROM chunks c JOIN searchable_versions v ON v.id = c.version_id
       WHERE v.document_id = ANY($1)
     ) all_passages
     WHERE ord < 2 OR ord % greatest(1, ceil(n::numeric / $2)) = 0
     ORDER BY "documentName", ord LIMIT ${OVERVIEW_PASSAGES + 10}`,
    [documentIds, perDocument],
  );
  const total = rows[0]?.total ?? 0;
  return { passages: rows, sampled: rows.length < total ? { used: rows.length, total } : undefined };
}
