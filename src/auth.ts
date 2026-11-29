import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { UserRec } from './db.ts';

const DAY = 86400000;

/** scrypt hash in the form scrypt$<salt>$<hash>, both base64url. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, saltB, hashB] = stored.split('$');
  if (alg !== 'scrypt' || !saltB || !hashB) return false;
  const want = Buffer.from(hashB, 'base64url');
  const got = scryptSync(password, Buffer.from(saltB, 'base64url'), want.length);
  return timingSafeEqual(want, got);
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** A random one-time token: the plain value goes in the email, only its hash is stored. */
export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: sha256(token) };
}

export function passwordProblem(pw: unknown): string {
  if (typeof pw !== 'string' || pw.length < 10) return 'Password must be at least 10 characters.';
  if (pw.length > 200) return 'Password is too long.';
  return '';
}

/** Signed session cookie: base64url(json).hmac. Valid only while the user's session_version still matches. */
export class Sessions {
  private secret: string;
  constructor(secret: string) { this.secret = secret; }

  private sign(v: string) { return createHmac('sha256', this.secret).update(v).digest('base64url'); }

  issue(u: Pick<UserRec, 'id' | 'sessionVersion'>, days = 30): string {
    const body = Buffer.from(JSON.stringify({ u: u.id, v: u.sessionVersion, e: Date.now() + days * DAY })).toString('base64url');
    return `${body}.${this.sign(body)}`;
  }

  parse(token: string | undefined): { userId: string; version: number } | null {
    if (!token) return null;
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const want = Buffer.from(this.sign(body));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
      const p = JSON.parse(Buffer.from(body, 'base64url').toString());
      if (typeof p.u !== 'string' || typeof p.v !== 'number' || p.e < Date.now()) return null;
      return { userId: p.u, version: p.v };
    } catch { return null; }
  }
}

/** Per-key lockout: after 5 failures the key is paused, with a growing delay. */
export class Throttle {
  private fails = new Map<string, { n: number; until: number; last: number }>();
  locked(key: string): number {
    const f = this.fails.get(key);
    return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0;
  }
  fail(key: string) {
    const f = this.fails.get(key) ?? { n: 0, until: 0, last: 0 };
    if (Date.now() - f.last > 15 * 60000) f.n = 0; // old failures are forgotten
    f.last = Date.now();
    f.n++;
    if (f.n >= 5) f.until = Date.now() + Math.min(300000, 2 ** (f.n - 5) * 5000);
    this.fails.set(key, f);
  }
  ok(key: string) { this.fails.delete(key); }
}

/** AES-256-GCM for secrets kept in the database (the SMTP password). */
export function encrypt(secret: string, plain: string): string {
  const key = createHash('sha256').update(secret).digest();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'enc:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
}
export function decrypt(secret: string, stored: string): string {
  if (!stored.startsWith('enc:')) return stored;
  const raw = Buffer.from(stored.slice(4), 'base64url');
  const key = createHash('sha256').update(secret).digest();
  const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}
