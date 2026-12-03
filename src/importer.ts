/* CSV import: accepts this app's own export, the sheet's CSV download, and the seed format. */
import { localTimesToUtc, parsePence, parseTenths, type Flight } from './calc.ts';

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export const norm = (h: string) => h.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
const ALIASES: Record<string, string> = {
  date: 'date', from: 'from', to: 'to',
  'off blocks': 'off', off: 'off', 'on blocks': 'on', on: 'on',
  'take off': 'takeoff', takeoff: 'takeoff', landing: 'land', land: 'land',
  start: 'start', 'tacho start': 'start', end: 'end', 'tacho end': 'end',
  'landing fee': 'fee', 'landing fee applies': 'fee', fee: 'fee', landings: 'fee', 'landings at home': 'fee',
  paid: 'paidOn', 'paid on': 'paidOn', 'paid date': 'paidOn',
  transferred: 'paid', 'amount transferred': 'paid', 'amount paid': 'paid',
  times: 'times', 'day take offs': 'dayTo', 'day landings': 'dayLd', 'night take offs': 'nightTo', 'night landings': 'nightLd',
  'hourly rate': 'rate', 'landing fee rate': 'landingRate', type: 'kind', notes: 'notes', aircraft: 'plane', pilot: 'pilot', passengers: 'passengers',
};

function dateOf(v: string): string | null {
  const t = v.trim();
  if (!t) return '';
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return t;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return null;
}
function timeOf(v: string): string | null {
  const t = v.trim();
  if (!t) return '';
  const m = t.match(/^(\d{1,2}):(\d{2})(:\d{2})?$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1]!.padStart(2, '0')}:${m[2]}`;
}

export type SyncFlight = Omit<Flight, 'id'>;

/** Identifies a flight for duplicate detection: date, route and off-blocks time. */
export const keyBase = (f: { date: string; from: string; to: string; off: string }) => `${f.date}|${f.from}|${f.to}|${f.off}`;

export interface ImportRow { line: number; flight?: SyncFlight; error?: string; plane?: string; pilot?: string }

export function importFlights(text: string, defaultHome = ''): { rows: ImportRow[]; problem?: string } {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], problem: 'The file has no data rows.' };
  const cols: Record<string, number> = {};
  table[0]!.forEach((h, i) => { const k = ALIASES[norm(h)]; if (k && !(k in cols)) cols[k] = i; });
  for (const need of ['date', 'from', 'to', 'start', 'end']) {
    if (!(need in cols)) return { rows: [], problem: `Missing a "${need}" column. Expected the app's export, the sheet's CSV, or the seed format.` };
  }
  const rows: ImportRow[] = [];
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const get = (k: string) => (k in cols ? (r[cols[k]!] ?? '').trim() : '');
    const date = dateOf(get('date'));
    const times = (['off', 'on', 'takeoff', 'land'] as const).map((k) => timeOf(get(k)));
    // The app's own export says its times are UTC. The sheet and other files hold UK local time, which is converted.
    const utc = /^utc$/i.test(get('times'));
    const start = parseTenths(get('start')), end = parseTenths(get('end'));
    const from = get('from').toUpperCase(), to = get('to').toUpperCase();
    const paidOn = dateOf(get('paidOn'));
    const paidRaw = get('paid').replace(/[£,\s]/g, '');
    const paid = paidRaw === '' ? null : parsePence(paidRaw);
    let error = '';
    if (!date) error = 'Date is missing or not DD/MM/YYYY or YYYY-MM-DD.';
    else if (!/^[A-Z0-9]{3,4}$/.test(from) || !/^[A-Z0-9]{3,4}$/.test(to)) error = 'From and To must be ICAO codes.';
    else if (times.some((t) => t === null)) error = 'A time is not HH:MM.';
    else if (start == null || end == null) error = 'Tacho start and end are required.';
    else if (end < start) error = 'Tacho end is below tacho start.';
    else if (paidOn === null) error = 'Paid date is not a date.';
    else if (paidRaw !== '' && (paid == null || paid < 0)) error = 'Transferred is not an amount.';
    if (error) { rows.push({ line, error }); return; }
    const t = utc || times.every((x) => !x)
      ? { date: date!, off: times[0]!, on: times[1]!, takeoff: times[2]!, land: times[3]! }
      : localTimesToUtc({ date: date!, off: times[0]!, on: times[1]!, takeoff: times[2]!, land: times[3]! });
    const count = (k: string) => Math.min(20, Math.max(0, Math.round(Number(get(k))) || 0));
    const feeRaw = get('fee').toLowerCase();
    // A number is the landing count; yes/true mean one landing; no column means one when it ends at the home airfield.
    const landings = 'fee' in cols ? (/^\d+$/.test(feeRaw) ? Math.min(20, Number(feeRaw)) : ['yes', 'true', 'y'].includes(feeRaw) ? 1 : 0) : (to === defaultHome ? 1 : 0);
    const kind = /^maint/i.test(get('kind')) ? 'maintenance' : 'flight';
    const rate = parsePence(get('rate').replace(/[£,\s]/g, '') || null), landingRate = parsePence(get('landingRate').replace(/[£,\s]/g, '') || null);
    rows.push({
      line, plane: get('plane'), pilot: get('pilot'),
      flight: {
        ...(rate != null ? { ratePence: rate } : {}), ...(landingRate != null ? { landingPence: landingRate } : {}),
        date: t.date, from, to, off: t.off, on: t.on, takeoff: t.takeoff, land: t.land,
        tachoStart: start, tachoEnd: end, landings: kind === 'maintenance' ? 0 : landings, paidOn: kind === 'maintenance' ? '' : paidOn ?? '', paidPence: kind === 'maintenance' ? null : paid,
        kind, notes: get('notes').slice(0, 300),
        passengers: Math.min(20, Math.max(0, Math.round(Number(get('passengers'))) || 0)),
        ...(['dayTo', 'dayLd', 'nightTo', 'nightLd'].some((k) => k in cols) ? {
          dayTakeoffs: count('dayTo'), dayLandings: count('dayLd'), nightTakeoffs: count('nightTo'), nightLandings: count('nightLd'),
        } : {}),
      },
    });
  });
  return { rows };
}
