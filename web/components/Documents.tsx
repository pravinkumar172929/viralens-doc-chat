'use client';

import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { api, ApiError, messageOf, type DocumentInfo } from '@/lib/api';
import { Dialog } from './Dialog';

const ACCEPT = '.pdf,.docx,.txt,.md';

interface Question {
  file: File;
  existing: { id: string; name: string };
  answer: (choice: 'replace' | 'separate' | 'cancel') => void;
}

interface Props {
  documents: DocumentInfo[];
  selected: Set<string>;
  onSelect: Dispatch<SetStateAction<Set<string>>>;
  onChanged: (removedId?: string) => Promise<void>;
}

export function Documents({ documents, selected, onSelect, onChanged }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const versionOf = useRef<string>(undefined);
  const [uploading, setUploading] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);
  const [question, setQuestion] = useState<Question>();
  const [deleting, setDeleting] = useState<DocumentInfo>();
  const [dragging, setDragging] = useState(false);

  function choose(documentId?: string) {
    versionOf.current = documentId;
    if (!picker.current) return;
    picker.current.multiple = !documentId;
    picker.current.value = '';
    picker.current.click();
  }

  const send = (file: File, fields: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    form.append('file', file);
    return api('POST', '/documents', form);
  };

  async function upload(files: File[], replaces?: string) {
    setProblems([]);
    for (const file of files) {
      setUploading(file.name);
      try {
        await send(file, replaces ? { replaces } : {}).catch(async (err) => {
          if (!(err instanceof ApiError) || err.details.code !== 'possible_new_version') throw err;
          const existing = { id: err.details.documentId!, name: err.details.documentName! };
          const choice = await new Promise<'replace' | 'separate' | 'cancel'>((answer) => setQuestion({ file, existing, answer }));
          setQuestion(undefined);
          if (choice !== 'cancel') await send(file, choice === 'replace' ? { replaces: existing.id } : { separate: 'true' });
        });
      } catch (err) {
        setProblems((p) => [...p, `${file.name}: ${messageOf(err)}`]);
      }
      await onChanged();
    }
    setUploading(undefined);
  }

  const act = async (path: string, removedId?: string) => {
    await api('POST', path).catch((err) => setProblems([messageOf(err)]));
    await onChanged(removedId);
  };

  const toggle = (id: string) =>
    onSelect((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <section
      className={`mt-6 rounded-md ${dragging ? 'outline-2 outline-offset-4 outline-action' : ''}`}
      onDragOver={(e) => (e.preventDefault(), setDragging(true))}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void upload([...e.dataTransfer.files]);
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="font-bold">Documents</h2>
        <button className="btn btn-main" onClick={() => choose()} disabled={!!uploading}>
          Upload
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        aria-label="Upload documents"
        onChange={(e) => void upload([...(e.target.files ?? [])], versionOf.current)}
      />

      {uploading && <p className="mt-3 truncate text-sm text-soft">Uploading {uploading}</p>}
      {problems.map((p) => (
        <p key={p} role="alert" className="mt-3 rounded-md bg-alert-soft px-3 py-2 text-sm break-words text-alert">
          {p}
        </p>
      ))}
      {!documents.length && !uploading && (
        <p className="mt-3 text-soft">Drop PDF, Word, text or Markdown files here. Up to 30 MB each.</p>
      )}

      <ul className="mt-3 space-y-2">
        {documents.map((doc) => (
          <li key={doc.id} className="rounded-md bg-sheet px-3 py-2.5">
            <div className="flex items-start gap-2.5">
              <input
                id={`doc-${doc.id}`}
                type="checkbox"
                checked={selected.has(doc.id)}
                onChange={() => toggle(doc.id)}
                className="mt-1 size-4 shrink-0 accent-action"
                aria-label={`Search only ${doc.name}`}
              />
              <div className="min-w-0 flex-1">
                <label htmlFor={`doc-${doc.id}`} className="block leading-snug font-semibold [overflow-wrap:anywhere]">
                  {doc.name}
                </label>
                <Status doc={doc} />
                <div className="mt-1 flex flex-wrap gap-x-4 text-sm">
                  <button className="text-soft hover:text-action hover:underline" onClick={() => choose(doc.id)} disabled={!!uploading}>
                    New version
                  </button>
                  <button className="text-soft hover:text-alert hover:underline" onClick={() => setDeleting(doc)}>
                    Delete
                  </button>
                </div>
              </div>
            </div>

            {doc.status === 'failed' && doc.hasPrevious && (
              <Notice>
                This document is not searched until this is settled.
                <button className="link block" onClick={() => act(`/documents/${doc.id}/restore-previous`)}>
                  Go back to the previous version
                </button>
              </Notice>
            )}
            {doc.similarId && (
              <Notice>
                This looks like another version of {doc.similarName}. Both are searched, so answers may mix them.
                <span className="mt-1 flex flex-wrap gap-x-4">
                  <button className="link" onClick={() => act(`/documents/${doc.id}/merge`, doc.similarId!)}>
                    Replace the older one
                  </button>
                  <button className="link" onClick={() => act(`/documents/${doc.id}/keep-separate`)}>
                    Keep both
                  </button>
                </span>
              </Notice>
            )}
            {doc.warnings.map((w) => (
              <Notice key={w.type}>
                {w.type === 'unreadable_pages'
                  ? `${pages(w.pages)} look scanned and could not be read. Answers will not include them.`
                  : `${w.pages.length ? `${pages(w.pages)} in this file` : 'This file'} may contain text written to influence AI tools. It may be invisible on the page. Check the sources before relying on it.`}
              </Notice>
            ))}
          </li>
        ))}
      </ul>

      {question && (
        <Dialog title={`Is this a new version of ${question.existing.name}?`} onClose={() => question.answer('cancel')}>
          <p className="mt-2 break-words">
            If you replace it, the old file is deleted and answers only use {question.file.name}. If they are different documents, keep both.
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button className="btn btn-plain" onClick={() => question.answer('cancel')}>
              Cancel
            </button>
            <button className="btn btn-plain" onClick={() => question.answer('separate')}>
              Keep both
            </button>
            <button className="btn btn-main" onClick={() => question.answer('replace')}>
              Replace old version
            </button>
          </div>
        </Dialog>
      )}

      {deleting && (
        <Dialog title={`Delete ${deleting.name}?`} onClose={() => setDeleting(undefined)}>
          <p className="mt-2">The file, its text and every answer that quotes it are permanently removed. This cannot be undone.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn btn-plain" onClick={() => setDeleting(undefined)}>
              Cancel
            </button>
            <button
              className="btn btn-danger"
              onClick={async () => {
                const { id } = deleting;
                setDeleting(undefined);
                await api('DELETE', `/documents/${id}`).catch((err) => setProblems([messageOf(err)]));
                await onChanged(id);
              }}
            >
              Delete document
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function Status({ doc }: { doc: DocumentInfo }) {
  if (doc.status === 'processing') {
    return (
      <div className="mt-1.5" role="status">
        <p className="text-sm text-soft">Reading {doc.versionNo > 1 ? 'new version' : 'file'}</p>
        <div className="working-bar mt-1" />
      </div>
    );
  }
  if (doc.status === 'failed') return <p className="text-sm text-alert">{doc.error}</p>;
  const size = doc.pageCount ? `${doc.pageCount} ${doc.pageCount === 1 ? 'page' : 'pages'}` : 'Ready';
  return (
    <p className="text-sm text-soft">
      {size}
      {doc.versionNo > 1 && `, version ${doc.versionNo}`}
    </p>
  );
}

const Notice = ({ children }: { children: React.ReactNode }) => (
  <div className="mt-2 border-l-2 border-alert pl-2.5 text-sm">{children}</div>
);

/** [1,2,3,7] becomes "Pages 1–3, 7". */
function pages(list: number[]) {
  const ranges: [number, number][] = [];
  for (const n of list) {
    const last = ranges.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else ranges.push([n, n]);
  }
  const shown = ranges.slice(0, 6).map(([a, b]) => (a === b ? a : `${a}–${b}`));
  return `${list.length === 1 ? 'Page' : 'Pages'} ${shown.join(', ')}${ranges.length > 6 ? ' and others' : ''}`;
}
