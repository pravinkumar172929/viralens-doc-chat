# Footnote

Upload your documents, ask questions in plain language, and see the exact line each answer comes from.

![An answer, the quoted table row, and the original page](docs/screenshot.png)

## Run it

You need Docker.

```bash
docker compose up --build
```

Open http://localhost:3000. The folder `samples/` has documents to try.

**Without a key it runs in demo mode**, which only matches words and copies sentences. For real answers:

```bash
cp .env.example .env     # then set AI_PROVIDER=openai and OPENAI_API_KEY (or gemini and GEMINI_API_KEY)
docker compose up -d
```

Documents uploaded in demo mode are processed again automatically. With Gemini, use a project with
billing enabled: Google's terms let it use content sent on the unpaid tier to improve its products.

<details>
<summary>Develop, test, host</summary>

```bash
npm install && cp .env.example .env
npm run db               # Postgres on port 5433
npm run dev              # http://localhost:3000, reloads on change
npm test                 # needs the database; uses its own docchat_test
npm run eval -w api      # asks the configured AI 16 questions with known answers
```

To host it, point a domain at the server and set the last block of `.env.example`. Caddy gets the
HTTPS certificate.
</details>

## How it works

```
Browser ── Caddy ─┬─ Next.js   pages
                  └─ Express   accounts, uploads, search, answers ── Postgres (files, text, vectors, queue)
                        └─ separate process that opens uploaded files
```

**Upload.** The file is stored and queued. A separate process with no secrets, a time limit and a
memory limit reads it. For PDFs it uses the position of text and drawn lines to rebuild tables, then
writes column names into every row: `Plan: Pro | Monthly fee: $40`. The text is cut into passages that
remember their page.

**Question.** The app rewrites the question so it stands alone, then searches by meaning (vectors) and
by words (full-text), and merges the two lists. The model gets the best 14 passages and must return
separate claims, each with an exact quote.

**Check.** Nothing is shown until it passes two checks:

1. *Code:* the quote must be in the passage, table cells must be from one row, and every number in the
   claim must be in the quote, its headings or the question.
2. *A second model call* sees only the claim and its evidence, and must agree that one supports the other.

Claims that fail are dropped and the user is told how many. If none survive, the answer is "I could not
find an answer I can back up".

## What users asked for, and what we did

| They said | We did |
|---|---|
| A wrong answer is worse than no answer | The two checks above. Every claim links to its line and the original page. |
| Nobody else should ever see them | Postgres row-level security on every table that holds documents, chats or answers. The app's database role cannot turn it off. A query that forgets its filter returns nothing. |
| Answers can't come from the old version | We ask when a file looks like a new version, by name or by content. The old one stops being searched the moment the new one is uploaded, and is deleted once the new one is ready. Older answers are marked out of date. |
| Long PDFs full of tables | The table reader. Tested on a 309-page, 5,850-row report and about 100 public test PDFs. |
| I don't always know what's in them | A summary per document, and a warning when a file contains text aimed at AI tools. Document text cannot become an instruction that reaches the user unchecked. |
| When I delete something, it is gone | One transaction removes file, text, vectors, and answers that quoted it, even if an answer is being written at that moment. |

`api/test/product.test.ts` tests these promises through the real API and database.

## Decisions and trade-offs

- **Checked claims instead of streaming.** Streaming feels faster, but shows sentences before they are
  checked. We accept a longer wait. This is the decision the product rests on.
- **Everything in Postgres, files included.** Delete is one transaction, with no second store to fall
  out of step. It makes the database bigger; past a few hundred GB, files should move to object storage.
- **No approximate vector index.** Search is always within one user's passages, so exact search is fast
  and never misses. An index across all users, filtered afterwards, can miss matches.
- **Our own table reader, not a parsing service.** Documents go to one company fewer, and it is free
  and fast. A service would handle some messy layouts better.
- **No fallback to the old version** if a new one fails to process. The user has told us it is out of
  date, so they choose whether to go back.
- **We ask before replacing.** Guessing wrong would delete a document.
- **The model may not calculate.** It gives the figures instead, because the checks cannot confirm a sum.

## Not built, and why

- **Scanned pages (OCR).** A misread digit would pass every check we have. We name the pages we could
  not read. This is the first thing to add, with scanned text clearly marked.
- **Email confirmation and password reset.** Needed before a public launch. Needs a mail service.
- **Version history, sharing, teams.** Each weakens "gone means gone" or "nobody else", so each needs
  its own design.
- **Spreadsheets and slides.** Questions about them are mostly calculations.

## Biggest risks

1. **A wrong answer that looks proven.** Code can prove a quote is real, not that it answers the
   question. That part relies on a model. Next step: a larger set of real questions, run on every change.
2. **A table read wrongly.** The quote would then match our text but not the page. This is why the
   original page is shown beside it. Merged headers without borders are the weakest spot.
3. **Too many "not found" answers.** Strict checks drop some true claims, and users may lose patience.
   We count dropped claims in the logs to tune this.
4. **The AI provider sees passages from documents.** Contracts and settings matter here, and some
   customers will need a model in their own cloud. Deleting here does not delete the provider's logs or
   database backups; both need a short, published retention time.
5. **Cost and abuse.** Anyone can sign up. There are limits per user and per address, but no spending cap.

## AI setup

[`CLAUDE.md`](CLAUDE.md) has the rules the AI worked under. [`docs/AI_NOTES.md`](docs/AI_NOTES.md) has
how it was directed and where it was wrong.
