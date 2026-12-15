import { createHash } from 'node:crypto';

/**
 * MinHash: a short fingerprint of a text. The share of equal positions in two fingerprints estimates
 * how much wording the texts have in common. Used to notice a newer copy saved under another name.
 */
const SIZE = 128;

export function sketch(text: string): number[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const smallest = new Array<number>(SIZE).fill(0xffffffff);
  for (let i = 0; i + 4 <= words.length; i++) {
    const digest = createHash('md5').update(words.slice(i, i + 4).join(' ')).digest();
    const [a, b] = [digest.readUInt32LE(0), digest.readUInt32LE(4) | 1];
    for (let k = 0; k < SIZE; k++) {
      const h = (a + Math.imul(k, b)) >>> 0;
      if (h < smallest[k]!) smallest[k] = h;
    }
  }
  return smallest.map((h) => h | 0); // signed, to fit a Postgres int
}

export const similarity = (a: number[], b: number[]) => a.filter((v, i) => v === b[i]).length / SIZE;

/** "Travel Policy v2 (final) 2026-03.pdf" and "travel_policy.pdf" both become "travel policy". */
export function baseName(filename: string) {
  return filename
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,5}$/, '')
    .replace(/[_\-.()[\]]+/g, ' ')
    .replace(/\b(v|ver|version|rev|revision)\s?\d+(\s\d+)?\b|\b(final|draft|copy|new|updated|latest|signed|amended)\b|\b(19|20)\d{2}\b|\b\d{1,2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
