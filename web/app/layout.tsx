import '@fontsource-variable/schibsted-grotesk';
import '@fontsource-variable/source-serif-4';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Footnote',
  description: 'Ask your documents a question and see exactly where the answer comes from.',
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
