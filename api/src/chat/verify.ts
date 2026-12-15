import type { DraftClaim } from '../ai/types.js';
import type { Passage } from './retrieve.js';

/**
 * Checks, in code, that what the model wrote is backed by the documents. The model cannot talk its
 * way past this: a quote is in the passage or it is not, and a number is in the quote or it is not.
 */

export interface Located {
  passage: Passage;
  /** The exact text from the document, not the model's copy of it. */
  quote: string;
  page: number | null;
}
export interface CheckedClaim {
  text: string;
  evidence: Located[];
}

export function checkClaim(claim: DraftClaim, passages: Map<string, Passage>, question: string): CheckedClaim | null {
  const text = claim.text.trim();
  if (!text) return null;
  const evidence = claim.evidence.flatMap((e) => {
    const passage = passages.get(e.source);
    const found = passage && locate(e.quote, passage);
    return found ? [{ ...found, asQuoted: e.quote }] : [];
  });
  if (!evidence.length) return null;

  // Every number in the claim must appear in the quoted words, the table or section titles around
  // them, or the user's own question. This catches a changed digit or a figure from nowhere.
  const known = numbersIn(
    [question, ...evidence.flatMap((e) => [e.asQuoted, e.passage.documentName, e.passage.heading, e.passage.context])].join(' '),
  );
  if ([...numbersIn(text)].some((n) => !known.has(n))) return null;

  return { text, evidence: evidence.map(({ asQuoted: _drop, ...e }) => e) };
}

/** Finds a quote in a passage, ignoring only spacing, letter case and typographic variants. */
export function locate(quote: string, passage: Passage): Located | null {
  const content = flatten(passage.content);
  if (flatten(quote).text.length < 6) return null; // too short to prove anything

  const whole = find(content, quote);
  if (whole) return at(passage, whole.start, whole.end);

  // The model may quote some cells of a table row, or shorten with "…". The parts must all be there,
  // in order, and for tables within one single row.
  const parts = quote
    .split(passage.kind === 'table' ? /\||…|\.{3}/ : /…|\.{3}|\[…\]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;
  const areas = passage.kind === 'table' ? linesOf(passage.content) : [{ start: 0, text: passage.content }];
  for (const area of areas) {
    const flat = flatten(area.text);
    let from = 0;
    let first = -1;
    let last = -1;
    const ok = parts.every((part) => {
      const hit = find(flat, part, from);
      if (!hit) return false;
      if (first === -1) first = hit.start;
      last = hit.end;
      from = hit.next;
      return true;
    });
    if (ok && passage.kind === 'table') return at(passage, area.start, area.start + area.text.length);
    if (ok && last - first <= 1200) return at(passage, area.start + first, area.start + last);
  }
  return null;
}

function at(passage: Passage, start: number, end: number): Located {
  const page = passage.pages.findLast((p) => p.offset <= start)?.page ?? passage.pages[0]?.page ?? null;
  return { passage, quote: passage.content.slice(start, end).trim(), page };
}

function linesOf(content: string) {
  let start = 0;
  return content.split('\n').map((text) => {
    const line = { start, text };
    start += text.length + 1;
    return line;
  });
}

interface Flat {
  raw: string;
  text: string;
  /** Position in the original of each character that was kept. */
  index: number[];
}

const VARIANTS: Record<string, string> = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '−': '-', '‑': '-' };

function flatten(raw: string): Flat {
  let text = '';
  const index: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (/\s/.test(raw[i]!)) continue;
    for (const c of (VARIANTS[raw[i]!] ?? raw[i]!.normalize('NFKC')).toLowerCase()) {
      text += c;
      for (let k = 0; k < c.length; k++) index.push(i);
    }
  }
  return { raw, text, index };
}

function find(content: Flat, quote: string, from = 0) {
  const wanted = flatten(quote).text;
  if (!wanted) return null;
  for (let i = content.text.indexOf(wanted, from); i !== -1; i = content.text.indexOf(wanted, i + 1)) {
    const next = i + wanted.length;
    const start = content.index[i]!;
    const end = content.index[next - 1]! + 1;
    // "$1,20" must not match inside "$1,200", nor "5%" inside "99.5%".
    const cutsStart = /^\d/.test(wanted) && /\d[.,]?$/.test(content.raw.slice(Math.max(0, start - 2), start));
    const cutsEnd = /\d$/.test(wanted) && /^[.,]?\d/.test(content.raw.slice(end, end + 2));
    if (!cutsStart && !cutsEnd) return { start, end, next };
  }
  return null;
}

export function numbersIn(text: string): Set<string> {
  const found = text.normalize('NFKC').match(/\d+(?:[.,]\d+)*/g) ?? [];
  return new Set(
    found.map((n) =>
      n
        .replace(/,(?=\d{2,3}(\D|$))/g, '') // 1,200 and 1200 are the same, so are 1,20,000 and 120000
        .replace(/^0+(?=\d)/, '')
        .replace(/(\.\d*?)0+$/, '$1')
        .replace(/\.$/, ''),
    ),
  );
}
