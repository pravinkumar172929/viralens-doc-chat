import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { UserError } from '../lib/errors.js';
import type { ParsedFile } from './types.js';

/**
 * Parses a file in its own process. Uploads come from strangers: a hostile or huge file can then
 * only use up its own time and memory, it never blocks other requests, and it sees no secrets
 * because the process starts with an empty environment.
 */
export function parseInSandbox(data: Buffer, mime: string): Promise<ParsedFile> {
  const inTypeScript = import.meta.url.endsWith('.ts');
  const script = fileURLToPath(new URL(inTypeScript ? './parse-child.ts' : './parse-child.js', import.meta.url));
  const args = ['--max-old-space-size=1024', ...(inTypeScript ? ['--import', 'tsx'] : []), script];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...args, mime, String(config.limits.pages)], {
      env: {},
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: config.limits.parseTimeoutMs,
      killSignal: 'SIGKILL',
    });
    const output: Buffer[] = [];
    child.stdout.on('data', (part: Buffer) => output.push(part));
    child.stdin.on('error', () => {}); // the process died early; "close" reports it
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        return reject(new UserError(422, 'This file took too long or too much memory to read. Try splitting it.'));
      }
      const result = JSON.parse(Buffer.concat(output).toString('utf8'));
      if (result.error) reject(new UserError(422, result.error));
      else resolve(result.parsed);
    });
    child.stdin.end(data);
  });
}
