import { hash, verify, Algorithm } from '@node-rs/argon2';
import { randomBytes, createCipheriv, createDecipheriv, createHash, timingSafeEqual } from 'node:crypto';

// OWASP-recommended Argon2id parameters (19 MiB, 2 iterations).
const ARGON = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string) => hash(password.normalize('NFKC'), ARGON);
export async function verifyPassword(password: string, stored: string) {
  try { return await verify(stored, password.normalize('NFKC')); } catch { return false; }
}
/** A real hash to verify against when the email doesn't exist, so timing doesn't reveal accounts. */
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('base64url');
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** AES-256-GCM. Output "v1:" + base64(iv | tag | ciphertext). */
export class Vault {
  constructor(private key: Buffer) {
    if (key.length !== 32) throw new Error('Encryption key must be 32 bytes');
  }
  seal(plain: string) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return 'v1:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
  }
  open(sealed: string) {
    if (!sealed.startsWith('v1:')) throw new Error('Unknown secret format');
    const b = Buffer.from(sealed.slice(3), 'base64');
    const d = createDecipheriv('aes-256-gcm', this.key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  }
}

// A short list of passwords people actually use. Rejected outright.
const COMMON = new Set(['password', 'password1', 'password123', '123456789', '1234567890', 'qwertyuiop', 'iloveyou12', 'letmein123', 'welcome123', 'passw0rd', 'admin12345', 'qwerty1234', '1q2w3e4r5t', 'abc1234567', 'football12', 'baseball12', 'monkey1234', 'sunshine12', 'princess12', 'dragon1234']);
export function passwordProblem(pw: string, email: string): string | null {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (pw.length > 256) return 'That password is too long.';
  if (COMMON.has(pw.toLowerCase())) return 'That password is too common. Pick something less guessable.';
  if (email && pw.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length >= 4) return "Don't include your email name in the password.";
  if (/^(.)\1+$/.test(pw)) return 'That password is too simple.';
  return null;
}
