'use client';

import type { Message, Source } from '@/lib/api';

type AssistantMessage = Extract<Message, { role: 'assistant' }>;

/** Everything here is either a checked claim or a sentence we wrote. It is rendered as plain text. */
export function AnswerView({ message, active, onSource }: { message: AssistantMessage; active?: Source; onSource: (s: Source) => void }) {
  if (message.status === 'removed') {
    return <p className="mt-3 text-soft">This answer was removed because it used a document you deleted.</p>;
  }
  const { claims, sources, searched, skipped, removed, sampled, outdated } = message;
  return (
    <div className="mt-3 space-y-4">
      {outdated.length > 0 && (
        <p className="border-l-2 border-alert pl-3 text-alert">
          Out of date: this answer used a version you have since replaced. Ask again for an answer from the new one.
        </p>
      )}
      {claims.map((claim, i) => (
        <div key={i}>
          <p className="text-[17px] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">{claim.text}</p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {claim.sources.map((n) => {
              const source = sources[n - 1]!;
              const place = source.page ? `page ${source.page}` : source.heading;
              return (
                <li key={n} className="max-w-full">
                  <button
                    onClick={() => onSource(source)}
                    aria-pressed={active === source}
                    title={source.quote.slice(0, 300)}
                    className="max-w-full truncate border-b-3 border-marker text-sm text-action hover:border-action aria-pressed:bg-marker aria-pressed:text-ink"
                  >
                    {source.document}
                    {place && `, ${place}`}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {message.status === 'not_found' && (
        <div>
          <p className="text-[17px] leading-relaxed">
            I could not find an answer I can back up in {searched === 1 ? 'your document' : `the ${searched} documents I searched`}.
          </p>
          <p className="mt-1 text-soft">Try the wording the document would use, or check that the right file is uploaded.</p>
        </div>
      )}
      {message.status === 'no_documents' && (
        <p className="text-[17px]">There are no documents ready to search. {skipped.length ? '' : 'Upload one and ask again.'}</p>
      )}
      {message.status === 'partial' && (
        <p className="text-soft">
          This may not be the full answer.{' '}
          {removed > 0
            ? `${removed === 1 ? '1 statement was' : `${removed} statements were`} left out because your documents did not clearly support ${removed === 1 ? 'it' : 'them'}.`
            : 'Your documents cover only part of the question.'}
        </p>
      )}
      {sampled && (
        <p className="text-soft">
          Based on {sampled.used} of {sampled.total} sections. For details, ask about a specific topic.
        </p>
      )}
      {skipped.length > 0 && (
        <p className="text-soft">Not searched, because the newest version is not ready: {skipped.join(', ')}.</p>
      )}
    </div>
  );
}
