'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api, messageOf } from '@/lib/api';
import { Dialog } from './Dialog';

export function AccountMenu({ email }: { email: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await api('DELETE', '/auth/me', { password: new FormData(event.currentTarget).get('password') });
      router.replace('/signup');
    } catch (err) {
      setError(messageOf(err));
    }
  }

  return (
    <>
      <button className="link" onClick={() => setOpen(true)}>
        Account
      </button>
      {open && (
        <Dialog title={deleting ? 'Delete your account?' : 'Account'} onClose={() => (setOpen(false), setDeleting(false), setError(''))}>
          {deleting ? (
            <form onSubmit={deleteAccount}>
              <p className="mt-2">All your documents, chats and answers are permanently removed. This cannot be undone.</p>
              <label htmlFor="confirm-password" className="mt-4 mb-1 block font-semibold">
                Your password
              </label>
              <input id="confirm-password" name="password" type="password" autoComplete="current-password" required className="field" />
              {error && <p role="alert" className="mt-2 text-alert">{error}</p>}
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" className="btn btn-plain" onClick={() => setDeleting(false)}>
                  Cancel
                </button>
                <button className="btn btn-danger">Delete account</button>
              </div>
            </form>
          ) : (
            <>
              <p className="mt-2 break-words text-soft">Logged in as {email}</p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button className="btn text-alert" onClick={() => setDeleting(true)}>
                  Delete account
                </button>
                <button className="btn btn-plain" onClick={() => setOpen(false)}>
                  Close
                </button>
                <button className="btn btn-main" onClick={() => api('POST', '/auth/logout').finally(() => router.replace('/login'))}>
                  Log out
                </button>
              </div>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
