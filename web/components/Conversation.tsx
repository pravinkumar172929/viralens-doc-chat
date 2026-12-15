'use client';

import { useEffect, useRef, useState } from 'react';
import type { DocumentInfo, Message, Source } from '@/lib/api';
import { AnswerView } from './AnswerView';

interface Props {
  documents: DocumentInfo[];
  messages: Message[];
  selectedCount: number;
  onClearSelection: () => void;
  pending?: string;
  error: string;
  activeSource?: Source;
  onSource: (source: Source) => void;
  onAsk: (question: string, onlyDocument?: string) => Promise<boolean>;
  onMenu: () => void;
}

export function Conversation(props: Props) {
  const { documents, messages, selectedCount, pending, error, onAsk } = props;
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const ready = documents.filter((d) => d.status === 'ready');

  useEffect(() => {
    // Braces matter: newer browsers return a promise here, and React would call it as a cleanup.
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, pending]);

  async function submit() {
    const question = draft.trim();
    if (!question || pending) return;
    setDraft('');
    if (!(await onAsk(question))) setDraft(question);
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-sheet lg:my-3 lg:mr-3 lg:rounded-lg">
      <div className="px-4 pt-3 lg:hidden">
        <button className="btn btn-plain" onClick={props.onMenu}>
          Documents and chats
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 sm:px-8">
        <div className="mx-auto max-w-2xl py-8">
          {!messages.length && !pending && <Start documents={documents} ready={ready} onAsk={onAsk} />}
          {messages.map((m) =>
            m.role === 'user' ? (
              <h2 key={m.id} className="mt-10 text-xl leading-snug font-bold [overflow-wrap:anywhere] whitespace-pre-wrap first:mt-0">
                {m.text}
              </h2>
            ) : (
              <AnswerView key={m.id} message={m} active={props.activeSource} onSource={props.onSource} />
            ),
          )}
          {pending && (
            <div role="status">
              <h2 className="mt-10 text-xl leading-snug font-bold [overflow-wrap:anywhere] first:mt-0">{pending}</h2>
              <p className="mt-3 text-soft">Finding the answer and checking it against your documents</p>
              <div className="working-bar mt-3 max-w-48" />
            </div>
          )}
          <div ref={end} />
        </div>
      </div>

      <form
        className="mx-auto w-full max-w-[46rem] px-4 pb-4 sm:px-8"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && (
          <p role="alert" className="mb-3 rounded-md bg-alert-soft px-3 py-2 text-alert">
            {error}
          </p>
        )}
        <div className="flex items-end gap-2 rounded-lg border border-line p-2 focus-within:border-action">
          <textarea
            aria-label="Your question"
            placeholder="Ask about your documents"
            rows={1}
            maxLength={2000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
            className="field-sizing-content max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 outline-none"
          />
          <button className="btn btn-main" disabled={!draft.trim() || !!pending}>
            Ask
          </button>
        </div>
        <p className="mt-2 text-sm text-soft">
          {selectedCount ? (
            <>
              Searching {selectedCount} selected {selectedCount === 1 ? 'document' : 'documents'}.{' '}
              <button type="button" className="link" onClick={props.onClearSelection}>
                Search all
              </button>
            </>
          ) : (
            searchNote(documents.length, ready.length)
          )}
        </p>
      </form>
    </main>
  );
}

function searchNote(total: number, ready: number) {
  if (!total) return 'Upload a document first.';
  if (!ready) return 'Your documents are not ready to search yet.';
  if (ready === 1) return 'Searching your 1 document.';
  return `Searching all ${ready} documents. Tick documents to search only those.`;
}

function Start({ documents, ready, onAsk }: { documents: DocumentInfo[]; ready: DocumentInfo[]; onAsk: Props['onAsk'] }) {
  if (!documents.length) {
    return (
      <>
        <h1 className="text-2xl font-bold">Upload a document to start</h1>
        <p className="mt-2 max-w-prose text-soft">
          Then ask about it in your own words. Every answer shows the exact lines it is based on. If your documents do not say, you are told so.
        </p>
      </>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-bold">What do you need to know?</h1>
      {ready.length > 0 && (
        <>
          <p className="mt-2 text-soft">Ask below, or see what is in a document first.</p>
          <ul className="mt-5 space-y-2">
            {ready.slice(0, 5).map((d) => (
              <li key={d.id}>
                <button className="link text-left [overflow-wrap:anywhere]" onClick={() => onAsk(`Summarise the document ${d.name}`, d.id)}>
                  Summarise {d.name}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
