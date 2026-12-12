import { decrypt, encrypt } from './auth.ts';
import type { Store } from './db.ts';

/**
 * OpenSky Network: flights an aircraft made on a given day.
 * Credentials are an OpenSky "API client" (client id and secret, created under Account on opensky-network.org),
 * exchanged for a short-lived bearer token. The secret is stored encrypted, like the SMTP password.
 * A registration is turned into the aircraft's ICAO 24-bit (hex) address with hexdb.io, which needs no key.
 */
export const TOKEN_URL = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
export const API_URL = 'https://opensky-network.org/api';
export const HEXDB_URL = 'https://hexdb.io';

export class OpenSkyError extends Error {
  status: number;
  /**
   * Defaults to 424 (Failed Dependency) when OpenSky or hexdb.io failed. Not 502: reverse proxies such as Cloudflare
   * or Nginx Proxy Manager swap a 502 for their own error page, and the message saying what went wrong is lost.
   */
  constructor(message: string, status = 424) { super(message); this.status = status; }
}

export interface OpenSkyFlight {
  callsign: string;
  from: string;
  to: string;
  /** First and last time OpenSky saw the aircraft on this flight, ISO UTC. */
  firstSeen: string;
  lastSeen: string;
  /** The same as server-local HH:MM, and the day it falls on (YYYY-MM-DD). */
  departLocal: string;
  arriveLocal: string;
  departDate: string;
  arriveDate: string;
  minutes: number;
}

export interface Lookup {
  icao24: string;
  registration: string;
  type: string;
  /** The period asked for, server-local days, inclusive. `date` is `from`, kept for older callers. */
  from: string;
  to: string;
  date: string;
  flights: OpenSkyFlight[];
  credits: Credits;
}

/**
 * OpenSky's credit balance, from the X-Rate-Limit-Remaining header on its answers (there is no endpoint for it).
 * `used` is what the latest lookup cost, when it can be told; `retryAt` is when OpenSky said to try again after a 429.
 */
export interface Credits { remaining: number | null; at: string; used?: number | null; retryAt: string }

export type Bucket = 'flights' | 'tracks';
const CREDIT_KEY: Record<Bucket, string> = { flights: 'opensky.credits', tracks: 'opensky.credits.tracks' };

/** A flight's path: [unix time, latitude, longitude, barometric altitude (m) or null, true track (deg) or null, on ground]. */
export type TrackPoint = [number, number | null, number | null, number | null, number | null, boolean];

/** "3 h 20 min", "45 min", "under a minute". */
export function waitText(seconds: number): string {
  const m = Math.ceil(seconds / 60);
  if (m < 1) return 'under a minute';
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}

/** The longest period that can be asked for in one lookup, in days. */
export const MAX_DAYS = 62;
/**
 * OpenSky stores flights in UTC-day partitions and one request may touch at most two of them ("You can only query
 * across 2 partitions (days)"). A London day in summer (23:00Z to 23:00Z) already touches two, so periods are asked
 * for in pieces that each end before the third UTC midnight.
 */
export function chunks(begin: number, end: number): [number, number][] {
  const out: [number, number][] = [];
  for (let start = begin; start < end;) {
    const boundary = Math.floor(start / 86400) * 86400 + 2 * 86400; // the UTC midnight that would start a third partition
    const stop = Math.min(end, boundary);
    out.push([start, stop - 1]); // OpenSky counts the end second, so stop just short of the boundary
    start = stop;
  }
  return out;
}

type Fetch = typeof fetch;

const p2 = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const localTime = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

/** Days from one date to another, inclusive (1 for the same day). */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayBounds(to).begin - dayBounds(from).begin) / 86400) + 1;
}

/** Start and end (unix seconds) of a server-local day, so a flight at 00:30 BST counts on its own day. */
export function dayBounds(date: string): { begin: number; end: number } {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return { begin: new Date(y, m - 1, d).getTime() / 1000, end: new Date(y, m - 1, d + 1).getTime() / 1000 };
}

/** A hex address (6 hex digits, optional 0x or ~) or else a registration, tidied up. */
export function parseAircraft(input: string): { hex: string } | { registration: string } {
  const t = String(input ?? '').trim();
  const hex = /^(?:0x|~)?([0-9a-f]{6})$/i.exec(t);
  // "GABCD" or "g-abcd" both mean G-ABCD. Six hex digits win over a registration: none look like that.
  if (hex) return { hex: hex[1]!.toLowerCase() };
  if (!/^[A-Za-z0-9-]{2,10}$/.test(t)) throw new OpenSkyError('Enter a registration such as G-ABCD, or a 6-digit hex code such as ABC123.', 400);
  let reg = t.toUpperCase();
  if (/^G[A-Z]{4}$/.test(reg)) reg = 'G-' + reg.slice(1);
  return { registration: reg };
}

export class OpenSky {
  private store: Store;
  private secret: string;
  private fetch: Fetch;
  private token: { value: string; expires: number; key: string } | null = null;

  constructor(store: Store, secret: string, fetchFn: Fetch = fetch) {
    this.store = store; this.secret = secret; this.fetch = fetchFn;
  }

  config() {
    return { clientId: this.store.kv('opensky.client_id') ?? '', secretSet: !!this.store.kv('opensky.client_secret') };
  }

  /**
   * The last balance OpenSky reported, kept between restarts. OpenSky keeps separate allowances: 'flights' (the
   * flights endpoints) and 'tracks' (tracks and states).
   */
  credits(bucket: Bucket = 'flights'): Credits {
    try {
      const c = JSON.parse(this.store.kv(CREDIT_KEY[bucket]) ?? '{}');
      return { remaining: typeof c.remaining === 'number' ? c.remaining : null, at: String(c.at ?? ''), retryAt: String(c.retryAt ?? '') };
    } catch { return { remaining: null, at: '', retryAt: '' }; }
  }

  private noteCredits(res: Response, bucket: Bucket = 'flights') {
    const n = Number(res.headers.get('x-rate-limit-remaining') ?? NaN);
    let wait = Number(res.headers.get('x-rate-limit-retry-after-seconds') ?? NaN);
    if (wait > 7 * 86400) wait = NaN; // OpenSky's "never" (about 290 years) means that request is not allowed at all, not that credits ran out
    if (Number.isNaN(n) && Number.isNaN(wait)) return;
    const c = this.credits(bucket);
    const now = new Date();
    this.store.setKv(CREDIT_KEY[bucket], JSON.stringify({
      remaining: Number.isNaN(n) ? (res.status === 429 ? 0 : c.remaining) : n,
      at: now.toISOString(),
      retryAt: Number.isNaN(wait) ? (res.status === 429 ? c.retryAt : '') : new Date(now.getTime() + wait * 1000).toISOString(),
    }));
  }

  configured() { const c = this.config(); return !!c.clientId && c.secretSet; }

  /** A blank secret keeps the stored one. A blank client id clears both. */
  save(c: { clientId: string; clientSecret?: string }) {
    const id = c.clientId.trim();
    if (id !== this.config().clientId) for (const k of Object.values(CREDIT_KEY)) this.store.setKv(k, ''); // another account: its balance is not known yet
    this.store.setKv('opensky.client_id', id);
    if (!id) this.store.setKv('opensky.client_secret', '');
    else if (c.clientSecret?.trim()) this.store.setKv('opensky.client_secret', encrypt(this.secret, c.clientSecret.trim()));
    this.token = null;
  }

  private async get(url: string, init: RequestInit = {}, what = 'OpenSky'): Promise<Response> {
    try {
      // 15 s each, so a lookup that needs three calls (sign-in, hexdb.io, flights) ends before a proxy's usual 60 s.
      return await this.fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
    } catch (e: any) {
      // Node says only "fetch failed"; the reason (DNS, refused, connect timeout, TLS) is in the cause.
      const cause = e?.cause ? [e.cause.code, e.cause.message].filter(Boolean).join(' ') : '';
      const why = e?.name === 'TimeoutError' ? 'no answer within 15 seconds' : [e?.message ?? 'network error', cause && `(${cause})`].filter(Boolean).join(' ');
      throw new OpenSkyError(`Could not reach ${what}: ${why}.`);
    }
  }

  private async accessToken(): Promise<string> {
    const { clientId } = this.config();
    const stored = this.store.kv('opensky.client_secret');
    if (!clientId || !stored) throw new OpenSkyError('OpenSky is not set up. Add the client id and secret first.', 422);
    const key = clientId + '|' + stored;
    if (this.token && this.token.key === key && this.token.expires > Date.now() + 30000) return this.token.value;
    let secret: string;
    try { secret = decrypt(this.secret, stored); } catch {
      throw new OpenSkyError('The saved OpenSky client secret cannot be read: the secret it was saved with (SESSION_SECRET) has changed. Enter it again under Settings, OpenSky.', 422);
    }
    const res = await this.get(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret }).toString(),
    }, 'the OpenSky sign-in server');
    if (res.status === 400 || res.status === 401) throw new OpenSkyError('OpenSky did not accept the client id and secret. Check them under Settings, OpenSky.', 422);
    if (!res.ok) throw new OpenSkyError(`The OpenSky sign-in server answered ${res.status}.`);
    const j: any = await res.json().catch(() => ({}));
    if (!j.access_token) throw new OpenSkyError('The OpenSky sign-in server gave no token.');
    this.token = { value: j.access_token, expires: Date.now() + (Number(j.expires_in) || 300) * 1000, key };
    return j.access_token;
  }

  /** Registration -> hex address, via hexdb.io. */
  async hexFor(registration: string): Promise<string> {
    const res = await this.get(`${HEXDB_URL}/reg-hex?reg=${encodeURIComponent(registration)}`, {}, 'hexdb.io');
    const text = res.ok ? (await res.text()).trim() : '';
    if (!/^[0-9a-f]{6}$/i.test(text)) throw new OpenSkyError(`No hex code is known for ${registration}. Enter the aircraft's 6-digit hex code instead.`, 404);
    return text.toLowerCase();
  }

  /** Hex address -> registration and type, via hexdb.io. Blank when unknown; never fails the lookup. */
  async aircraftInfo(hex: string): Promise<{ registration: string; type: string }> {
    try {
      const res = await this.get(`${HEXDB_URL}/api/v1/aircraft/${hex}`, {}, 'hexdb.io');
      const j: any = res.ok ? await res.json() : {};
      return { registration: String(j.Registration ?? ''), type: String(j.Type ?? '') };
    } catch { return { registration: '', type: '' }; }
  }

  /** Flights on one day. */
  flights(input: string, date: string): Promise<Lookup> { return this.flightsBetween(input, date, date); }

  /** Flights over a period of server-local days, inclusive, newest last. Long periods are asked for in chunks. */
  async flightsBetween(input: string, from: string, to: string = from): Promise<Lookup> {
    if (!isDay(from)) throw new OpenSkyError('Choose a date.', 400);
    if (!to) to = from;
    if (!isDay(to)) throw new OpenSkyError('Choose an end date.', 400);
    if (to < from) throw new OpenSkyError('The end date is before the start date.', 400);
    if (daysBetween(from, to) > MAX_DAYS) throw new OpenSkyError(`Choose a period of up to ${MAX_DAYS} days.`, 400);
    const a = parseAircraft(input);
    await this.accessToken(); // fail on missing or wrong credentials before anything else
    const before = this.credits().remaining;
    const icao24 = 'hex' in a ? a.hex : await this.hexFor(a.registration);
    const begin = dayBounds(from).begin, end = dayBounds(to).end;
    const [rows, info] = await Promise.all([this.range(icao24, begin, end), this.aircraftInfo(icao24)]);
    const seen = new Set<string>();
    const flights = rows.filter((r) => { const k = `${r.firstSeen}|${r.lastSeen}`; if (seen.has(k)) return false; seen.add(k); return true; }) // chunks can overlap at the edges
      .map((r): OpenSkyFlight => {
        const a = new Date(Number(r.firstSeen) * 1000), b = new Date(Number(r.lastSeen) * 1000);
        return {
          callsign: String(r.callsign ?? '').trim(), from: String(r.estDepartureAirport ?? ''), to: String(r.estArrivalAirport ?? ''),
          firstSeen: a.toISOString(), lastSeen: b.toISOString(),
          departLocal: localTime(a), arriveLocal: localTime(b), departDate: localDay(a), arriveDate: localDay(b),
          minutes: Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000)),
        };
      }).sort((x, y) => x.firstSeen.localeCompare(y.firstSeen));
    const credits = this.credits();
    // The cost is the drop since the last lookup. If the balance went up, the allowance was reset in between: cost unknown.
    const used = before !== null && credits.remaining !== null && credits.remaining <= before ? before - credits.remaining : null;
    return { icao24, registration: info.registration || ('registration' in a ? a.registration : ''), type: info.type, from, to, date: from, flights, credits: { ...credits, used } };
  }

  /** Every flight row between two instants, one request per two-partition piece, in turn. */
  private async range(icao24: string, begin: number, end: number): Promise<any[]> {
    const out: any[] = [];
    for (const [a, b] of chunks(begin, end)) out.push(...await this.request(icao24, a, b));
    return out;
  }

  /** OpenSky's raw rows for one aircraft on one UTC day (one request, one partition). */
  async dayRows(icao24: string, day: string): Promise<any[]> {
    if (!isDay(day)) throw new OpenSkyError('Not a date: ' + day, 400);
    const begin = Date.parse(day + 'T00:00:00Z') / 1000;
    return this.request(icao24, begin, begin + 86400 - 1);
  }

  /**
   * The path of the flight the aircraft was on at `time`. 'none' when OpenSky has no track; 'unavailable' when
   * OpenSky will not serve it (it refuses old tracks outright). A real credit shortage throws, like the flights calls.
   */
  async track(icao24: string, time: number): Promise<{ status: 'ok'; path: TrackPoint[] } | { status: 'none' | 'unavailable' }> {
    const token = await this.accessToken();
    const res = await this.get(`${API_URL}/tracks/all?icao24=${icao24}&time=${Math.floor(time)}`, { headers: { Authorization: `Bearer ${token}` } });
    this.noteCredits(res, 'tracks');
    if (res.status === 404) return { status: 'none' };
    if (res.status === 401 || res.status === 403) { this.token = null; throw new OpenSkyError('OpenSky refused the request. Check the client id and secret.', 422); }
    if (res.status === 429) {
      const wait = Number(res.headers.get('x-rate-limit-retry-after-seconds') ?? NaN);
      if (!(wait <= 7 * 86400)) return { status: 'unavailable' };
      throw new OpenSkyError(`OpenSky's track credits have run out. Try again in ${waitText(wait)}.`, 429);
    }
    if (!res.ok) throw new OpenSkyError(`OpenSky answered ${res.status} for a track.`);
    const j: any = await res.json().catch(() => ({}));
    const path = (Array.isArray(j.path) ? j.path : []).filter((p: unknown) => Array.isArray(p) && p.length >= 6)
      .map((p: any[]): TrackPoint => [Number(p[0]), p[1] == null ? null : Number(p[1]), p[2] == null ? null : Number(p[2]), p[3] == null ? null : Number(p[3]), p[4] == null ? null : Number(p[4]), !!p[5]]);
    return path.length ? { status: 'ok', path } : { status: 'none' };
  }

  private async request(icao24: string, begin: number, end: number): Promise<any[]> {
    const token = await this.accessToken();
    const res = await this.get(`${API_URL}/flights/aircraft?icao24=${icao24}&begin=${begin}&end=${end}`, { headers: { Authorization: `Bearer ${token}` } });
    this.noteCredits(res);
    if (res.status === 404) return []; // OpenSky's answer for "no flights in that period"
    if (res.status === 401 || res.status === 403) { this.token = null; throw new OpenSkyError('OpenSky refused the request. Check the client id and secret.', 422); }
    if (res.status === 429) {
      const wait = Number(res.headers.get('x-rate-limit-retry-after-seconds') ?? NaN);
      throw new OpenSkyError(`OpenSky's credits have run out. ${Number.isNaN(wait) ? 'Try again later' : `Try again in ${waitText(wait)}`}, or a shorter period.`, 429);
    }
    if (res.status === 400) throw new OpenSkyError(`OpenSky answered 400: ${(await res.text()).slice(0, 200)}.`);
    if (!res.ok) throw new OpenSkyError(`OpenSky answered ${res.status}.`);
    const rows = await res.json().catch(() => []);
    return Array.isArray(rows) ? rows : [];
  }
}
