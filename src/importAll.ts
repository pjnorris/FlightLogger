/* Reads a CSV, works out which of this app's exports it is, and imports it. */
import { randomUUID } from 'node:crypto';
import { fmtTenths, type Flight } from './calc.ts';
import { DETAIL_COLUMNS } from './csv.ts';
import type { Store } from './db.ts';
import { importFlights, keyBase, norm, parseCsv } from './importer.ts';
import { ValidationError, parsePlane } from './validate.ts';

/** A commit was refused because some rows have errors. */
export class ImportBlocked extends Error {
  errors: { line: number; error: string }[];
  constructor(errors: { line: number; error: string }[]) { super('Fix the rows with errors first, or remove them from the file.'); this.errors = errors; }
}

const canon = (p: object & { details?: Record<string, string> }) => JSON.stringify({ ...p, id: '', details: Object.fromEntries(Object.entries(p.details ?? {}).sort()) });

export type CsvKind = 'flights' | 'bookings' | 'aircraft' | 'settings';

export function detectCsv(text: string): CsvKind {
  const head = new Set((parseCsv(text)[0] ?? []).map(norm));
  if (head.size === 2 && head.has('setting') && head.has('value')) return 'settings';
  if (head.has('registration') && head.has('home airfield')) return 'aircraft';
  if (['start date', 'start time', 'end date', 'end time'].every((h) => head.has(h))) return 'bookings';
  return 'flights';
}

export interface ImportResult {
  kind: CsvKind;
  committed: boolean;
  noun: string;
  toAdd: number;
  toUpdate: number;
  duplicates: number;
  errors: { line: number; error: string }[];
  /** Every record in the file and what would happen to it. */
  items: ImportItem[];
  truncated: boolean;
}

export interface ImportItem { line: number; status: 'add' | 'update' | 'exists' | 'error'; title: string; detail: string }
const MAX_ITEMS = 500;
const fin = (items: ImportItem[]) => ({ items: items.sort((a, b) => a.line - b.line).slice(0, MAX_ITEMS), truncated: items.length > MAX_ITEMS });
const dmy = (iso: string) => iso.split('-').reverse().join('/');

interface Chosen { planeId: string; userId: string }

const dateOf = (v: string) => {
  const t = v.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return t;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null;
};
const timeOf = (v: string) => {
  const m = v.trim().match(/^(\d{1,2}):(\d{2})(:\d{2})?$/);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1]!.padStart(2, '0')}:${m[2]}` : null;
};

/** Rows of a CSV as objects keyed by normalized header, with 1-based line numbers. */
function records(text: string): { line: number; get: (k: string) => string }[] {
  const t = parseCsv(text);
  const head = (t[0] ?? []).map(norm);
  return t.slice(1).map((r, i) => ({ line: i + 2, get: (k: string) => (r[head.indexOf(k)] ?? '').trim() }));
}

export function runImport(store: Store, text: string, chosen: Partial<Chosen>, commit: boolean): ImportResult {
  const kind = detectCsv(text);
  if (kind === 'settings') return importSettings(store, text, commit);
  if (kind === 'aircraft') return importAircraft(store, text, commit);
  if (kind === 'bookings') return importBookings(store, text, chosen, commit);
  return importFlightRows(store, text, chosen, commit);
}

/* ---------- flights ---------- */
function importFlightRows(store: Store, text: string, chosen: Partial<Chosen>, commit: boolean): ImportResult {
  const planes = store.listPlanes(), users = store.listUsers();
  const chosenPlane = planes.find((p) => p.id === chosen.planeId), chosenUser = users.find((u) => u.id === chosen.userId);
  const parsed = importFlights(text, chosenPlane?.home ?? '');
  if (parsed.problem) throw new ValidationError(parsed.problem);
  const errors = parsed.rows.filter((r) => r.error).map((r) => ({ line: r.line, error: r.error! }));
  const existing = new Set(store.listFlights().map((f) => `${f.planeId}|${f.userId}|${keyBase(f)}`));
  const toAdd: Flight[] = [];
  const items: ImportItem[] = errors.map((e) => ({ line: e.line, status: 'error', title: `Line ${e.line}`, detail: e.error }));
  let duplicates = 0;
  for (const r of parsed.rows) {
    if (!r.flight) continue;
    const title = `${dmy(r.flight.date)}  ${r.flight.from} → ${r.flight.to}  ${r.flight.off}–${r.flight.on}`;
    // The aircraft and pilot named in the file (this app's own export has them) win over the ones chosen on the page.
    const plane = r.plane ? planes.find((p) => p.registration.toLowerCase() === r.plane!.toLowerCase()) : chosenPlane;
    const pilot = r.pilot ? users.find((u) => u.name.toLowerCase() === r.pilot!.toLowerCase()) : chosenUser;
    if (!plane) { const error = r.plane ? `Unknown aircraft ${r.plane}.` : 'Choose the aircraft these flights belong to.'; errors.push({ line: r.line, error }); items.push({ line: r.line, status: 'error', title, detail: error }); continue; }
    if (!pilot) { const error = r.pilot ? `Unknown pilot ${r.pilot}.` : 'Choose the pilot these flights belong to.'; errors.push({ line: r.line, error }); items.push({ line: r.line, status: 'error', title, detail: error }); continue; }
    const who = `${plane.registration} · ${pilot.name} · tacho ${fmtTenths(r.flight.tachoStart)}–${fmtTenths(r.flight.tachoEnd)}`;
    const k = `${plane.id}|${pilot.id}|${keyBase(r.flight)}`;
    if (existing.has(k)) { duplicates++; items.push({ line: r.line, status: 'exists', title, detail: `${who}. Already in the app.` }); continue; }
    existing.add(k);
    items.push({ line: r.line, status: 'add', title, detail: who });
    toAdd.push({ ...r.flight, id: randomUUID(), planeId: plane.id, userId: pilot.id });
  }
  errors.sort((a, b) => a.line - b.line);
  if (commit) {
    if (errors.length) throw new ImportBlocked(errors);
    store.tx(() => toAdd.forEach((f) => store.insertFlight(f)));
  }
  return { kind: 'flights', committed: commit, noun: 'flights', toAdd: toAdd.length, toUpdate: 0, duplicates, errors, ...fin(items) };
}

/* ---------- bookings ---------- */
function importBookings(store: Store, text: string, chosen: Partial<Chosen>, commit: boolean): ImportResult {
  const planes = store.listPlanes(), users = store.listUsers();
  const fallback = users.find((u) => u.id === chosen.userId);
  const errors: { line: number; error: string }[] = [];
  const toAdd: { planeId: string; userId: string; start: string; end: string; notes: string; kind: 'booking' | 'maintenance'; instructorId: string | null }[] = [];
  const items: ImportItem[] = [];
  let duplicates = 0;
  const same = (a: { planeId: string; start: string; end: string; userId: string; kind: string }, b: typeof a) =>
    a.planeId === b.planeId && a.start === b.start && a.end === b.end && a.userId === b.userId && a.kind === b.kind;
  const have = store.listBookings('0000-01-01T00:00', '9999-12-31T23:59');
  for (const r of records(text)) {
    const sd = dateOf(r.get('start date')), ed = dateOf(r.get('end date')), st = timeOf(r.get('start time')), et = timeOf(r.get('end time'));
    const plane = planes.find((p) => p.registration.toLowerCase() === r.get('aircraft').toLowerCase());
    const pilotName = r.get('pilot');
    const pilot = pilotName ? users.find((u) => u.name.toLowerCase() === pilotName.toLowerCase()) : fallback;
    const instName = r.get('instructor');
    const inst = instName ? users.find((u) => u.name.toLowerCase() === instName.toLowerCase()) : null;
    const kind = /^maint/i.test(r.get('type')) ? 'maintenance' as const : 'booking' as const;
    let error = '';
    if (!sd || !ed || !st || !et) error = 'The dates must be DD/MM/YYYY and the times HH:MM.';
    else if (!plane) error = `Unknown aircraft ${r.get('aircraft') || '(blank)'}.`;
    else if (!pilot) error = pilotName ? `Unknown pilot ${pilotName}.` : 'Choose the pilot these bookings belong to.';
    else if (instName && !inst) error = `Unknown instructor ${instName}.`;
    else if (`${ed}T${et}` <= `${sd}T${st}`) error = 'The booking must end after it starts.';
    const title = `${r.get('start date')}  ${r.get('start time')}–${r.get('end time')}${ed !== sd ? ' (to ' + r.get('end date') + ')' : ''}  ${r.get('aircraft')}`;
    const who = `${pilotName || fallback?.name || ''} · ${kind === 'maintenance' ? 'Maintenance' : 'Booking'}${r.get('notes') ? ' · ' + r.get('notes') : ''}`;
    if (error) { errors.push({ line: r.line, error }); items.push({ line: r.line, status: 'error', title, detail: error }); continue; }
    const b = { planeId: plane!.id, userId: pilot!.id, start: `${sd}T${st}`, end: `${ed}T${et}`, notes: r.get('notes').slice(0, 500), kind, instructorId: inst?.id ?? null };
    if (have.some((x) => same(x, b)) || toAdd.some((x) => same(x, b))) { duplicates++; items.push({ line: r.line, status: 'exists', title, detail: `${who}. Already in the calendar.` }); continue; }
    const clash = have.find((x) => x.planeId === b.planeId && x.start < b.end && x.end > b.start) ?? toAdd.find((x) => x.planeId === b.planeId && x.start < b.end && x.end > b.start);
    if (clash) { const error = `${plane!.registration} is already booked ${clash.start.replace('T', ' ')} to ${clash.end.replace('T', ' ')}.`; errors.push({ line: r.line, error }); items.push({ line: r.line, status: 'error', title, detail: error }); continue; }
    items.push({ line: r.line, status: 'add', title, detail: who });
    toAdd.push(b);
  }
  if (commit) {
    if (errors.length) throw new ImportBlocked(errors);
    store.tx(() => toAdd.forEach((b) => store.saveBooking({ id: randomUUID(), ...b })));
  }
  return { kind: 'bookings', committed: commit, noun: 'bookings', toAdd: toAdd.length, toUpdate: 0, duplicates, errors, ...fin(items) };
}

/* ---------- aircraft ---------- */
function importAircraft(store: Store, text: string, commit: boolean): ImportResult {
  const errors: { line: number; error: string }[] = [];
  const planes = store.listPlanes();
  const items: ImportItem[] = [];
  const todo: { line: number; existingId: string | null; body: ReturnType<typeof parsePlane>; service: { tachoT10: number; doneOn: string } | null; unchanged: boolean }[] = [];
  const seen = new Set<string>();
  const yes = (v: string) => /^(y|yes|true|1)$/i.test(v);
  const money = (v: string) => Math.round(Number(v.replace(/[£,\s]/g, '')) * 100);
  for (const r of records(text)) {
    try {
      const reg = r.get('registration').toUpperCase();
      if (seen.has(reg)) throw new ValidationError(`${reg} appears twice.`);
      seen.add(reg);
      const details: Record<string, string> = {};
      for (const [key, label] of DETAIL_COLUMNS) {
        let v = r.get(norm(label));
        if (/Expiry$/.test(key) && v) { const d = dateOf(v); if (!d) throw new ValidationError(`${label} is not a date.`); v = d; }
        if (v) details[key] = v;
      }
      const rate = money(r.get('hourly rate')), landing = money(r.get('landing fee'));
      if (!Number.isFinite(rate) || !Number.isFinite(landing)) throw new ValidationError('The hourly rate and landing fee must be amounts.');
      const interval = Math.round(Number(r.get('service interval (h)') || '50') * 10);
      const body = parsePlane({ registration: reg, description: r.get('description'), ratePence: rate, landingPence: landing, home: r.get('home airfield'), active: !/^(n|no|false|0)$/i.test(r.get('active')), isDefault: yes(r.get('default')), serviceIntervalT10: interval, details });
      const lastDate = dateOf(r.get('last service date')), lastTacho = r.get('last service tacho');
      const service = lastDate && lastTacho !== '' && Number.isFinite(Number(lastTacho)) ? { tachoT10: Math.round(Number(lastTacho) * 10), doneOn: lastDate } : null;
      const old = planes.find((p) => p.registration.toLowerCase() === reg.toLowerCase());
      const newService = !!service && !!old && !store.listServices().some((s) => s.planeId === old.id && s.tachoT10 === service.tachoT10);
      const unchanged = !!old && !newService && canon(old) === canon({ ...old, ...body });
      todo.push({ line: r.line, existingId: old?.id ?? null, body, service, unchanged });
      const title = `${body.registration}${body.description ? ' – ' + body.description : ''}`;
      if (!old) items.push({ line: r.line, status: 'add', title, detail: `New aircraft · home ${body.home} · £${(body.ratePence / 100).toFixed(2)}/h` });
      else if (unchanged) items.push({ line: r.line, status: 'exists', title, detail: 'Already in the app with the same details.' });
      else {
        const diffs: string[] = [];
        const cmp = (label: string, a: unknown, b: unknown) => { if (String(a) !== String(b)) diffs.push(`${label}: ${a === '' || a == null ? 'blank' : a} → ${b === '' || b == null ? 'blank' : b}`); };
        cmp('description', old.description, body.description); cmp('home', old.home, body.home);
        cmp('active', old.active ? 'yes' : 'no', body.active ? 'yes' : 'no'); cmp('default', old.isDefault ? 'yes' : 'no', body.isDefault ? 'yes' : 'no');
        cmp('hourly rate', (old.ratePence / 100).toFixed(2), (body.ratePence / 100).toFixed(2)); cmp('landing fee', (old.landingPence / 100).toFixed(2), (body.landingPence / 100).toFixed(2));
        cmp('service interval', old.serviceIntervalT10 / 10, body.serviceIntervalT10 / 10);
        for (const [k, label] of DETAIL_COLUMNS) cmp(label.toLowerCase(), old.details[k] ?? '', body.details[k] ?? '');
        if (newService) diffs.push(`adds a service record at ${fmtTenths(service!.tachoT10)} (${dmy(service!.doneOn)})`);
        items.push({ line: r.line, status: 'update', title, detail: diffs.join('; ') || 'Details differ.' });
      }
    } catch (e) {
      if (e instanceof ValidationError) { errors.push({ line: r.line, error: e.message }); items.push({ line: r.line, status: 'error', title: r.get('registration') || `Line ${r.line}`, detail: e.message }); } else throw e;
    }
  }
  const add = todo.filter((t) => !t.existingId), upd = todo.filter((t) => t.existingId && !t.unchanged);
  if (commit) {
    if (errors.length) throw new ImportBlocked(errors);
    store.tx(() => {
      for (const t of todo) {
        const id = t.existingId ?? store.insertPlane({ ...t.body, isDefault: false }).id;
        if (t.existingId) { const old = store.getPlane(id)!; store.updatePlane({ ...old, ...t.body, id }); }
        if (t.body.isDefault) store.setDefaultPlane(id);
        if (t.service && !store.listServices().some((s) => s.planeId === id && s.tachoT10 === t.service!.tachoT10)) store.insertService({ planeId: id, ...t.service, notes: 'Imported' });
      }
    });
  }
  return { kind: 'aircraft', committed: commit, noun: 'aircraft', toAdd: add.length, toUpdate: upd.length, duplicates: todo.length - add.length - upd.length, errors, ...fin(items) };
}

/* ---------- settings ---------- */
interface Spec { label: string; get: (s: Store) => string; set: (s: Store, v: string) => void }
const yesNo = (v: string, label: string) => {
  if (/^(y|yes|true|1)$/i.test(v)) return true;
  if (/^(n|no|false|0)$/i.test(v)) return false;
  throw new ValidationError(`${label} must be Yes or No.`);
};
const whole = (v: string, label: string, min: number, max = Infinity) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ValidationError(`${label} must be a whole number${min ? ` from ${min}` : ''}${max < Infinity ? ` to ${max}` : ''}.`);
  return n;
};

/** The app's settings that an export can carry. Passwords and the encryption key are never included. */
const SETTINGS: Spec[] = [
  { label: 'Public address', get: (s) => s.kv('base_url') ?? '', set: (s, v) => {
    const url = v.replace(/\/+$/, '');
    if (url && !/^https?:\/\/[^\s/]+/.test(url)) throw new ValidationError('The public address must start with http:// or https://.');
    s.setKv('base_url', url);
  } },
  { label: 'Allow registration', get: (s) => (s.kv('allow_registration') !== '0' ? 'Yes' : 'No'), set: (s, v) => s.setKv('allow_registration', yesNo(v, 'Allow registration') ? '1' : '0') },
  { label: 'SMTP host', get: (s) => s.kv('smtp.host') ?? '', set: (s, v) => s.setKv('smtp.host', v) },
  { label: 'SMTP port', get: (s) => s.kv('smtp.port') ?? '', set: (s, v) => { if (v) whole(v, 'SMTP port', 1, 65535); s.setKv('smtp.port', v); } },
  { label: 'SMTP TLS from the start', get: (s) => (s.kv('smtp.secure') === '1' ? 'Yes' : 'No'), set: (s, v) => s.setKv('smtp.secure', yesNo(v, 'SMTP TLS from the start') ? '1' : '0') },
  { label: 'SMTP username', get: (s) => s.kv('smtp.user') ?? '', set: (s, v) => s.setKv('smtp.user', v) },
  { label: 'SMTP from address', get: (s) => s.kv('smtp.from') ?? '', set: (s, v) => s.setKv('smtp.from', v) },
];

export function currentSettings(store: Store): { setting: string; value: string }[] {
  return SETTINGS.map((s) => ({ setting: s.label, value: s.get(store) }));
}

/** What the setting would read as after applying the value, found by applying it inside a transaction that is always rolled back. */
function previewSetting(store: Store, spec: Spec, value: string): string {
  let after = '';
  try { store.tx(() => { spec.set(store, value); after = spec.get(store); throw new Rollback(); }); }
  catch (e) { if (!(e instanceof Rollback)) throw e; }
  return after;
}

function importSettings(store: Store, text: string, commit: boolean): ImportResult {
  const errors: { line: number; error: string }[] = [];
  const items: ImportItem[] = [];
  const todo: { spec: Spec; value: string }[] = [];
  let same = 0;
  for (const r of records(text)) {
    const name = r.get('setting'), value = r.get('value');
    const spec = SETTINGS.find((s) => norm(s.label) === norm(name));
    try {
      if (!spec) throw new ValidationError(`Unknown setting “${name}”.`);
      const now = spec.get(store), after = previewSetting(store, spec, value);
      if (after === now) { same++; items.push({ line: r.line, status: 'exists', title: spec.label, detail: `Already ${now || 'blank'}.` }); }
      else { todo.push({ spec, value }); items.push({ line: r.line, status: 'update', title: spec.label, detail: `${now || 'blank'} → ${after || 'blank'}` }); }
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      errors.push({ line: r.line, error: e.message });
      items.push({ line: r.line, status: 'error', title: name || `Line ${r.line}`, detail: e.message });
    }
  }
  if (commit) {
    if (errors.length) throw new ImportBlocked(errors);
    store.tx(() => todo.forEach((t) => t.spec.set(store, t.value)));
  }
  return { kind: 'settings', committed: commit, noun: 'settings', toAdd: 0, toUpdate: todo.length, duplicates: same, errors, ...fin(items) };
}

class Rollback extends Error {}
