/*
 * Pure calculation module. Shared by the server, the tests and the browser (served at /calc.js).
 * Money is integer pence. Tacho readings are integer tenths of an hour. No floats in the ledger.
 */

export interface Settings {
  ratePence: number;
  landingPence: number;
  home: string;
}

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
