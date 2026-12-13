import { decrypt, encrypt } from './auth.ts';
import type { Store } from './db.ts';
import { FlightDataError, fetchWithReason } from './flightData.ts';
import { dayBounds, daysBetween, MAX_DAYS, parseAircraft, HEXDB_URL, type Lookup, type OpenSkyFlight, type TrackPoint } from './opensky.ts';

/**
 * Flightradar24's API (fr24api.flightradar24.com): the flights an aircraft made, and their tracks.
 *
 * One API key (a "token", from Key management on the FR24 API site), sent as a bearer token with Accept-Version: v1.
 * It is stored encrypted, like the OpenSky secret, and never sent back to the browser.
 *
 * Flight summary (light) answers by registration, over at most 14 days per request, with take off and landing times
 * and airfields worked out by Flightradar24. Each flight returned costs 2 credits (3 when older than 30 days), an
 * empty answer 1 credit, and a track 40. The Explorer plan allows 10 requests a minute and reaches back 30 days, so
 * requests are spaced to stay inside the minute limit.
 */
export const FR24_URL = 'https://fr24api.flightradar24.com/api';
/** The longest period one flight summary request may cover. */
export const FR24_MAX_DAYS = 14;
/** Requests per rolling minute (the Explorer plan's limit; higher plans allow more). */
export const FR24_PER_MINUTE = 10;

/** One flight as Flight summary (light) returns it. Any field can be null when Flightradar24 does not know it. */
export interface Fr24Summary {
  fr24_id: string; flight?: string | null; callsign?: string | null; type?: string | null; reg?: string | null; hex?: string | null;
  orig_icao?: string | null; dest_icao?: string | null; dest_icao_actual?: string | null;
  datetime_takeoff?: string | null; datetime_landed?: string | null; first_seen?: string | null; last_seen?: string | null; flight_ended?: boolean | null;
}

/** Credits used, from FR24's usage report (it has no balance call). */
export interface Fr24Usage { credits: number | null; requests: number | null; period: string; at: string }

type Fetch = typeof fetch;
const p2 = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const localTime = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
/** FR24's date-time format: UTC, no milliseconds. */
const fr24Time = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 19);
/** Unix seconds from an FR24 time, or null. */
export const fr24Sec = (v: unknown): number | null => { const t = typeof v === 'string' && v ? Date.parse(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : v + 'Z') : NaN; return Number.isNaN(t) ? null : Math.round(t / 1000); };

export class FR24 {
  private store: Store;
  private secret: string;
  private fetch: Fetch;
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;
  private sent: number[] = []; // times of recent requests, for the per-minute limit

  constructor(store: Store, secret: string, fetchFn: Fetch = fetch, o: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {}) {
    this.store = store; this.secret = secret; this.fetch = fetchFn;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = o.now ?? Date.now;
  }

  config() { return { keySet: !!this.store.kv('fr24.api_key') }; }
  configured() { return this.config().keySet; }

  /** A blank key keeps the stored one; `remove` deletes it. */
  save(c: { apiKey?: string; remove?: boolean }) {
    if (c.remove) { this.store.setKv('fr24.api_key', ''); this.store.setKv('fr24.usage', ''); return; }
    const k = (c.apiKey ?? '').trim();
    if (k) { this.store.setKv('fr24.api_key', encrypt(this.secret, k)); this.store.setKv('fr24.usage', ''); }
  }

  private key(): string {
    const stored = this.store.kv('fr24.api_key');
    if (!stored) throw new FlightDataError('Flightradar24 is not set up. Add the API key under Settings, Flight data.', 422);
    try { return decrypt(this.secret, stored); } catch {
      throw new FlightDataError('The saved Flightradar24 API key cannot be read: the secret it was saved with (SESSION_SECRET) has changed. Enter it again under Settings, Flight data.', 422);
    }
  }

  /** Waits, if needed, so no more than FR24_PER_MINUTE requests go in any minute. */
  private async pace() {
    const minute = 60_000;
    this.sent = this.sent.filter((t) => this.now() - t < minute);
    if (this.sent.length >= FR24_PER_MINUTE) {
      await this.sleep(minute - (this.now() - this.sent[0]!) + 250);
      this.sent = this.sent.filter((t) => this.now() - t < minute);
    }
    this.sent.push(this.now());
  }

  /** One GET to the API, with clear errors. Returns the parsed JSON. */
  private async call(path: string, params: Record<string, string>): Promise<any> {
    const key = this.key();
    await this.pace();
    const url = `${FR24_URL}${path}?${new URLSearchParams(params).toString()}`;
    const res = await fetchWithReason(this.fetch, url, { headers: { Accept: 'application/json', 'Accept-Version': 'v1', Authorization: `Bearer ${key}` } }, 'Flightradar24');
    const body: any = await res.json().catch(() => ({}));
    const why = [body?.message, body?.details].filter((x) => typeof x === 'string' && x).join(': ');
    if (res.ok) return body;
    if (res.status === 401) throw new FlightDataError('Flightradar24 did not accept the API key. Check it under Settings, Flight data.', 422);
    if (res.status === 402 || (res.status === 403 && /credit/i.test(why))) throw new FlightDataError(`Flightradar24's credits have run out${why ? ` (${why})` : ''}. Top up on the FR24 API site or wait for the next month's credits.`, 429);
    if (res.status === 403) throw new FlightDataError(`Flightradar24 refused the request${why ? `: ${why}` : ''}. The plan may not include it.`, 422);
    if (res.status === 429) throw new FlightDataError(`Flightradar24's rate limit was reached${why ? ` (${why})` : ''}. Try again in a minute.`, 429);
    if (res.status === 400 || res.status === 422) throw new FlightDataError(`Flightradar24 refused the request${why ? `: ${why}` : ''}.`, 422);
    throw new FlightDataError(`Flightradar24 answered ${res.status}${why ? `: ${why}` : ''}.`);
  }

  /**
   * Flights (summary, light) for these registrations whose first_seen falls between two instants (unix seconds),
   * asked for in pieces of up to FR24_MAX_DAYS. Up to 15 registrations a request.
   */
  async summary(registrations: string[], begin: number, end: number): Promise<Fr24Summary[]> {
    const out: Fr24Summary[] = [];
    for (let a = begin; a < end;) {
      const b = Math.min(end, a + FR24_MAX_DAYS * 86400);
      const j = await this.call('/flight-summary/light', {
        registrations: registrations.slice(0, 15).join(','), flight_datetime_from: fr24Time(a), flight_datetime_to: fr24Time(b - 1), sort: 'asc', limit: '20000',
      });
      out.push(...(Array.isArray(j?.data) ? j.data : []).filter((x: any) => x && typeof x.fr24_id === 'string'));
      a = b;
    }
    const seen = new Set<string>();
    return out.filter((f) => !seen.has(f.fr24_id) && seen.add(f.fr24_id));
  }

  /** The flown path, as [unix time, latitude, longitude, altitude (m), true track, on ground]. 'none' when FR24 has none. */
  async track(fr24Id: string): Promise<{ status: 'ok'; path: TrackPoint[] } | { status: 'none' }> {
    let j: any;
    try { j = await this.call('/flight-tracks', { flight_id: fr24Id }); } catch (e) {
      if (e instanceof FlightDataError && /answered 404/.test(e.message)) return { status: 'none' };
      throw e;
    }
    const item = (Array.isArray(j) ? j : [j]).find((x: any) => x && (x.fr24_id === fr24Id || Array.isArray(x.tracks)));
    const pts = (Array.isArray(item?.tracks) ? item.tracks : []).map((p: any): TrackPoint | null => {
      const t = fr24Sec(p?.timestamp);
      if (t == null) return null;
      const alt = typeof p.alt === 'number' ? p.alt : null; // feet; the map expects metres, like OpenSky
      return [t, typeof p.lat === 'number' ? p.lat : null, typeof p.lon === 'number' ? p.lon : null, alt == null ? null : Math.round(alt * 0.3048), typeof p.track === 'number' ? p.track : null, alt === 0 && (p.gspeed ?? 0) < 40];
    }).filter((p: TrackPoint | null): p is TrackPoint => !!p).sort((a: TrackPoint, b: TrackPoint) => a[0] - b[0]);
    return pts.length ? { status: 'ok', path: pts } : { status: 'none' };
  }

  /** Credits used over a period ('24h', '7d', '30d' or '1y'), from FR24's usage report. Kept for the Settings page. */
  async usage(period = '30d'): Promise<Fr24Usage> {
    const j = await this.call('/usage', { period });
    const rows: any[] = Array.isArray(j?.data) ? j.data : [];
    const u: Fr24Usage = {
      credits: rows.reduce((n, r) => n + (Number(r?.credits) || 0), 0), requests: rows.reduce((n, r) => n + (Number(r?.request_count) || 0), 0),
      period, at: new Date(this.now()).toISOString(),
    };
    this.store.setKv('fr24.usage', JSON.stringify(u));
    return u;
  }

  /** The last usage report fetched, or blanks. */
  lastUsage(): Fr24Usage {
    try { const u = JSON.parse(this.store.kv('fr24.usage') || '{}'); return { credits: u.credits ?? null, requests: u.requests ?? null, period: u.period ?? '30d', at: u.at ?? '' }; } catch { return { credits: null, requests: null, period: '30d', at: '' }; }
  }

  /** Usage, refreshed now if possible; a failure keeps the last report (never fails the caller). */
  async freshUsage(): Promise<Fr24Usage> { try { return await this.usage(); } catch { return this.lastUsage(); } }

  /** Registration and type for a hex code, via hexdb.io (FR24 searches by registration). */
  private async regFor(hex: string): Promise<{ registration: string; type: string }> {
    const res = await fetchWithReason(this.fetch, `${HEXDB_URL}/api/v1/aircraft/${hex}`, {}, 'hexdb.io');
    const j: any = res.ok ? await res.json().catch(() => ({})) : {};
    const registration = String(j.Registration ?? '');
    if (!registration) throw new FlightDataError(`No registration is known for hex code ${hex.toUpperCase()}. Enter the registration instead.`, 404);
    return { registration: registration.toUpperCase(), type: String(j.Type ?? '') };
  }

  /** The Settings test box: flights over a period of server-local days, inclusive, oldest first. Same shape as OpenSky's. */
  async flightsBetween(input: string, from: string, to: string = from): Promise<Lookup> {
    if (!isDay(from)) throw new FlightDataError('Choose a date.', 400);
    if (!to) to = from;
    if (!isDay(to)) throw new FlightDataError('Choose an end date.', 400);
    if (to < from) throw new FlightDataError('The end date is before the start date.', 400);
    if (daysBetween(from, to) > MAX_DAYS) throw new FlightDataError(`Choose a period of up to ${MAX_DAYS} days.`, 400);
    let a: ReturnType<typeof parseAircraft>;
    try { a = parseAircraft(input); } catch (e) { throw new FlightDataError((e as Error).message, 400); }
    this.key(); // fail on a missing key before anything else
    const info = 'hex' in a ? await this.regFor(a.hex) : { registration: a.registration, type: '' };
    const rows = await this.summary([info.registration], dayBounds(from).begin, dayBounds(to).end);
    const flights = rows.map((r): OpenSkyFlight & { exact: boolean } => {
      const off = fr24Sec(r.datetime_takeoff), on = fr24Sec(r.datetime_landed);
      const first = off ?? fr24Sec(r.first_seen) ?? 0, last = on ?? fr24Sec(r.last_seen) ?? first;
      const x = new Date(first * 1000), y = new Date(last * 1000);
      return {
        callsign: String(r.callsign ?? r.flight ?? '').trim(), from: String(r.orig_icao ?? ''), to: String(r.dest_icao_actual || r.dest_icao || ''),
        firstSeen: x.toISOString(), lastSeen: y.toISOString(), departLocal: localTime(x), arriveLocal: localTime(y), departDate: localDay(x), arriveDate: localDay(y),
        minutes: Math.max(0, Math.round((last - first) / 60)), exact: off != null && on != null,
      };
    }).sort((p, q) => p.firstSeen.localeCompare(q.firstSeen));
    const hex = String(rows.find((r) => r.hex)?.hex ?? ('hex' in a ? a.hex : '')).toLowerCase();
    const type = info.type || String(rows.find((r) => r.type)?.type ?? '');
    const usage = await this.freshUsage();
    return {
      icao24: hex, registration: info.registration, type, from, to, date: from, flights,
      credits: { remaining: null, at: usage.at, used: null, retryAt: '' }, source: 'fr24', usage,
    };
  }
}
