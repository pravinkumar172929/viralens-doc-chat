import type { Block, ParsedFile } from './types.js';

/** Plain text and Markdown. */
export function parseText(data: Buffer): ParsedFile {
  const blocks: Block[] = [];
  const text = data.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  for (const part of text.split(/\n\s*\n/)) {
    let plain: string[] = [];
    let table: string[][] = [];
    const flush = () => {
      const joined = plain.join('\n').trim();
      if (joined) blocks.push({ kind: 'text', page: null, text: joined });
      const width = Math.max(0, ...table.map((r) => r.length));
      if (table.length) {
        const rows = table.map((r) => [...r, ...Array<string>(width - r.length).fill('')]);
        blocks.push({ kind: 'table', page: null, rows });
      }
      plain = [];
      table = [];
    };
    for (const line of part.split('\n')) {
      const heading = /^#{1,6}\s+(.+?)#*\s*$/.exec(line);
      if (heading) {
        flush();
        blocks.push({ kind: 'heading', page: null, text: heading[1]!.trim() });
      } else if (/^\s*\|.*\|\s*$/.test(line)) {
        if (plain.length) flush();
        if (!/^[\s|:-]+$/.test(line)) table.push(line.trim().slice(1, -1).split('|').map((c) => c.trim()));
      } else {
        if (table.length) flush();
        plain.push(line.trimEnd());
      }
    }
    flush();
  }
  return { blocks, pageCount: null, warnings: [] };
}
