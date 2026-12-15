'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, messageOf, type Answer, type Chat, type DocumentInfo, type Message, type Source } from '@/lib/api';
import { AccountMenu } from './AccountMenu';
import { Conversation } from './Conversation';
import { Documents } from './Documents';
import { Evidence } from './Evidence';

export function Workspace() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [demo, setDemo] = useState(false);
  const [documents, setDocuments] = useState<DocumentInfo[]>();
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatId, setChatId] = useState<string>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [source, setSource] = useState<Source>();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const handle = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) router.replace('/login');
      else setError(messageOf(err));
    },
    [router],
  );

  const loadDocuments = useCallback(
    () => api<DocumentInfo[]>('GET', '/documents').then(setDocuments).catch(handle),
    [handle],
  );
  const loadChats = useCallback(() => api<Chat[]>('GET', '/chats').then(setChats).catch(handle), [handle]);

  useEffect(() => {
    api<{ email: string }>('GET', '/auth/me')
      .then((me) => {
        setEmail(me.email);
        void loadDocuments();
        void loadChats();
      })
      .catch(handle);
    api<{ aiProvider: string }>('GET', '/health').then((h) => setDemo(h.aiProvider === 'demo')).catch(() => {});
  }, [handle, loadDocuments, loadChats]);

  const processing = documents?.some((d) => d.status === 'processing');
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(loadDocuments, 1500);
    return () => clearInterval(timer);
  }, [processing, loadDocuments]);

  async function openChat(id: string | undefined) {
    setChatId(id);
    setSource(undefined);
    setError('');
    setMenuOpen(false);
    if (!id) return setMessages([]);
    await api<Message[]>('GET', `/chats/${id}`).then(setMessages).catch(handle);
  }

  async function ask(question: string, onlyDocument?: string) {
    setPending(question);
    setError('');
    try {
      const { conversationId, message } = await api<{ conversationId: string; message: Message }>('POST', '/chats/ask', {
        question,
        conversationId: chatId,
        documentIds: onlyDocument ? [onlyDocument] : [...selected],
      });
      setMessages((m) => [...m, { id: `${message.id}-q`, role: 'user', text: question }, message]);
      setChatId(conversationId);
      // Open the evidence straight away where there is room for it.
      const first = (message as Answer).sources?.[0];
      if (first && window.matchMedia('(min-width: 1280px)').matches) setSource(first);
      void loadChats();
      return true;
    } catch (err) {
      handle(err);
      return false;
    } finally {
      setPending(undefined);
    }
  }

  /** After a document is replaced or deleted, old answers change too. */
  async function documentsChanged(removedId?: string) {
    if (removedId) setSelected((s) => new Set([...s].filter((id) => id !== removedId)));
    setSource(undefined);
    await loadDocuments();
    if (chatId) await api<Message[]>('GET', `/chats/${chatId}`).then(setMessages).catch(handle);
  }

  async function removeChat(id: string) {
    await api('DELETE', `/chats/${id}`).catch(handle);
    if (id === chatId) void openChat(undefined);
    void loadChats();
  }

  if (!documents) {
    return <p className="grid min-h-dvh place-items-center px-6 text-center text-soft">{error || 'Opening your documents'}</p>;
  }

  return (
    <div className="flex h-dvh flex-col">
      {demo && (
        <p className="bg-ink px-4 py-2 text-center text-sm text-white">
          Demo mode: answers are sentences copied from your files by matching words, with no AI. Set AI_PROVIDER and a key in .env for real answers.
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        {menuOpen && <button aria-label="Close menu" className="fixed inset-0 z-10 bg-ink/40 lg:hidden" onClick={() => setMenuOpen(false)} />}
        <aside
          className={`${menuOpen ? 'flex' : 'hidden'} fixed inset-y-0 left-0 z-20 w-80 max-w-[88vw] flex-col overflow-y-auto bg-page px-4 py-4 lg:static lg:flex`}
        >
          <div className="flex items-center justify-between">
            <p className="text-lg font-bold">Footnote</p>
            <AccountMenu email={email} />
          </div>
          <Documents
            documents={documents}
            selected={selected}
            onSelect={setSelected}
            onChanged={documentsChanged}
          />
          <section className="mt-8">
            <div className="flex items-center justify-between">
              <h2 className="font-bold">Chats</h2>
              <button className="link" onClick={() => openChat(undefined)}>
                New chat
              </button>
            </div>
            <ul className="mt-2">
              {chats.map((chat) => (
                <li key={chat.id} className="group flex items-center">
                  <button
                    onClick={() => openChat(chat.id)}
                    aria-current={chat.id === chatId || undefined}
                    className="min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-left hover:bg-sheet aria-[current]:bg-sheet aria-[current]:font-semibold"
                  >
                    {chat.title}
                  </button>
                  <button
                    aria-label={`Delete chat: ${chat.title}`}
                    onClick={() => removeChat(chat.id)}
                    className="px-2 text-sm text-soft opacity-0 group-hover:opacity-100 hover:text-alert focus:opacity-100 max-lg:opacity-100"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </aside>

        <Conversation
          key={chatId ?? 'new'}
          documents={documents}
          messages={messages}
          selectedCount={selected.size}
          onClearSelection={() => setSelected(new Set())}
          pending={pending}
          error={error}
          activeSource={source}
          onSource={setSource}
          onAsk={ask}
          onMenu={() => setMenuOpen(true)}
        />
        {source && <Evidence key={`${source.chunkId}${source.quote}`} source={source} onClose={() => setSource(undefined)} />}
      </div>
    </div>
  );
}
