'use client';

import { useEffect, useRef, useState } from 'react';
import { api, ApiError, messageOf, type Passage, type Source } from '@/lib/api';

/** Shows the quoted words in their passage, and the original page beside them. */
export function Evidence({ source, onClose }: { source: Source; onClose: () => void }) {
  const [passage, setPassage] = useState<Passage>();
  const [error, setError] = useState('');
  const quote = useRef<HTMLElement>(null);
  const isPdf = source.page !== null;
  const file = `/api/documents/files/${source.versionId}`;

  useEffect(() => {
    api<Passage>('GET', `/documents/passages/${source.chunkId}`)
      .then(setPassage)
      .catch((err) =>
        setError(
          err instanceof ApiError && err.status === 404
            ? 'This version of the document has been replaced, so only the quote is kept.'
            : messageOf(err),
        ),
      );
  }, [source]);
  useEffect(() => {
    quote.current?.scrollIntoView({ block: 'center' });
  }, [passage]);

  const at = passage?.content.indexOf(source.quote) ?? -1;
  return (
    <aside
      aria-label="Source"
      className="fixed inset-0 z-30 flex flex-col bg-sheet lg:static lg:my-3 lg:mr-3 lg:w-[42%] lg:max-w-2xl lg:rounded-lg"
    >
      <header className="flex items-start justify-between gap-4 px-5 pt-5">
        <div className="min-w-0">
          <h2 className="font-bold [overflow-wrap:anywhere]">{source.document}</h2>
          <p className="text-sm text-soft">
            {source.page ? `Page ${source.page}` : source.heading}
            {source.versionNo > 1 && `, version ${source.versionNo}`}
          </p>
        </div>
        <button className="btn btn-plain" onClick={onClose}>
          Close
        </button>
      </header>

      <div
        tabIndex={0}
        aria-label="Quoted passage"
        className={`mt-4 overflow-y-auto px-5 pb-5 font-document text-[17px] leading-relaxed ${isPdf && passage ? 'max-h-[38%] shrink-0' : 'min-h-0 flex-1'}`}
      >
        {passage?.context && <p className="mb-2 whitespace-pre-line text-soft">{passage.context}</p>}
        <p className="[overflow-wrap:anywhere] whitespace-pre-line">
          {passage && at >= 0 ? (
            <>
              {passage.content.slice(0, at)}
              <mark ref={quote} className="marker">
                {source.quote}
              </mark>
              {passage.content.slice(at + source.quote.length)}
            </>
          ) : (
            <mark className="marker">{source.quote}</mark>
          )}
        </p>
        {error && <p className="mt-4 font-sans text-sm text-soft">{error}</p>}
      </div>

      {passage && (
        <div className={isPdf ? 'flex min-h-0 flex-1 flex-col' : 'px-5 pb-5'}>
          <a className="link mx-5 my-3" href={isPdf ? `${file}#page=${source.page}` : file} target="_blank" rel="noreferrer">
            Open the original file
          </a>
          {isPdf && (
            <iframe
              title={`${source.document}, page ${source.page}`}
              src={`${file}#page=${source.page}&navpanes=0&view=FitH`}
              className="min-h-0 w-full flex-1 border-t border-line lg:rounded-b-lg"
            />
          )}
        </div>
      )}
    </aside>
  );
}
