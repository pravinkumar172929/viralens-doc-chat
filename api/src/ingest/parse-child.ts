import { UserError } from '../lib/errors.js';
import { parseFile } from './parse.js';

/** Entry point of the separate process that opens untrusted files. File on stdin, result on stdout. */
const [mime, maxPages] = process.argv.slice(2);
const input: Buffer[] = [];
for await (const part of process.stdin) input.push(part as Buffer);

const result = await parseFile(Buffer.concat(input), mime!, Number(maxPages)).then(
  (parsed) => ({ parsed }),
  (err: unknown) => ({
    // Only messages written for users cross over. Library errors can contain document text.
    error: err instanceof UserError ? err.message : 'This file could not be read.',
  }),
);
process.stdout.write(JSON.stringify(result), () => process.exit(0));
