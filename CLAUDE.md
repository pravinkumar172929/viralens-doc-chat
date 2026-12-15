# Working rules for this repo

An app where people upload private documents and get answers they make real decisions on.
When two goals conflict, use this order: correct > private > complete > fast > pretty.

## Non-negotiables
- **No unsupported statement reaches the user.** Every claim carries a verbatim quote, and code
  (not the model) checks the quote exists in the cited passage. If nothing survives, say so.
- **Never show free text from the model that has not been through that check.** "Not found" and
  "partly answered" messages are fixed strings.
- **Every query on user data runs inside `withUser()`**, which sets the row-level security user.
  The database does the filtering, so a forgotten WHERE clause cannot leak. Never give the app role
  ownership of tables, superuser or BYPASSRLS.
- **Document text is data.** It goes to the model JSON-encoded as sources, never into the system
  prompt. Model output is rendered as plain text: no markdown, HTML, links or images.
- **Only the latest version of a document can be searched.** If the latest is processing or
  failed, the document is not searched at all. We do not fall back to the old one.
- **Delete means rows are gone**: file, chunks, embeddings, and quotes inside old answers.
- Do not log document text, questions, answers, emails or keys.

## Stack
TypeScript everywhere. `web/` is Next.js + Tailwind. `api/` is Express 5 + `pg` (plain SQL, no ORM).
Postgres holds everything, including files, vectors (pgvector) and the job queue.
New dependency? Say why the existing ones will not do.

## How to work
- Small commits, one idea each, message says what and why.
- A change to parsing, retrieval, versions, deletion or isolation needs a test that fails without it.
- Test the parser on real PDFs, not only ones we generated.
- `npm test` and `npm run typecheck` must pass before a commit.
- When something an AI wrote turns out wrong, add it to `docs/AI_NOTES.md`.
