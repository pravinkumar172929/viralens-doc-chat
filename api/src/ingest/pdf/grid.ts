import { groupIntoLines, wordsToText, type PageGeometry, type Rule, type Word } from './geometry.js';

export interface PlacedTable {
  y: number;
  rows: string[][];
}

const TOLERANCE = 4;

/** Finds tables drawn with borders. Returns them with the words that are not part of any. */
export function ruledTables(page: PageGeometry): { tables: PlacedTable[]; rest: Word[] } {
  let rest = page.words;
  const tables: PlacedTable[] = [];
  for (const { ys, xs, horizontal, vertical } of findGrids(page)) {
    const inside = new Set(
      rest.filter((w) => {
        const [cx, cy] = [(w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2];
        return cx > xs[0]! && cx < xs.at(-1)! && cy > ys[0]! && cy < ys.at(-1)!;
      }),
    );
    const rows = readGrid([...inside], xs, ys, horizontal, vertical);
    if (!rows) continue;
    tables.push({ y: ys[0]!, rows });
    rest = rest.filter((w) => !inside.has(w));
  }
  return { tables, rest };
}

/** Groups lines that touch each other. Each group with enough rows and columns is a candidate. */
function findGrids({ horizontal, vertical }: PageGeometry) {
  const count = horizontal.length + vertical.length;
  const parent = Array.from({ length: count }, (_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const within = (v: number, r: Rule) => v >= r.from - TOLERANCE && v <= r.to + TOLERANCE;
  horizontal.forEach((h, i) =>
    vertical.forEach((v, j) => {
      if (within(v.at, h) && within(h.at, v)) parent[root(i)] = root(horizontal.length + j);
    }),
  );
  const groups = new Map<number, { horizontal: Rule[]; vertical: Rule[] }>();
  for (let i = 0; i < count; i++) {
    const key = root(i);
    if (!groups.has(key)) groups.set(key, { horizontal: [], vertical: [] });
    if (i < horizontal.length) groups.get(key)!.horizontal.push(horizontal[i]!);
    else groups.get(key)!.vertical.push(vertical[i - horizontal.length]!);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, ys: positions(g.horizontal), xs: positions(g.vertical) }))
    .filter((g) => g.xs.length >= 3 && g.ys.length >= 2)
    .sort((a, b) => a.ys[0]! - b.ys[0]!);
}

function positions(rules: Rule[]) {
  const out: number[] = [];
  for (const at of rules.map((r) => r.at).sort((a, b) => a - b)) {
    if (!out.length || at - out.at(-1)! > TOLERANCE) out.push(at);
  }
  return out;
}

function readGrid(words: Word[], xs: number[], ys: number[], horizontal: Rule[], vertical: Rule[]) {
  const [nRows, nCols] = [ys.length - 1, xs.length - 1];
  const covers = (rules: Rule[], at: number, from: number, to: number) =>
    rules.some((r) => Math.abs(r.at - at) <= TOLERANCE && r.from <= from + TOLERANCE && r.to >= to - TOLERANCE);

  // Two neighbouring squares with no line between them are one merged cell.
  const owner = Array.from({ length: nRows * nCols }, (_, i) => i);
  const root = (i: number): number => (owner[i] === i ? i : (owner[i] = root(owner[i]!)));
  const merge = (a: number, b: number) => {
    owner[Math.max(root(a), root(b))] = Math.min(root(a), root(b));
  };
  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const i = r * nCols + c;
      if (c + 1 < nCols && !covers(vertical, xs[c + 1]!, ys[r]!, ys[r + 1]!)) merge(i, i + 1);
      if (r + 1 < nRows && !covers(horizontal, ys[r + 1]!, xs[c]!, xs[c + 1]!)) merge(i, i + nCols);
    }
  }

  const contents = new Map<number, Word[]>();
  for (const word of words.flatMap((w) => splitAtColumns(w, xs, vertical))) {
    const c = xs.findLastIndex((x) => x <= (word.x0 + word.x1) / 2);
    const r = ys.findLastIndex((y) => y <= (word.y0 + word.y1) / 2);
    if (c < 0 || c >= nCols || r < 0 || r >= nRows) continue;
    const cell = root(r * nCols + c);
    contents.set(cell, [...(contents.get(cell) ?? []), word]);
  }
  const text = new Map([...contents].map(([cell, ws]) => [cell, wordsToText(ws)]));
  const label = (cell: number) => {
    const value = text.get(cell) ?? '';
    return value.length < 60 && /\p{L}/u.test(value) ? value : '';
  };

  const lengths = [...text.values()].map((t) => t.length).filter(Boolean);
  const longest = Math.max(0, ...lengths);
  const total = lengths.reduce((a, b) => a + b, 0);
  // Page frames and boxed layouts also look like grids. A table has several cells, none of which
  // holds nearly everything.
  if (lengths.length < 3 || (longest > 400 && longest > 0.6 * total)) return null;

  const rows = Array.from({ length: nRows }, (_, r) => {
    const cells = Array.from({ length: nCols }, (_, c) => root(r * nCols + c));
    const split = splitStackedRows(cells.map((cell) => contents.get(cell) ?? []));
    if (split) return split;
    const spansRow = new Set(cells).size === 1;
    const row = cells.map((cell, c) => {
      // A label merged down several rows applies to all of them, so repeat it: each row must make
      // sense alone. Across columns, repeat only in headers ("2024" above Q1 and Q2).
      if (c === cell % nCols) return text.get(cell) ?? '';
      const inHeader = Math.floor(cell / nCols) <= 2;
      return inHeader && !spansRow ? label(cell) : '';
    });
    return [row];
  })
    .flat()
    .filter((row) => row.some(Boolean));
  return withoutEmptyColumns(rows);
}

/**
 * Some tables rule off groups of rows, not single rows, so one box holds several stacked values.
 * If most columns hold the same number of lines at the same heights, those lines are the real rows.
 */
function splitStackedRows(cells: Word[][]): string[][] | null {
  const stacks = cells.map(groupIntoLines);
  const filled = stacks.filter((s) => s.length);
  const depth = Math.max(0, ...filled.map((s) => s.length));
  if (depth < 2 || filled.length < 3) return null;
  const guide = filled.find((s) => s.length === depth)!;
  const size = guide[0]![0]!.size;
  const aligned = filled.filter(
    (s) => s.length === depth && s.every((line, i) => Math.abs(line[0]!.y1 - guide[i]![0]!.y1) < 0.5 * size),
  );
  const numeric = aligned.filter((s) => s.every((line) => /^[^\p{L}]*\d[^\p{L}]*$/u.test(wordsToText(line))));
  if (aligned.length < 0.6 * filled.length || numeric.length < 2) return null;
  return guide.map((line) =>
    stacks.map((s) => wordsToText(s.find((l) => Math.abs(l[0]!.y1 - line[0]!.y1) < 0.5 * size) ?? [])),
  );
}

function withoutEmptyColumns(rows: string[][]) {
  const used = rows[0]!.map((_, c) => rows.some((row) => row[c]));
  return rows.map((row) => row.filter((_, c) => used[c]));
}

/** pdf.js can return two narrow cells as one run of text. Cut it where a column line crosses it. */
function splitAtColumns(word: Word, xs: number[], vertical: Rule[]): Word[] {
  const cy = (word.y0 + word.y1) / 2;
  const cut = xs.find(
    (x) =>
      x > word.x0 + 0.5 * word.size &&
      x < word.x1 - 0.5 * word.size &&
      vertical.some((v) => Math.abs(v.at - x) <= TOLERANCE && v.from <= cy && v.to >= cy),
  );
  if (cut === undefined) return [word];
  // Letter positions inside a run are unknown, so cut at the space nearest the estimated spot.
  const guess = ((cut - word.x0) / (word.x1 - word.x0)) * word.text.length;
  let best = -1;
  for (let i = word.text.indexOf(' '); i !== -1; i = word.text.indexOf(' ', i + 1)) {
    if (best === -1 || Math.abs(i - guess) < Math.abs(best - guess)) best = i;
  }
  if (best <= 0 || best >= word.text.length - 1) return [word];
  const left = { ...word, text: word.text.slice(0, best), x1: cut - 0.5 };
  const right = { ...word, text: word.text.slice(best + 1), x0: cut + 0.5 };
  return [left, ...splitAtColumns(right, xs, vertical)];
}
