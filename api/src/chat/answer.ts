import { ai } from '../ai/index.js';
import type { Source, Turn } from '../ai/types.js';
import { retrieve, type Passage, type Retrieved } from './retrieve.js';
import { checkClaim, type CheckedClaim } from './verify.js';

/** What is stored and shown. Every sentence in it is a checked claim or a quote from a document. */
export interface Answer {
  status: 'answered' | 'partial' | 'not_found' | 'no_documents';
  claims: { text: string; sources: number[] }[];
  sources: {
    chunkId: string;
    versionId: string;
    document: string;
    versionNo: number;
    heading: string;
    page: number | null;
    quote: string;
  }[];
  /** Statements the model made that failed a check and were left out. */
  removed: number;
  searched: number;
  /** Documents that were left out because their newest version is not ready. */
  skipped: string[];
  sampled?: Retrieved['sampled'];
}

export async function writeAnswer(
  userId: string,
  question: string,
  history: Turn[],
  documents: { id: string; name: string }[],
): Promise<{ answer: Omit<Answer, 'skipped'>; used: Passage[] }> {
  const empty = { claims: [], sources: [], removed: 0, searched: documents.length };
  if (!documents.length) return { answer: { ...empty, status: 'no_documents' }, used: [] };

  const plan = await ai().plan(question, history, documents.map((d) => d.name));
  const { passages, sampled } = await retrieve(userId, plan, documents.map((d) => d.id));
  if (!passages.length) return { answer: { ...empty, status: 'not_found' }, used: [] };

  const byId = new Map(passages.map((p, i) => [`S${i + 1}`, p]));
  const sources: Source[] = [...byId].map(([id, p]) => ({
    id,
    document: p.documentName,
    heading: p.heading,
    context: p.context,
    content: p.content,
  }));
  const draft = await ai().answer(plan.question, sources, plan.mode);
  const drafted = draft.claims.slice(0, 10);

  // Check 1, in code: the quotes exist and the numbers match.
  const quoted = drafted.flatMap((c) => checkClaim(c, byId, `${question} ${plan.question}`) ?? []);
  // Check 2, by a second model call that sees only the claim and its evidence: it really says this.
  const verdicts = quoted.length ? await ai().verify(quoted.map((c) => ({ text: c.text, evidence: evidenceFor(c) }))) : [];
  const kept = quoted.filter((_, i) => verdicts[i]);

  const removed = drafted.length - kept.length;
  if (!kept.length) return { answer: { ...empty, removed, sampled, status: 'not_found' }, used: [] };

  const answer: Omit<Answer, 'skipped'> = {
    ...empty,
    removed,
    sampled,
    status: draft.coverage === 'full' && removed === 0 ? 'answered' : 'partial',
    claims: [],
    sources: [],
  };
  for (const claim of kept) {
    const numbers = claim.evidence.map(({ passage, quote, page }) => {
      let i = answer.sources.findIndex((s) => s.chunkId === passage.id && s.quote === quote);
      if (i === -1) {
        i = answer.sources.length;
        answer.sources.push({
          chunkId: passage.id,
          versionId: passage.versionId,
          document: passage.documentName,
          versionNo: passage.versionNo,
          heading: passage.heading,
          page,
          quote,
        });
      }
      return i + 1;
    });
    answer.claims.push({ text: claim.text, sources: [...new Set(numbers)] });
  }
  return { answer, used: [...new Set(kept.flatMap((c) => c.evidence.map((e) => e.passage)))] };
}

const evidenceFor = (claim: CheckedClaim) =>
  claim.evidence.map(({ passage, quote }) =>
    [`Document: ${passage.documentName}`, passage.heading && `Section: ${passage.heading}`, passage.context, `Quote: ${quote}`]
      .filter(Boolean)
      .join('\n'),
  );
