import type { Block } from './types.js';

/** A passage small enough to search and cite. */
export interface Chunk {
  kind: 'text' | 'table';
  heading: string;
  /** For tables: caption, column names and group label, so the rows make sense on their own. */
  context: string;
  content: string;
  /** Where each page starts inside `content`, so a quote maps to its exact page. */
  pages: { offset: number; page: number }[];
}

const TARGET = 1500;
const OVERLAP = 200;

type TableBlock = Extract<Block, { kind: 'table' }>;

export function chunkBlocks(blocks: Block[]): Chunk[] {
  const chunks: Chunk[] = [];
  let heading = '';
  let current = new ChunkBuilder('text', '', '');
  let previousTable: { block: TableBlock; table: ReadTable } | undefined;

  const flush = (overlap = '') => {
    const done = current.build();
    if (done) chunks.push(done);
    current = new ChunkBuilder('text', heading, '');
    if (overlap) current.add(overlap, done?.pages.at(-1)?.page ?? null);
  };

  blocks.forEach((block, i) => {
    if (block.kind === 'table') {
      const before = blocks[i - 1];
      const continues =
        before && before === previousTable?.block && follows(before, block) ? previousTable.table : undefined;
      const caption = before ? captionFrom(before) : '';
      const table = readTable(block.rows, caption, continues);
      flush();
      chunks.push(...chunkTable(table, heading, block.page));
      previousTable = { block, table };
      return;
    }
    if (block.kind === 'heading') {
      const followsHeading = blocks[i - 1]?.kind === 'heading';
      heading = followsHeading && heading.length < 120 ? `${heading} > ${block.text}` : block.text;
      if (current.length > 500) flush();
      if (!current.length) current = new ChunkBuilder('text', heading, '');
    }
    for (const piece of splitText(block.text)) {
      if (current.length + piece.length > TARGET && current.length > 0) flush(tail(current.text));
      current.add(piece, block.page);
    }
  });
  flush();
  return chunks;
}

/** The line above a table usually says what it shows. Some tables also draw their header as a separate box. */
function captionFrom(before: Block) {
  if (before.kind === 'text') return before.text.length < 200 ? before.text : '';
  if (before.kind !== 'table' || before.rows.length > 3 || before.rows.some(isData)) return '';
  return `Columns: ${before.rows.map((r) => r.filter(Boolean).join(' | ')).join(' / ')}`;
}

const follows = (a: Block, b: TableBlock) =>
  a.kind === 'table' &&
  a.page !== null &&
  b.page === a.page + 1 &&
  a.rows[0]!.length === b.rows[0]!.length;

class ChunkBuilder {
  text = '';
  private pages: Chunk['pages'] = [];
  constructor(
    readonly kind: Chunk['kind'],
    readonly heading: string,
    readonly context: string,
  ) {}
  get length() {
    return this.text.length;
  }
  add(piece: string, page: number | null) {
    if (this.text) this.text += '\n';
    if (page !== null && this.pages.at(-1)?.page !== page) this.pages.push({ offset: this.text.length, page });
    this.text += piece;
  }
  build(): Chunk | null {
    if (!/[\p{L}\p{N}]/u.test(this.text)) return null;
    return { kind: this.kind, heading: this.heading, context: this.context, content: this.text, pages: this.pages };
  }
}

/** Splits long text at sentence ends, or at spaces when there are none. */
export function splitText(text: string, max = TARGET): string[] {
  if (text.length <= max) return [text];
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const ends = [...window.matchAll(/[.!?。]["')\]]?\s|\n/g)];
    const sentence = ends.length ? ends.at(-1)!.index + ends.at(-1)![0].length : 0;
    const cut = sentence > max / 2 ? sentence : window.lastIndexOf(' ') > max / 2 ? window.lastIndexOf(' ') + 1 : max;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut);
  }
  if (rest.trim()) pieces.push(rest.trim());
  return pieces;
}

/** The last sentence or so, repeated in the next passage so nothing is lost at the seam. */
function tail(text: string) {
  if (text.length <= OVERLAP) return '';
  const end = text.slice(-OVERLAP);
  const start = end.search(/[.!?]\s+|\n/);
  return start === -1 ? end.slice(end.indexOf(' ') + 1) : end.slice(start + 1).trim();
}

interface ReadTable {
  caption: string;
  labels: string[] | null;
  body: string[][];
}

const NUMERIC = /^[\s$€£₹¥(+\-–]*\d[\d\s.,:/\-–]*[%)]?$/;

export function readTable(rows: string[][], caption: string, continues?: ReadTable): ReadTable {
  if (continues) {
    const repeated = continues.labels && rows.findLastIndex((r) => sameRow(r, continues.labels!));
    return { ...continues, body: rows.slice(repeated !== null && repeated >= 0 ? repeated + 1 : 0) };
  }
  let body = rows;
  const titles: string[] = [];
  while (body.length > 2 && body[0]!.filter(Boolean).length === 1) {
    titles.push(body[0]!.find(Boolean)!);
    body = body.slice(1);
  }
  const depth = headerDepth(body);
  body = [...spreadGroupNames(body.slice(0, depth)), ...body.slice(depth)];
  const names = body[0]!.map((_, c) => [...new Set(body.slice(0, depth).map((r) => r[c]!).filter(Boolean))].join(' / '));
  // Two columns with one name would be impossible to tell apart, so number them.
  const labels = depth
    ? names.map((name, c) => (name && names.filter((n) => n === name).length > 1 ? `${name} [column ${c + 1}]` : name))
    : null;
  return { caption: [caption, ...titles].filter(Boolean).join(' – '), labels, body: body.slice(depth) };
}

/** A row with many numbers is data, not column names. */
function isData(row: string[]) {
  const filled = row.filter(Boolean);
  return filled.length > 1 && filled.filter((c) => NUMERIC.test(c)).length >= 0.4 * filled.length;
}

const sameRow = (row: string[], labels: string[]) => row.filter(Boolean).every((cell) => labels.some((l) => l.includes(cell)));

/** How many rows at the top are column names. 0 when the table starts straight with data. */
function headerDepth(rows: string[][]) {
  // "Field | Value" lists usually have no header row, and a false one would mislabel every value.
  if (rows.length < 2 || rows[0]!.length < 3) return 0;
  if (isData(rows[0]!) || rows[0]!.some((c) => c.length > 120)) return 0;
  const firstData = rows.slice(0, 6).findIndex(isData);
  if (firstData > 0 && firstData <= 4) return firstData;
  // No numbers to go by: take one row, plus any rows its cells were merged down into.
  let depth = 1;
  while (depth < Math.min(4, rows.length - 1)) {
    const filled = rows[depth]!.filter(Boolean);
    const shared = rows[depth]!.filter((c, i) => c && c === rows[depth - 1]![i]).length;
    if (shared < 0.4 * filled.length) break;
    depth++;
  }
  return depth;
}

/**
 * "Revenue" printed once above "Q2 | Q3" and "Cost" above the next "Q2 | Q3": without borders, the
 * group name lands on one column only. When the row below repeats itself, give each repeat its name.
 */
function spreadGroupNames(header: string[][]): string[][] {
  return header.map((row, r) => {
    const below = header[r + 1];
    const groups = row.slice(1).filter(Boolean);
    if (!below || groups.length < 2 || groups.length === row.length - 1) return row;
    const names = below.slice(1);
    const period = names.length / groups.length;
    if (!Number.isInteger(period) || !names.every((n, i) => n && n === names[i % period])) return row;
    return [row[0]!, ...names.map((_, i) => groups[Math.floor(i / period)]!)];
  });
}

/**
 * Writes each row with its column names ("Plan: Pro | Price: $40"). It is longer than a plain grid,
 * but the model cannot read a value from the wrong column, and a quoted row explains itself.
 */
function chunkTable(table: ReadTable, heading: string, page: number | null): Chunk[] {
  const { labels, body, caption } = table;
  const columns = labels?.filter(Boolean).join(' | ') ?? '';
  const chunks: Chunk[] = [];
  let group = '';
  const start = () =>
    new ChunkBuilder('table', heading, [caption, columns && `Columns: ${columns}`, group].filter(Boolean).join('\n'));
  let current = start();
  const flush = () => {
    const done = current.build();
    if (done) chunks.push(done);
    current = start();
  };
  for (const row of body.length ? body : labels ? [labels] : []) {
    const filled = row.filter(Boolean);
    const text = row
      .flatMap((cell, c) => (cell ? [labels?.[c] && filled.length > 1 ? `${labels[c]}: ${cell}` : cell] : []))
      .join(' | ');
    for (const piece of splitText(text, TARGET * 2)) {
      if (current.length && current.length + piece.length > TARGET) flush();
      current.add(piece, page);
    }
    if (filled.length === 1 && row[0] && row[0].length < 120) group = row[0];
  }
  flush();
  return chunks;
}
