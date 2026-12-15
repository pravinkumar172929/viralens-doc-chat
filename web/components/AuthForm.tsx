'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api, messageOf } from '@/lib/api';

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api('POST', `/auth/${mode}`, { email: form.get('email'), password: form.get('password') });
      router.replace('/');
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-5xl items-center gap-12 px-6 py-12 md:grid-cols-2">
      <section>
        <p className="text-lg font-bold">Footnote</p>
        <h1 className="mt-6 text-4xl leading-[1.1] font-bold tracking-tight text-balance">
          Answers from your documents, with the line they came from
        </h1>
        <figure className="mt-8 max-w-md rounded-md bg-sheet p-5">
          <p>Either side can end the contract with 90 days notice.</p>
          <blockquote className="mt-3 font-document text-lg leading-relaxed">
            Either party may end it early by giving <span className="marker">90 days written notice</span>.
          </blockquote>
          <figcaption className="mt-3 text-sm text-soft">Cloud Storage Agreement, page 1</figcaption>
        </figure>
      </section>

      <form onSubmit={submit} className="w-full max-w-sm justify-self-center md:justify-self-end">
        <h2 className="text-xl font-bold">{signup ? 'Create your account' : 'Log in'}</h2>
        <label htmlFor="email" className="mt-6 mb-1 block font-semibold">
          Email
        </label>
        <input id="email" name="email" type="email" autoComplete="email" required className="field" />
        <label htmlFor="password" className="mt-4 mb-1 block font-semibold">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete={signup ? 'new-password' : 'current-password'}
          minLength={signup ? 8 : undefined}
          required
          className="field"
          aria-describedby={signup ? 'password-help' : undefined}
        />
        {signup && (
          <p id="password-help" className="mt-1 text-sm text-soft">
            At least 8 characters
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-md bg-alert-soft px-3 py-2 text-alert">
            {error}
          </p>
        )}
        <button className="btn btn-main mt-6 w-full" disabled={busy}>
          {signup ? 'Create account' : 'Log in'}
        </button>
        <p className="mt-4 text-soft">
          {signup ? 'Already have an account? ' : 'New here? '}
          <Link href={signup ? '/login' : '/signup'} className="link">
            {signup ? 'Log in' : 'Create an account'}
          </Link>
        </p>
      </form>
    </main>
  );
}
