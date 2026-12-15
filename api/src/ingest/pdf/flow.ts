import type { Block } from '../types.js';
import { groupIntoLines, joinLines, joinWords, median, type Rule, type Word } from './geometry.js';

/** A stretch of text on one line with no column-sized gap in it. */
interface Segment {
  text: string;
  x0: number;
  x1: number;
}
interface Line {
  segments: Segment[];
  y0: number;
  y1: number;
  size: number;
  bold: boolean;
}
interface Column {
  x0: number;
  x1: number;
}
export type Placed = Block & { y: number };

/** Reads everything outside ruled tables: headings, paragraphs, side-by-side columns, borderless tables. */
export function readFlow(words: Word[], rules: Rule[], page: number, bodySize: number): Placed[] {
  const lines = groupIntoLines(words).map(toLine);
  const out: Placed[] = [];
  let plain: Line[] = [];
  const flush = () => {
    out.push(...paragraphs(plain, page, bodySize));
    plain = [];
  };
  for (let i = 0; i < lines.length; ) {
    const end = regionEnd(lines, i);
    const region = end > i ? readColumns(lines.slice(i, end), rules, page, bodySize) : null;
    if (region) {
      flush();
      out.push(...region);
      i = end;
    } else {
      plain.push(lines[i]!);
      i++;
    }
  }
  flush();
  return out;
}

const MARKER = /^([•▪●◦‣·*–-]|\(?([a-z]|[ivx]{1,4}|\d{1,2}(\.\d{1,2})*)[.)]?)$/i;
const LIST_ITEM = /^([•▪●◦‣]|\(?([a-z]|[ivx]{1,4}|\d{1,2}(\.\d{1,2})*)[.)])\s/i;

function toLine(words: Word[]): Line {
  const size = Math.max(...words.map((w) => w.size));
  let groups: Word[][] = [];
  for (const word of words) {
    const last = groups.at(-1)?.at(-1);
    if (last && word.x0 - last.x1 < size) groups.at(-1)!.push(word);
    else groups.push([word]);
  }
  // "•      First point" is one list item, not a table row.
  const [a, b] = groups;
  if (groups.length === 2 && MARKER.test(joinWords(a!)) && /\p{L}{2}/u.test(joinWords(b!))) {
    if (b![0]!.x0 - a!.at(-1)!.x1 < 5 * size) groups = [words];
  }
  return {
    segments: groups.map((g) => ({ text: joinWords(g), x0: g[0]!.x0, x1: Math.max(...g.map((w) => w.x1)) })),
    y0: Math.min(...words.map((w) => w.y0)),
    y1: Math.max(...words.map((w) => w.y1)),
    size,
    bold: words.every((w) => w.bold),
  };
}

/** Where a run of multi-column lines starting at `start` ends, or `start` if there is none. */
function regionEnd(lines: Line[], start: number) {
  if (lines[start]!.segments.length < 2) return start;
  let end = start + 1;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i]!.y0 - lines[i - 1]!.y1 > 2.5 * lines[i]!.size) break;
    if (lines[i]!.segments.length >= 2) end = i + 1;
    else if (i - end >= 2) break; // a couple of single lines can be wrapped cells or row group labels
  }
  return end > start + 1 ? end : start;
}

function readColumns(lines: Line[], rules: Rule[], page: number, bodySize: number): Placed[] | null {
  const cols = findColumns(lines);
  if (cols.length < 2) return null;
  const cells = lines.map((line) => {
    const row = cols.map(() => [] as string[]);
    for (const s of line.segments) row[columnOf(s, cols)]!.push(s.text);
    return row.map((c) => c.join(' '));
  });

  // Newspaper-style columns: every column is prose, so read down each one instead of across.
  const typical = cols.map((_, c) => median(cells.map((r) => r[c]!.length).filter(Boolean)));
  if (lines.length >= 4 && typical.every((n) => n > 24)) {
    return cols.flatMap((_, c) => {
      const column = lines.flatMap((line) => {
        const segments = line.segments.filter((s) => columnOf(s, cols) === c);
        return segments.length ? [{ ...line, segments }] : [];
      });
      // Blocks keep this order when sorted, because they all get the region's position.
      return paragraphs(column, page, bodySize).map((b) => ({ ...b, y: lines[0]!.y0 }));
    });
  }

  const rows = mergeWrapped(lines, cells, rules, cols);
  const full = rows.filter((r) => r.filter(Boolean).length >= 2).length;
  if (full < 2 || (full < 3 && cols.length < 3)) return null;
  return [{ kind: 'table', page, rows, y: lines[0]!.y0 }];
}

/** Columns are separated by vertical strips that (almost) no text crosses. */
function findColumns(lines: Line[]): Column[] {
  const multi = lines.filter((l) => l.segments.length >= 2);
  const segments = multi.flatMap((l) => l.segments);
  const left = Math.floor(Math.min(...segments.map((s) => s.x0)));
  const right = Math.ceil(Math.max(...segments.map((s) => s.x1)));
  const cover = new Array<number>(right - left + 1).fill(0);
  for (const s of segments) {
    for (let x = Math.floor(s.x0) - left; x <= Math.ceil(s.x1) - left; x++) cover[x]! += 1;
  }
  const allowed = Math.floor(multi.length * 0.08); // the odd heading that spans columns
  const cols: Column[] = [];
  cover.forEach((n, i) => {
    if (n <= allowed) return;
    const x = i + left;
    const last = cols.at(-1);
    if (last && x - last.x1 <= 3) last.x1 = x;
    else cols.push({ x0: x, x1: x });
  });
  return cols;
}

function columnOf(s: Segment, cols: Column[]) {
  let best = 0;
  let most = -Infinity;
  cols.forEach((c, i) => {
    const shared = Math.min(s.x1, c.x1) - Math.max(s.x0, c.x0);
    if (shared > most + 0.5) [best, most] = [i, shared];
  });
  return best;
}

/** Puts cells whose text wraps onto several lines back into one row. */
function mergeWrapped(lines: Line[], cells: string[][], rules: Rule[], cols: Column[]) {
  const [x0, x1] = [cols[0]!.x0, cols.at(-1)!.x1];
  const dividers = rules
    .filter((r) => Math.min(r.to, x1) - Math.max(r.from, x0) > 0.7 * (x1 - x0))
    .map((r) => r.at);
  const band = (line: Line) => dividers.filter((y) => y < (line.y0 + line.y1) / 2).length;
  const bands = new Set(lines.map(band)).size;
  // A line under the header and one at the bottom is decoration. Lines between most rows mark rows.
  const ruled = bands >= 3 && lines.length / bands <= 4;

  const rows: string[][] = [];
  lines.forEach((line, i) => {
    const row = cells[i]!;
    const previous = rows.at(-1);
    const filled = row.filter(Boolean);
    const close = i > 0 && line.y0 - lines[i - 1]!.y1 < 0.9 * line.size;
    const wraps = ruled
      ? i > 0 && band(line) === band(lines[i - 1]!)
      : close &&
        filled.length < row.length &&
        (row[0] === ''
          ? filled.every((t) => !/^[\d$€£₹(.,%+-]+$/.test(t))
          : filled.length === 1 && /^[\p{Ll}(&]/u.test(row[0]!));
    if (previous && wraps) {
      row.forEach((t, c) => {
        if (t) previous[c] = joinLines(previous[c]!, t);
      });
    } else rows.push([...row]);
  });
  return rows;
}

function paragraphs(lines: Line[], page: number, bodySize: number): Placed[] {
  const out: Placed[] = [];
  const pitch = median(lines.slice(1).map((l, i) => l.y1 - lines[i]!.y1).filter((d) => d > 0));
  lines.forEach((line, i) => {
    const text = line.segments.map((s) => s.text).join('  ');
    const kind = isHeading(line, text, bodySize) ? 'heading' : 'text';
    const last = out.at(-1);
    const gap = i > 0 ? line.y1 - lines[i - 1]!.y1 : Infinity;
    const near = gap <= 1.35 * Math.max(Math.min(pitch, 2 * line.size), 1.1 * line.size);
    if (last && last.kind !== 'table' && last.kind === kind && near) {
      last.text = kind === 'text' && LIST_ITEM.test(text) ? `${last.text}\n${text}` : joinLines(last.text, text);
    } else out.push({ kind, page, text, y: line.y0 });
  });
  return out;
}

function isHeading(line: Line, text: string, bodySize: number) {
  if (text.length > 120 || !/\p{L}{2}/u.test(text)) return false;
  return line.size > 1.15 * bodySize || (line.bold && text.length < 90 && !/[.;,]$/.test(text));
}
