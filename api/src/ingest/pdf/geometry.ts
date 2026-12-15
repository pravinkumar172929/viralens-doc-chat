/** Page geometry in display space: origin top-left, y grows downwards, units are points. */

export interface Word {
  text: string;
  x0: number;
  x1: number;
  y0: number; // top
  y1: number; // baseline
  size: number;
  bold: boolean;
}

/** A ruled line. For horizontal lines `at` is y and from/to are x; for vertical ones the reverse. */
export interface Rule {
  at: number;
  from: number;
  to: number;
}

export interface PageGeometry {
  width: number;
  height: number;
  words: Word[];
  horizontal: Rule[];
  vertical: Rule[];
  hasImage: boolean;
}

export const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};

/** Merges rules that are drawn in pieces or drawn twice (two neighbouring cells each draw a border). */
export function joinRules(rules: Rule[], snap = 3): Rule[] {
  const groups: Rule[][] = [];
  for (const rule of [...rules].sort((a, b) => a.at - b.at)) {
    const group = groups.at(-1);
    if (group && rule.at - group[0]!.at <= snap) group.push(rule);
    else groups.push([rule]);
  }
  return groups.flatMap((group) => {
    const at = group.reduce((sum, r) => sum + r.at, 0) / group.length;
    const joined: Rule[] = [];
    for (const rule of group.sort((a, b) => a.from - b.from)) {
      const last = joined.at(-1);
      if (last && rule.from - last.to <= snap) last.to = Math.max(last.to, rule.to);
      else joined.push({ at, from: rule.from, to: rule.to });
    }
    return joined;
  });
}

export function groupIntoLines(words: Word[]): Word[][] {
  const lines: Word[][] = [];
  for (const word of [...words].sort((a, b) => a.y1 - b.y1)) {
    const line = lines.at(-1);
    // Compare with the line's largest word, so superscripts stay on their line.
    const anchor = line?.reduce((a, b) => (b.size > a.size ? b : a));
    if (anchor && word.y1 - anchor.y1 < 0.45 * Math.max(anchor.size, word.size)) line!.push(word);
    else lines.push([word]);
  }
  return lines.map((line) => line.sort((a, b) => a.x0 - b.x0));
}

export function joinWords(line: Word[]): string {
  let out = '';
  let previous: Word | undefined;
  for (const word of line) {
    if (previous && word.x0 - previous.x1 > 0.12 * word.size) out += ' ';
    out += word.text;
    previous = word;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function joinLines(text: string, next: string) {
  if (!text) return next;
  // "infor-" + "mation" -> "information"
  if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(next)) return text.slice(0, -1) + next;
  return `${text} ${next}`;
}

/** Joins words on one or more lines into running text. */
export const wordsToText = (words: Word[]) =>
  groupIntoLines(words).map(joinWords).reduce(joinLines, '').trim();
