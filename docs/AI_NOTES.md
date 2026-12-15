# AI setup

Built with Claude. The standing rules it worked under are in [`CLAUDE.md`](../CLAUDE.md). The prompts
the product itself uses are in [`api/src/ai/prompts.ts`](../api/src/ai/prompts.ts).

## How the work was directed

1. Turn each user quote in the brief into a promise that can be tested, before writing features.
2. Start with the riskiest part, tables in PDFs, and try it on about 100 awkward public PDFs (the test
   files of pdfplumber and camelot), not only on files we made.
3. After the tests passed, break five protections on purpose and check that tests fail: erasing old
   answers on delete, the number check, the newest-version rule, row-level security, and the check for
   documents that change while an answer is written. All five were caught.
4. Run the finished app in a real browser and under Docker, with large and long files.

## Where the AI was wrong

### Uploads over 10 MB arrived cut short

The AI put the Next.js server in front of Express with a rewrite rule, and promised users 30 MB
uploads. Types, build and tests were fine, because the tests call Express directly. Sending a 29 MB
file through the real front door failed. Next.js passes on only the first 10 MB of a proxied upload
and logs a warning.

The same experiment, with a small server that echoed what it received, showed a second fault: the
visitor's address was not passed on. The login limit of 20 tries per address would have been one
limit shared by everyone, so any one person could have locked out all users.

Fix: Caddy is the front door and sends `/api` straight to Express. Lesson: test through the same path
users take.

### The page crashed after every first answer

```ts
useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [messages.length]);
```

This short form returns whatever `scrollIntoView` returns. For years that was nothing. Recent Chrome
returns a promise, and React then tried to call it as a clean-up function. Type check and build both
passed. Opening the app in a real browser and asking one question showed it at once. The fix is a pair
of braces.

### "Revenue" was attached to only one of its two columns

In a table without borders, with "Revenue" above "Q2 | Q3" and "Operating cost" above another
"Q2 | Q3", the first reader gave each group name to one column only. The others were just "Q2 2026".
Found by reading the extracted text of a sample report next to the page. Fixed in
`spreadGroupNames` in `api/src/ingest/chunk.ts`, with a test.
