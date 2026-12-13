import type { Context, MiddlewareHandler } from 'hono';
import type { Store, UserRec } from './db.ts';
import type { Flight } from './calc.ts';
import type { Mailer } from './mail.ts';
import type { OpenSky } from './opensky.ts';
import type { FR24 } from './fr24.ts';
import type { FlightSync } from './flightSync.ts';
import type { Sessions, Throttle } from './auth.ts';

export interface Ctx {
  /** Today's date as YYYY-MM-DD, server local time. Only tests set this. */
  today?: () => string;
  store: Store;
  mailer: Mailer;
  /** OpenSky Network lookups (Settings, OpenSky). Absent in tests that do not need it. */
  opensky?: OpenSky;
  /** Flightradar24 lookups, the other flight data source. Absent in tests that do not need it. */
  fr24?: FR24;
  /** The nightly OpenSky sync behind Missing flights. Absent in tests that do not need it. */
  flightSync?: FlightSync;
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
    off: f.off, on: f.on, takeoff: f.takeoff, land: f.land, tachoStart: f.tachoStart, tachoEnd: f.tachoEnd, kind: f.kind, passengers: f.passengers ?? 0, capacity: f.capacity ?? 'pic',
    dayTakeoffs: f.dayTakeoffs ?? 1, dayLandings: f.dayLandings ?? 1, nightTakeoffs: f.nightTakeoffs ?? 0, nightLandings: f.nightLandings ?? 0,
  };
}

export const clientKey = (c: Context) => c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';

/** Base URL for links in emails: the configured one, else the address the request came in on. */
export function baseUrl(ctx: Ctx, c: Context): string {
  const configured = ctx.store.kv('base_url');
  return (configured || new URL(c.req.url).origin).replace(/\/+$/, '');
}

/** A flight as a given person may see it: administrators get everything; others get the public fields, plus passenger names only on their own flights. */
export function flightFor(me: { id: string; role: string }, f: Flight) {
  return me.role === 'admin' ? f : { ...publicFlight(f), ...(f.userId === me.id ? { crew: f.crew ?? [] } : {}) };
}
