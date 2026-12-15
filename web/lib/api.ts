export interface DocumentInfo {
  id: string;
  name: string;
  versionId: string;
  versionNo: number;
  status: 'processing' | 'ready' | 'failed';
  error: string | null;
  mime: string;
  pageCount: number | null;
  warnings: { type: 'unreadable_pages' | 'instructions'; pages: number[] }[];
  hasPrevious: boolean;
  similarId: string | null;
  similarName: string | null;
}

export interface Source {
  chunkId: string;
  versionId: string;
  document: string;
  versionNo: number;
  heading: string;
  page: number | null;
  quote: string;
}

export interface Answer {
  status: 'answered' | 'partial' | 'not_found' | 'no_documents';
  claims: { text: string; sources: number[] }[];
  sources: Source[];
  removed: number;
  searched: number;
  skipped: string[];
  sampled?: { used: number; total: number };
}

export type Message =
  | { id: string; role: 'user'; text: string }
  | ({ id: string; role: 'assistant'; outdated: string[] } & (Answer | { status: 'removed' }));

export interface Chat {
  id: string;
  title: string;
}

export interface Passage {
  kind: 'text' | 'table';
  heading: string;
  context: string;
  content: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details: { code?: string; documentId?: string; documentName?: string },
  ) {
    super(message);
  }
}

export async function api<T = void>(method: string, path: string, body?: object | FormData): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method,
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: isForm ? body : body && JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0, 'The server could not be reached. Check your connection and try again.', {});
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : undefined;
  if (!res.ok) {
    throw new ApiError(res.status, data?.error ?? 'The server did not respond. Try again in a moment.', data ?? {});
  }
  return data as T;
}

export const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.');
