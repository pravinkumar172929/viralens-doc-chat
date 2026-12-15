import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const PARAMS: ScryptOptions = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

const scrypt = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, 32, PARAMS, (err, key) => (err ? reject(err) : resolve(key))),
  );

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await scrypt(password, salt)).toString('base64')}`;
}

// Checked when the email is unknown, so both cases take the same time.
const decoy = hashPassword(randomBytes(16).toString('hex'));

export async function checkPassword(password: string, stored: string | undefined) {
  const [salt, hash] = (stored ?? (await decoy)).split(':').map((p) => Buffer.from(p, 'base64'));
  const matches = timingSafeEqual(await scrypt(password, salt!), hash!);
  return matches && stored !== undefined;
}
