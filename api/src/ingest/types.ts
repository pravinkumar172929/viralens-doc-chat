/** What every parser produces, whatever the file type. `page` is null when the format has no pages. */
export type Block =
  | { kind: 'heading' | 'text'; page: number | null; text: string }
  | { kind: 'table'; page: number | null; rows: string[][] };

export interface Warning {
  type: 'unreadable_pages' | 'instructions';
  pages: number[];
}

export interface ParsedFile {
  blocks: Block[];
  pageCount: number | null;
  warnings: Warning[];
}
