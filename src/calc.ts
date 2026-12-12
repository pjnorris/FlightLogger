/*
 * Pure calculation module. Shared by the server, the tests and the browser (served at /calc.js).
 * Money is integer pence. Tacho readings are integer tenths of an hour. No floats in the ledger.
 */

export interface Settings {
  ratePence: number;
  landingPence: number;
  home: string;
}

/** The capacities a flight can be logged under, and their names. */
export const CAPACITIES: Record<string, string> = { pic: 'PIC', dualReceived: 'Dual received', dualGiven: 'Dual given (instructing)', sic: 'SIC', p1us: 'PIC under supervision' };

export interface Flight {
  id: string;
  date: string; // YYYY-MM-DD
  from: string;
  to: string;
  off: string; // HH:MM or ''
  on: string;
  takeoff: string;
  land: string;
  tachoStart: number | null; // tenths
  tachoEnd: number | null; // tenths
  /** Number of landings at the home airfield that carry a landing fee. */
  landings: number;
  paidOn: string; // YYYY-MM-DD or ''
  paidPence: number | null;
  /** Rates in force when the flight was logged. Absent means use the current settings. */
  ratePence?: number;
  landingPence?: number;
  planeId?: string;
  userId?: string;
  /** 'maintenance' flights (test flights, engine runs) use the tacho but are never charged to anyone. */
  kind?: 'flight' | 'maintenance';
  notes?: string;
  /** Number of passengers (not counting the pilot). */
  passengers?: number;
  /** What the pilot was flying as: pic (default), dualReceived, dualGiven, sic or p1us. */
  capacity?: string;
  /** Names of passengers 2, 3 and 4 (the pilot is person 1). Only the pilot and administrators see them. */
  crew?: string[];
  /** Take-offs and landings for the pilot's own logbook (not the landing fees above). Absent means 1 day take-off and 1 day landing. */
  dayTakeoffs?: number;
  dayLandings?: number;
  nightTakeoffs?: number;
  nightLandings?: number;
}

export const isMaintenance = (f: { kind?: string }) => f.kind === 'maintenance';

export interface Derived {
  block: number | null;
  air: number | null;
  t10: number;
  costPence: number;
  landingPence: number;
  chargePence: number;
}

export type Status = 'settled' | 'owing' | 'credit';

export interface LedgerRow {
  f: Flight;
  d: Derived;
  bfPence: number;
  paidPence: number;
  totalPence: number;
  balPence: number;
  carried: boolean;
  status: Status;
}

export interface Totals {
  n: number;
  block: number;
  air: number;
  t10: number;
  costPence: number;
  landingPence: number;
  chargePence: number;
  paidPence: number;
  outstandingPence: number;
}

export function minutes(t: string | null | undefined): number | null {
  if (!t) return null;
  const p = t.split(':');
  const h = Number(p[0]);
  const m = Number(p[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

/** Minutes from a to b, wrapping past midnight. */
export function span(a: string, b: string): number | null {
  const x = minutes(a);
  const y = minutes(b);
  if (x == null || y == null) return null;
  let d = y - x;
  if (d < 0) d += 1440;
  return d;
}

export function hhmm(m: number | null): string {
  if (m == null) return '–';
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

/** "1298.1" -> 12981. Returns null for blank or invalid input. */
export function parseTenths(v: string | number | null | undefined): number | null {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 10) : null;
}

export function fmtTenths(t10: number | null): string {
  if (t10 == null) return '–';
  const neg = t10 < 0;
  const a = Math.abs(t10);
  return (neg ? '-' : '') + Math.floor(a / 10) + '.' + (a % 10);
}

/** "24.50" -> 2450. Returns null for blank or invalid input. */
export function parsePence(v: string | number | null | undefined): number | null {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function fmtMoney(pence: number): string {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100);
}

export function fmtDate(iso: string): string {
  if (!iso) return '–';
  const p = iso.split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso;
}

/**
 * Checks the times against each other (midnight-safe). Take off must be strictly after off blocks and
 * landing strictly before on blocks, and each must fall inside the block period.
 * Returns '' when fine, else a message.
 */
export function timeProblem(f: { off: string; on: string; takeoff: string; land: string }): string {
  const blk = f.off && f.on ? span(f.off, f.on) : null;
  const limit = blk ?? 720; // with one end missing, assume a flight is under 12 hours
  if (f.off && f.takeoff) {
    const t = span(f.off, f.takeoff);
    if (t != null && (t === 0 || t >= limit)) return 'Take off must be after off blocks' + (blk != null ? ' and before on blocks.' : '.');
  }
  if (f.land && f.on) {
    const l = span(f.land, f.on);
    if (l != null && (l === 0 || l >= limit)) return 'Landing must be before on blocks' + (blk != null ? ' and after off blocks.' : '.');
  }
  return '';
}

export function sortFlights<T extends { date: string; off: string }>(list: T[]): T[] {
  return list.slice().sort((a, b) => a.date.localeCompare(b.date) || a.off.localeCompare(b.off));
}

export function derive(f: Flight, s: Settings): Derived {
  const t10 =
    f.tachoStart == null || f.tachoEnd == null ? 0 : Math.max(0, f.tachoEnd - f.tachoStart);
  // rate (pence/hour) x tenths / 10, rounded to the nearest penny
  const free = isMaintenance(f);
  const costPence = free ? 0 : Math.round(((f.ratePence ?? s.ratePence) * t10) / 10);
  const landingPence = free ? 0 : Math.max(0, f.landings) * (f.landingPence ?? s.landingPence);
  return {
    block: span(f.off, f.on),
    air: span(f.takeoff, f.land),
    t10,
    costPence,
    landingPence,
    chargePence: costPence + landingPence,
  };
}

export function buildLedger(flights: Flight[], s: Settings): { rows: LedgerRow[]; totals: Totals } {
  const rows: LedgerRow[] = [];
  const list = sortFlights(flights.filter((f) => !isMaintenance(f))); // maintenance flights are in nobody's ledger
  const totals: Totals = {
    n: 0, block: 0, air: 0, t10: 0, costPence: 0, landingPence: 0, chargePence: 0, paidPence: 0, outstandingPence: 0,
  };
  let bf = 0;
  list.forEach((f, i) => {
    const d = derive(f, s);
    const paid = f.paidPence ?? 0;
    const total = bf + d.chargePence;
    const bal = total - paid;
    // A positive balance that rolls into the next row's brought forward is settled there.
    const carried = bal > 0 && i < list.length - 1;
    const status: Status = carried ? 'settled' : bal > 0 ? 'owing' : bal < 0 ? 'credit' : 'settled';
    rows.push({ f, d, bfPence: bf, paidPence: paid, totalPence: total, balPence: bal, carried, status });
    totals.n++;
    totals.block += d.block ?? 0;
    totals.air += d.air ?? 0;
    totals.t10 += d.t10;
    totals.costPence += d.costPence;
    totals.landingPence += d.landingPence;
    totals.chargePence += d.chargePence;
    totals.paidPence += paid;
    bf = bal;
  });
  totals.outstandingPence = totals.chargePence - totals.paidPence;
  return { rows, totals };
}

export interface TachoGap {
  planeId: string;
  /** Tacho (tenths) where the earlier flight ended and where the later one started. */
  fromT10: number;
  toT10: number;
  before: Flight;
  after: Flight;
}

/**
 * Stretches of tacho time on an aircraft that no entry accounts for: a flight starts higher than the
 * highest tacho end so far. Flights without both tacho readings are ignored.
 */
export function tachoGaps(flights: Flight[]): TachoGap[] {
  const byPlane = new Map<string, Flight[]>();
  for (const f of flights) {
    if (!f.planeId || f.tachoStart == null || f.tachoEnd == null) continue;
    byPlane.set(f.planeId, [...(byPlane.get(f.planeId) ?? []), f]);
  }
  const gaps: TachoGap[] = [];
  for (const [planeId, list] of byPlane) {
    list.sort((a, b) => a.tachoStart! - b.tachoStart! || a.tachoEnd! - b.tachoEnd!);
    let prev = list[0]!;
    for (const f of list.slice(1)) {
      if (f.tachoStart! > prev.tachoEnd!) gaps.push({ planeId, fromT10: prev.tachoEnd!, toT10: f.tachoStart!, before: prev, after: f });
      if (f.tachoEnd! > prev.tachoEnd!) prev = f;
    }
  }
  return gaps.sort((a, b) => a.planeId.localeCompare(b.planeId) || a.fromT10 - b.fromT10);
}

/* ---------- UTC and UK local time ----------
 * Flight times are recorded in UTC, with the date being the UTC date. UK local time (GMT in winter, BST in summer) is shown beside them. */

/** Minutes that UK local time is ahead of UTC at the given instant (0 in winter, 60 in summer). */
export function londonOffsetMin(utcMs: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return Math.round((local - Math.floor(utcMs / 60000) * 60000) / 60000);
}

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const hm24 = (ms: number) => new Date(ms).toISOString().slice(11, 16);
const parts = (date: string, hhmm: string, addDays = 0) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = hhmm.split(':').map(Number) as [number, number];
  return Date.UTC(y, m - 1, d + addDays, h, mi);
};

/** A UK local date and HH:MM (plus whole days) as the UTC instant, "yyyy-MM-dd HH:mm". */
export function londonToUtc(date: string, hhmm: string, addDays = 0): string {
  const naive = parts(date, hhmm, addDays);
  const first = naive - londonOffsetMin(naive) * 60000;
  const utc = naive - londonOffsetMin(first) * 60000; // second pass, for times near a clock change
  return `${ymd(utc)} ${hm24(utc)}`;
}

/** What a UTC time is on UK clocks: the time, which zone, and whether it falls on the next or previous day. */
export function utcToLocal(date: string, hhmm: string, addDays = 0): { time: string; zone: 'GMT' | 'BST'; dayShift: number } {
  const utc = parts(date, hhmm, addDays);
  const off = londonOffsetMin(utc);
  const local = utc + off * 60000;
  const dayShift = Math.round((Date.parse(ymd(local)) - Date.parse(ymd(utc))) / 86400000);
  return { time: hm24(local), zone: off === 60 ? 'BST' : 'GMT', dayShift };
}

export interface FlightTimes { date: string; off: string; on: string; takeoff: string; land: string }

/**
 * Turns a flight's UK local date and times into UTC. The times run in the order off blocks, take off, landing, on blocks; one earlier than
 * the one before means it is past midnight. The date becomes the UTC date of the first time given (it moves back a day for 00:30 BST).
 */
export function localTimesToUtc<T extends FlightTimes>(f: T): T {
  const order = ['off', 'takeoff', 'land', 'on'] as const;
  let day = 0, prev = -1, newDate = '';
  const out: T = { ...f };
  for (const k of order) {
    const t = f[k];
    if (!t) continue;
    const mins = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    if (prev >= 0 && mins < prev) day++;
    prev = mins;
    const [d, hh] = londonToUtc(f.date, t, day).split(' ') as [string, string];
    if (!newDate) newDate = d;
    out[k] = hh as T[typeof k];
  }
  if (newDate) out.date = newDate;
  return out;
}

/* ---------- night hours ---------- */

/** Where each airfield is: ICAO -> [latitude, longitude] in degrees (public/airfield-pos.json). */
export type AirfieldPositions = Record<string, [number, number]>;

/** Night begins this many minutes after sunset and ends this many minutes before sunrise. */
export const NIGHT_MARGIN_MIN = 30;

/**
 * Sunrise and sunset at a place on a UTC date, in minutes from 00:00 UTC of that date (they can fall just outside 0 to 1440).
 * 'up' or 'down' when the sun does not set or rise that day. NOAA solar position method, good to about a minute at these latitudes.
 */
export function sunTimes(date: string, lat: number, lon: number): { rise: number; set: number } | 'up' | 'down' {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const jd = Date.UTC(y, m - 1, d) / 86400000 + 2440587.5 + 0.5; // noon UTC
  const T = (jd - 2451545) / 36525;
  const rad = Math.PI / 180;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * rad) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * rad) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * rad);
  const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(omega * rad);
  const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad));
  const yy = Math.tan((eps * rad) / 2) ** 2;
  const eq = 4 / rad * (yy * Math.sin(2 * L0 * rad) - 2 * e * Math.sin(M * rad) + 4 * e * yy * Math.sin(M * rad) * Math.cos(2 * L0 * rad)
    - 0.5 * yy * yy * Math.sin(4 * L0 * rad) - 1.25 * e * e * Math.sin(2 * M * rad));
  const cosH = (Math.cos(90.833 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl));
  if (cosH > 1) return 'down';
  if (cosH < -1) return 'up';
  const H = Math.acos(cosH) / rad;
  return { rise: 720 - 4 * (lon + H) - eq, set: 720 - 4 * (lon - H) - eq };
}

/**
 * Night minutes of a flight, measured over off blocks to on blocks (UTC): the time after sunset + 30 minutes or before
 * sunrise - 30 minutes at the destination airfield. Null when a time is missing or the airfield's position is not known.
 */
export function nightMinutes(f: { date: string; to: string; off: string; on: string }, pos: AirfieldPositions | null | undefined): number | null {
  const at = pos?.[String(f.to || '').toUpperCase()];
  const a = minutes(f.off), len = span(f.off, f.on);
  if (!at || a == null || len == null || !/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return null;
  const shift = (k: number) => new Date(Date.UTC(+f.date.slice(0, 4), +f.date.slice(5, 7) - 1, +f.date.slice(8, 10) + k)).toISOString().slice(0, 10);
  let light = 0;
  for (const k of [-1, 0, 1]) {
    const s = sunTimes(shift(k), at[0], at[1]);
    if (s === 'down') continue;
    const lo = k * 1440 + (s === 'up' ? 0 : s.rise - NIGHT_MARGIN_MIN);
    const hi = k * 1440 + (s === 'up' ? 1440 : s.set + NIGHT_MARGIN_MIN);
    light += Math.max(0, Math.min(a + len, hi) - Math.max(a, lo));
  }
  return Math.max(0, Math.round(len - light));
}
