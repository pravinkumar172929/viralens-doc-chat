import { createRequire } from 'node:module';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { UserError } from '../../lib/errors.js';
import type { Block, ParsedFile } from '../types.js';
import { extractPage } from './extract.js';
import { readFlow } from './flow.js';
import { median, wordsToText, type PageGeometry, type Word } from './geometry.js';
import { ruledTables } from './grid.js';

const pdfjsDir = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

export async function parsePdf(data: Uint8Array, maxPages: number): Promise<ParsedFile> {
  const task = getDocument({
    data,
    verbosity: 0,
    standardFontDataUrl: `${pdfjsDir}/standard_fonts/`,
    cMapUrl: `${pdfjsDir}/cmaps/`,
    wasmUrl: `${pdfjsDir}/wasm/`,
  });
  const pdf = await task.promise.catch((err: Error) => {
    if (err.name === 'PasswordException') {
      throw new UserError(422, 'This PDF is password-protected. Remove the password and upload it again.');
    }
    throw new UserError(422, 'This PDF is damaged and could not be opened.');
  });
  const pageCount = pdf.numPages;
  if (pageCount > maxPages) throw new UserError(422, `This PDF has ${pageCount} pages. The limit is ${maxPages}.`);

  const pages: PageGeometry[] = [];
  for (let n = 1; n <= pageCount; n++) {
    const page = await pdf.getPage(n);
    pages.push(await extractPage(page));
    page.cleanup();
  }
  await task.destroy();

  removeRunningLines(pages);
  const bodySize = typicalSize(pages);
  const blocks: Block[] = [];
  const unreadable: number[] = [];
  pages.forEach((page, i) => {
    const letters = page.words.reduce((n, w) => n + (w.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0);
    if (letters < 50 && page.hasImage) unreadable.push(i + 1); // a scan: there is a picture but no text
    const { tables, rest } = ruledTables(page);
    const placed = [
      ...tables.map((t) => ({ kind: 'table' as const, page: i + 1, ...t })),
      ...readFlow(rest, page.horizontal, i + 1, bodySize),
    ].sort((a, b) => a.y - b.y);
    for (const { y: _y, ...block } of placed) blocks.push(block);
  });

  return {
    blocks,
    pageCount,
    warnings: unreadable.length ? [{ type: 'unreadable_pages', pages: unreadable }] : [],
  };
}

/** Text size used by most characters in the file; anything clearly larger is a heading. */
function typicalSize(pages: PageGeometry[]) {
  const sizes: number[] = [];
  for (const page of pages) {
    for (const w of page.words) for (let i = 0; i < w.text.length; i += 10) sizes.push(Math.round(w.size * 2) / 2);
  }
  return median(sizes) || 10;
}

/** Removes headers and footers that repeat on most pages ("Confidential", "Page 3 of 90"). */
function removeRunningLines(pages: PageGeometry[]) {
  if (pages.length < 4) return;
  const seen = new Map<string, number>();
  const candidates = pages.map((page) => {
    const margin = 0.08 * page.height;
    const groups = new Map<number, Word[]>();
    for (const w of page.words) {
      if (w.y1 > margin && w.y0 < page.height - margin) continue;
      const row = Math.round(w.y1 / 3);
      groups.set(row, [...(groups.get(row) ?? []), w]);
    }
    return [...groups].map(([row, words]) => {
      const key = `${row}|${wordsToText(words).replace(/\d+/g, '#')}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
      return { key, words };
    });
  });
  pages.forEach((page, i) => {
    const repeated = candidates[i]!.filter((c) => seen.get(c.key)! > pages.length / 2);
    const drop = new Set(repeated.flatMap((c) => c.words));
    page.words = page.words.filter((w) => !drop.has(w));
  });
}
