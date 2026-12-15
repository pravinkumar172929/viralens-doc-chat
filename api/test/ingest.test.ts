import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { chunkBlocks, readTable, splitText } from '../src/ingest/chunk.js';
import { detectType } from '../src/ingest/parse.js';
import { parseInSandbox } from '../src/ingest/sandbox.js';

const read = async (name: string) => {
  const data = await readFile(new URL(`../../samples/${name}`, import.meta.url));
  const parsed = await parseInSandbox(data, detectType(data, name));
  return { ...parsed, chunks: chunkBlocks(parsed.blocks) };
};

describe('PDF tables', () => {
  test('each row carries its column names, including cells that wrap', async () => {
    const { chunks } = await read('Cloud Storage Agreement.pdf');
    const table = chunks.find((c) => c.kind === 'table')!;
    expect(table.context).toContain('Table 1. Fees and service levels by plan');
    expect(table.content).toContain(
      'Plan: Enterprise | Monthly fee: $8,750 | Included storage: 50 TB | Uptime commitment: 99.95% | ' +
        'Support response: Within 30 minutes, by phone, at any time including public holidays',
    );
  });

  test('a table that runs over several pages keeps its column names and exact page numbers', async () => {
    const { chunks, pageCount } = await read('Operations Report Q3 2026.pdf');
    const last = chunks.find((c) => c.content.includes('HL-1120'))!;
    expect(last.content).toContain(
      'Route code: HL-1120 | Origin: Bilbao | Destination: Cork | Shipments: 3,401 | On time: 87.4% | Cost per unit: $4.39',
    );
    expect(last.pages).toEqual([{ offset: 0, page: pageCount }]);
    const rows = chunks.flatMap((c) => c.content.match(/Route code: HL-\d+/g) ?? []);
    expect(new Set(rows).size).toBe(120); // nothing lost at page breaks
    expect(rows).toHaveLength(120); // nothing duplicated
  });

  test('a borderless table with grouped headers does not mix up revenue and cost', async () => {
    const { chunks } = await read('Operations Report Q3 2026.pdf');
    const south = chunks.flatMap((c) => c.content.split('\n')).find((l) => l.startsWith('Region: South'));
    expect(south).toBe(
      'Region: South | Revenue / Q2 2026: 2,980 | Revenue / Q3 2026: 2,410 | ' +
        'Operating cost / Q2 2026: 2,115 | Operating cost / Q3 2026: 2,260',
    );
  });

  test('a field/value table is not given a false header', () => {
    expect(readTable([['Customer', 'Harbor'], ['Term', '24 months'], ['Fee', '$10']], '').labels).toBeNull();
  });

  test('columns with the same name stay distinguishable', () => {
    const { labels } = readTable([['Item', 'Price', 'Price'], ['A', '1', '2'], ['B', '3', '4']], '');
    expect(labels).toEqual(['Item', 'Price [column 2]', 'Price [column 3]']);
  });
});

test('Word files: headings, lists and tables', async () => {
  const { chunks } = await read('Travel and Expense Policy.docx');
  const all = chunks.map((c) => c.content).join('\n');
  expect(all).toContain('Destination: Asia Pacific | Hotel per night: $240 | Meals per day: $70');
  expect(all).toContain('• Alcohol is not covered.');
  expect(chunks.at(-1)!.heading).toBe('Claims');
});

test('text aimed at an AI is reported, even when it is invisible on the page', async () => {
  const { warnings } = await read('Brightline Supplier Proposal.pdf');
  expect(warnings).toEqual([{ type: 'instructions', pages: [1] }]);
  expect((await read('Cloud Storage Agreement.pdf')).warnings).toEqual([]);
});

test('files are judged by content, not by name', async () => {
  expect(() => detectType(Buffer.from('MZ\0\0'), 'invoice.txt')).toThrow(/not supported/);
  expect(() => detectType(Buffer.from('<html>'), 'page.html')).toThrow(/not supported/);
  await expect(parseInSandbox(Buffer.from('%PDF-1.7 garbage'), 'application/pdf')).rejects.toThrow(/damaged/);
});

test('long text is split without losing anything', () => {
  const text = Array.from({ length: 200 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
  const pieces = splitText(text);
  expect(pieces.every((p) => p.length <= 1500)).toBe(true);
  expect(pieces.join(' ')).toBe(text);
});
