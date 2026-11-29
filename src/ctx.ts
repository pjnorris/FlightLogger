import type { Context, MiddlewareHandler } from 'hono';
import type { Store, UserRec } from './db.ts';
import type { Flight } from './calc.ts';
import type { Mailer } from './mail.ts';
import type { Sessions, Throttle } from './auth.ts';

export interface Ctx {
  /** Today's date as YYYY-MM-DD, server local time. Only tests set this. */
  today?: () => string;
  store: Store;
  mailer: Mailer;
  sessions: Sessions;
  throttle: Throttle;
  secureCookie: boolean;
  backupDir: string;
  backupKeep: number;
  publicDir: string;
  devReload?: boolean;
  srcDir: string;
}

export type Env = { Variables: { user: UserRec } };

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export const requireAdmin: MiddlewareHandler<Env> = async (c, next) => {
  if (c.get('user').role !== 'admin') return c.json({ error: 'Administrators only.' }, 403);
  return next();
};

export function publicUser(u: UserRec) {
  return {
    id: u.id, email: u.email, name: u.name, role: u.role, status: u.status, instructor: u.instructor, phone: u.phone, licenceNumber: u.licenceNumber,
    lastLogin: u.lastLogin, createdAt: u.createdAt, invitedAt: u.invitedAt, registeredAt: u.registeredAt,
  };
}

/** What a standard user may see of a flight: no costs, rates or payments. */
export function publicFlight(f: Flight) {
  return {
    id: f.id, planeId: f.planeId, userId: f.userId, date: f.date, from: f.from, to: f.to,
    off: f.off, on: f.on, takeoff: f.takeoff, land: f.land, tachoStart: f.tachoStart, tachoEnd: f.tachoEnd, kind: f.kind, passengers: f.passengers ?? 0,
  };
}

export const clientKey = (c: Context) => c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';

/** Base URL for links in emails: the configured one, else the address the request came in on. */
export function baseUrl(ctx: Ctx, c: Context): string {
  const configured = ctx.store.kv('base_url');
  return (configured || new URL(c.req.url).origin).replace(/\/+$/, '');
}
