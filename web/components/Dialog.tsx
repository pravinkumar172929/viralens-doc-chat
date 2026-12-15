'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** Uses the browser's own modal, which handles focus, Escape and screen readers. */
export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg bg-sheet p-6 text-ink">
      <h2 className="text-lg font-bold break-words">{title}</h2>
      {children}
    </dialog>
  );
}
