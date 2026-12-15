import mammoth from 'mammoth';
import { NodeType, parse, type HTMLElement, type Node } from 'node-html-parser';
import { UserError } from '../lib/errors.js';
import type { Block, ParsedFile } from './types.js';

/** Word files have no fixed pages, so citations point to the section heading instead. */
export async function parseDocx(data: Buffer): Promise<ParsedFile> {
  const html = await mammoth
    .convertToHtml({ buffer: data }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) })
    .then((r) => r.value)
    .catch(() => {
      throw new UserError(422, 'This Word file is damaged and could not be opened.');
    });
  const blocks: Block[] = [];
  const visit = (node: Node) => {
    if (node.nodeType !== NodeType.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName?.toLowerCase() ?? '';
    if (tag === 'table') return void blocks.push(...readTable(el));
    if (tag === 'ul' || tag === 'ol') return void addText(blocks, listText(el));
    const text = cleanText(el);
    if (/^h[1-6]$/.test(tag)) {
      if (text) blocks.push({ kind: 'heading', page: null, text });
    } else if (tag === 'p') {
      const bold = el.childNodes.length === 1 && (el.firstChild as HTMLElement)?.tagName === 'STRONG';
      if (bold && text.length < 90) blocks.push({ kind: 'heading', page: null, text });
      else addText(blocks, text);
    } else el.childNodes.forEach(visit);
  };
  parse(html).childNodes.forEach(visit);
  return { blocks, pageCount: null, warnings: [] };
}

const cleanText = (el: HTMLElement) => el.textContent.replace(/\s+/g, ' ').trim();

function addText(blocks: Block[], text: string) {
  if (text) blocks.push({ kind: 'text', page: null, text });
}

function listText(list: HTMLElement): string {
  return list.childNodes
    .filter((n): n is HTMLElement => n.nodeType === NodeType.ELEMENT_NODE)
    .map((li, i) => `${list.tagName === 'OL' ? `${i + 1}.` : '•'} ${cleanText(li)}`)
    .join('\n');
}

function readTable(table: HTMLElement): Block[] {
  const rows: string[][] = [];
  const spans: { col: number; rowsLeft: number; text: string }[] = [];
  const trs = table.querySelectorAll('tr').filter((tr) => tr.closest('table') === table);
  for (const tr of trs) {
    const row: string[] = [];
    const fillSpans = () => {
      for (let s = spans.find((x) => x.col === row.length && x.rowsLeft > 0); s; ) {
        row.push(s.text);
        s.rowsLeft--;
        s = spans.find((x) => x.col === row.length && x.rowsLeft > 0);
      }
    };
    for (const cell of tr.childNodes as HTMLElement[]) {
      if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue;
      fillSpans();
      const text = cleanText(cell);
      const rowsLeft = Number(cell.getAttribute('rowspan') ?? 1) - 1;
      const width = Number(cell.getAttribute('colspan') ?? 1);
      for (let c = 0; c < width; c++) {
        if (rowsLeft > 0) spans.push({ col: row.length, rowsLeft, text });
        row.push(c === 0 || rows.length === 0 ? text : '');
      }
    }
    fillSpans();
    if (row.some(Boolean)) rows.push(row);
  }
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (!width) return [];
  // A one-column "table" is a text box.
  if (width === 1) return rows.map((r) => ({ kind: 'text', page: null, text: r[0]! }));
  return [{ kind: 'table', page: null, rows: rows.map((r) => [...r, ...Array(width - r.length).fill('')]) }];
}
