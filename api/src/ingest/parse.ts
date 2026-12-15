import { UserError } from '../lib/errors.js';
import { parseDocx } from './docx.js';
import { addressesAi } from './instructions.js';
import { parsePdf } from './pdf/index.js';
import { parseText } from './text.js';
import type { Block, ParsedFile } from './types.js';

export const FILE_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
} as const;

/** Decides the type from the file's contents, because names and browser-sent types can be wrong. */
export function detectType(data: Buffer, filename: string): string {
  const ext = filename.toLowerCase().split('.').at(-1);
  if (data.subarray(0, 1024).includes('%PDF-')) return FILE_TYPES.pdf;
  if (data.subarray(0, 2).toString() === 'PK' && ext === 'docx') return FILE_TYPES.docx;
  if ((ext === 'txt' || ext === 'md') && !data.includes(0)) return FILE_TYPES[ext];
  throw new UserError(415, 'This file type is not supported. Upload a PDF, Word (.docx), .txt or .md file.');
}

export async function parseFile(data: Buffer, mime: string, maxPages: number): Promise<ParsedFile> {
  const parsed =
    mime === FILE_TYPES.pdf
      ? await parsePdf(new Uint8Array(data), maxPages)
      : mime === FILE_TYPES.docx
        ? await parseDocx(data)
        : parseText(data);
  if (!parsed.blocks.length) {
    throw new UserError(
      422,
      mime === FILE_TYPES.pdf
        ? 'No text found. This looks like a scanned PDF, which this version cannot read.'
        : 'This file has no text in it.',
    );
  }
  const suspicious = pagesWithInstructions(parsed.blocks);
  if (suspicious) parsed.warnings.push({ type: 'instructions', pages: suspicious });
  return parsed;
}

function pagesWithInstructions(blocks: Block[]): number[] | null {
  const hits = blocks.filter((b) => addressesAi(b.kind === 'table' ? b.rows.flat().join(' ') : b.text));
  return hits.length ? [...new Set(hits.flatMap((b) => (b.page === null ? [] : [b.page])))] : null;
}
