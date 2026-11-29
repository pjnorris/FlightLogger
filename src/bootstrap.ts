import { randomBytes } from 'node:crypto';
import type { Store, UserRec } from './db.ts';
import { hashPassword } from './auth.ts';

/** The key that signs sessions and encrypts the SMTP password. Generated once and kept in the database. */
export function ensureSecret(store: Store, fromEnv?: string): string {
  if (fromEnv) return fromEnv;
  let s = store.kv('secret_key');
  if (!s) { s = randomBytes(32).toString('base64url'); store.setKv('secret_key', s); }
  return s;
}

export interface AdminEnv { ADMIN_EMAIL?: string; ADMIN_NAME?: string; ADMIN_PASSWORD?: string; APP_PASSWORD?: string }

/**
 * On a fresh database, create the default global admin. The password comes from ADMIN_PASSWORD (or the
 * old APP_PASSWORD); if neither is set one is generated and returned so it can be logged once.
 * Flights that predate accounts are handed to the first admin.
 */
export function ensureAdmin(store: Store, env: AdminEnv): { admin: UserRec; generatedPassword?: string } {
  let admin = store.listUsers().find((u) => u.role === 'admin');
  let generatedPassword: string | undefined;
  if (!admin) {
    const password = env.ADMIN_PASSWORD || env.APP_PASSWORD || (generatedPassword = randomBytes(12).toString('base64url'));
    admin = store.insertUser({
      email: (env.ADMIN_EMAIL || 'admin@localhost').trim().toLowerCase(),
      name: env.ADMIN_NAME || 'Administrator',
      passwordHash: hashPassword(password),
      role: 'admin',
      status: 'active',
    });
  }
  store.adoptOrphanFlights(admin.id);
  return { admin, generatedPassword };
}
