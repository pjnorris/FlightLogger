import type { Flight } from './calc.ts';
import type { SkyFlight, Store } from './db.ts';
import { OpenSkyError, type OpenSky } from './opensky.ts';

/**
 * Missing flights: every night, ask OpenSky what each active aircraft did and keep it, so each day costs credits once.
 *
 * Days are UTC days, like flight dates and OpenSky's own partitions (one request per aircraft per day, 30 credits
 * when measured). OpenSky processes a day's flights some hours after it ends, so a day synced soon after midnight
 * is not final: it is asked for again on later nights until a sync happens SETTLE_HOURS after the day ended. Days in
 * the last RECHECK_DAYS that were missed (the server was off) are caught up the same way.
 *
 * Tracks (the flown path) are fetched only for recent flights: OpenSky charges more the older a track is (about 34
 * credits a day old, 360 at five days) and refuses old ones outright.
 */
export const SETTLE_HOURS = 20;
export const RECHECK_DAYS = 7;
export const TRACK_MAX_AGE_HOURS = 48;
export const MAX_BACKFILL_DAYS = 62;
/** How far either side of a logged flight's times an OpenSky flight may fall and still count as that flight. */
export const MATCH_SLACK_MIN = 20;

const DAY = 86400;
const utcDay = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => utcDay(Date.parse(day + 'T00:00:00Z') / 1000 + n * DAY);

export interface Progress { phase: 'flights' | 'tracks'; plane: string; day: string; done: number; total: number }
export interface RunResult { days: number; requests: number; newFlights: number; tracks: number; error: string; cancelled: boolean }

export class SyncBusy extends Error {}
class Cancelled extends Error {}

export class FlightSync {
  private store: Store;
  private sky: OpenSky;
  private sleep: (ms: number) => Promise<void>;
  private log: (...a: unknown[]) => void;
  private current: Promise<RunResult> | null = null;
  private cancelRequested = false;
  progress: Progress | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(store: Store, sky: OpenSky, o: { sleep?: (ms: number) => Promise<void>; log?: (...a: unknown[]) => void } = {}) {
    this.store = store; this.sky = sky;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.log = o.log ?? console.log;
  }

  get running() { return !!this.current; }
  /** True from a cancel request until the run stops. */
  get cancelling() { return !!this.current && this.cancelRequested; }

  nightly(): boolean { return this.store.kv('opensky.nightly') !== '0'; }
  setNightly(on: boolean) { this.store.setKv('opensky.nightly', on ? '1' : '0'); }

  /**
   * Starts a sync in the background. Throws SyncBusy if one is already running. `from` applies to this run only:
   * it is never stored, so Sync now and the nightly sync always cover the last RECHECK_DAYS.
   */
  start(o: { trigger: 'schedule' | 'manual'; from?: string; now?: Date } = { trigger: 'manual' }): Promise<RunResult> {
    if (this.current) throw new SyncBusy('A sync is already running.');
    this.cancelRequested = false;
    const p = this.run(o).finally(() => { this.current = null; this.progress = null; this.cancelRequested = false; });
    this.current = p;
    return p;
  }

  /** Asks the running sync to stop before its next OpenSky request. Returns false when none is running. */
  cancel(): boolean {
    if (!this.current) return false;
    this.cancelRequested = true;
    return true;
  }

  /** The days to ask for, oldest first: a backfill from `from`, else the last RECHECK_DAYS. Both end yesterday (UTC). */
  static days(now: Date, from?: string): string[] {
    const yesterday = utcDay(Math.floor(now.getTime() / 1000) - DAY);
    let first = from || addDays(yesterday, -(RECHECK_DAYS - 1));
    if (first > yesterday) first = yesterday;
    const out: string[] = [];
    for (let d = first; d <= yesterday && out.length < MAX_BACKFILL_DAYS; d = addDays(d, 1)) out.push(d);
    return out;
  }

  /** Throws Cancelled if an admin asked the run to stop. Checked before every OpenSky request. */
  private checkCancel() { if (this.cancelRequested) throw new Cancelled(); }

  /**
   * One run. Any error stops it straight away (no further aircraft, days or tracks): what was stored before the
   * error is kept, and the error is recorded on the run so it shows on Settings, OpenSky.
   */
  private async run(o: { trigger: 'schedule' | 'manual'; from?: string; now?: Date }): Promise<RunResult> {
    const now = o.now ?? new Date();
    const runId = this.store.startSkyRun(o.trigger, o.from ?? '');
    const r: RunResult = { days: 0, requests: 0, newFlights: 0, tracks: 0, error: '', cancelled: false };
    let where = '';
    try {
      if (!this.sky.configured()) throw new OpenSkyError('OpenSky is not set up. Add the API keys under Settings, OpenSky.', 422);
      const days = FlightSync.days(now, o.from);
      const planes = this.store.listPlanes().filter((p) => p.active);
      let done = 0;
      const total = days.length * planes.length;
      for (const p of planes) {
        let icao24 = p.details.icao24 ?? '';
        if (!icao24) {
          where = `${p.registration}: `;
          this.checkCancel();
          icao24 = await this.sky.hexFor(p.registration);
          this.store.setPlaneIcao24(p.id, icao24);
        }
        for (const day of days) {
          this.progress = { phase: 'flights', plane: p.registration, day, done: done++, total };
          const known = this.store.skyDay(p.id, day);
          if (known?.settled && known.icao24 === icao24) continue; // final already: no credits spent
          where = `${p.registration} ${day}: `;
          this.checkCancel();
          const rows = await this.sky.dayRows(icao24, day);
          r.requests++; r.days++;
          for (const row of rows) {
            const first = Number(row.firstSeen), last = Number(row.lastSeen);
            if (!Number.isFinite(first) || !Number.isFinite(last)) continue;
            const isNew = this.store.upsertSkyFlight({
              planeId: p.id, icao24, callsign: String(row.callsign ?? '').trim(), firstSeen: first, lastSeen: last,
              from: String(row.estDepartureAirport ?? ''), to: String(row.estArrivalAirport ?? ''), day: utcDay(first), raw: row,
            });
            if (isNew) r.newFlights++;
          }
          const dayEnd = Date.parse(day + 'T00:00:00Z') + DAY * 1000;
          this.store.setSkyDay(p.id, day, icao24, rows.length, now.getTime() >= dayEnd + SETTLE_HOURS * 3600_000);
        }
      }
      where = '';
      this.store.mergeSkyDuplicates(); // tidies any flight stored twice before this was handled
      await this.fetchTracks(now, r, (w) => { where = w; });
    } catch (e) {
      if (e instanceof Cancelled) { r.cancelled = true; r.error = 'Cancelled by an administrator.'; }
      else r.error = where + (e as Error).message;
    } finally {
      try { this.store.mergeSkyDuplicates(); } catch { /* tidy-up only */ }
      this.store.finishSkyRun(runId, r);
      this.log(`OpenSky sync (${o.trigger}${o.from ? ', from ' + o.from : ''}): ${r.days} days asked for, ${r.newFlights} new flights, ${r.tracks} tracks${r.error ? '. ' + r.error : ''}`);
    }
    return r;
  }

  private async fetchTracks(now: Date, r: RunResult, at: (where: string) => void) {
    const pending = this.store.skyFlightsNeedingTracks();
    const nowSec = now.getTime() / 1000;
    let i = 0, asked = false;
    for (const f of pending) {
      const reg = this.store.getPlane(f.planeId)?.registration ?? '';
      this.progress = { phase: 'tracks', plane: reg, day: f.day, done: i++, total: pending.length };
      if (nowSec - f.lastSeen > TRACK_MAX_AGE_HOURS * 3600) { this.store.setSkyTrack(f.id, 'old'); continue; }
      if (asked) await this.sleep(1500); // OpenSky refuses tracks asked for in quick succession
      at(`Track for ${reg} ${f.day}: `);
      this.checkCancel();
      asked = true;
      // An error stops the run; the flight stays pending and is tried again next time while still recent.
      const t = await this.sky.track(f.icao24, Math.round((f.firstSeen + f.lastSeen) / 2));
      if (t.status === 'ok') {
        // OpenSky answers with the aircraft's flight at that moment; keep the points inside this flight (with a little margin).
        const path = t.path.filter((p) => p[0] >= f.firstSeen - 300 && p[0] <= f.lastSeen + 300);
        this.store.setSkyTrack(f.id, path.length ? 'ok' : 'none', path.length ? path : null);
        if (path.length) r.tracks++;
      } else this.store.setSkyTrack(f.id, t.status === 'none' ? 'none' : 'old');
    }
  }

  /** Runs every night just after local midnight (when switched on and set up). */
  scheduleNightly(nowFn: () => Date = () => new Date()) {
    clearTimeout(this.timer);
    const now = nowFn();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 30); // 00:00:30 local
    this.timer = setTimeout(async () => {
      try {
        if (this.nightly() && this.sky.configured() && !this.current) await this.start({ trigger: 'schedule' });
      } catch (e) { this.log('OpenSky nightly sync failed:', e); }
      this.scheduleNightly(nowFn);
    }, next.getTime() - now.getTime());
    this.timer.unref?.();
    return next;
  }
}

/* ---------- matching against the log ---------- */

const mins = (hhmm: string) => { const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/** A logged flight's airborne (else block) period in unix seconds, UTC; null when it has no times. */
export function loggedPeriod(f: Pick<Flight, 'date' | 'takeoff' | 'land' | 'off' | 'on'>): [number, number] | null {
  const a = mins(f.takeoff) ?? mins(f.off), b = mins(f.land) ?? mins(f.on);
  if (a == null || b == null) return null;
  const base = Date.parse(f.date + 'T00:00:00Z') / 1000;
  return [base + a * 60, base + (b < a ? b + 1440 : b) * 60];
}

/**
 * For each OpenSky flight, the logged flight it is (same aircraft, times overlapping within MATCH_SLACK_MIN), or
 * null when nobody logged it. A logged flight without times matches any OpenSky flight on its date. Several
 * OpenSky flights can match one entry: circuits with full-stop landings, for example, are one entry in the log.
 */
export function matchLogged(sky: Pick<SkyFlight, 'id' | 'planeId' | 'firstSeen' | 'lastSeen' | 'day'>[], logged: Pick<Flight, 'id' | 'planeId' | 'date' | 'takeoff' | 'land' | 'off' | 'on'>[]): Map<string, string | null> {
  const byPlane = new Map<string, typeof logged>();
  for (const f of logged) { if (!f.planeId) continue; const l = byPlane.get(f.planeId) ?? []; l.push(f); byPlane.set(f.planeId, l); }
  const slack = MATCH_SLACK_MIN * 60;
  const out = new Map<string, string | null>();
  for (const s of sky) {
    let hit: string | null = null;
    for (const f of byPlane.get(s.planeId) ?? []) {
      const p = loggedPeriod(f);
      if (p ? s.firstSeen - slack <= p[1] && p[0] <= s.lastSeen + slack : f.date === s.day) { hit = f.id; break; }
    }
    out.set(s.id, hit);
  }
  return out;
}
