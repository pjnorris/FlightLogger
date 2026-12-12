import { randomUUID } from 'node:crypto';
import { CAPACITIES, timeProblem, type Flight } from './calc.ts';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ICAO = /^[A-Z0-9]{3,4}$/;

export class ValidationError extends Error {}

const int = (v: unknown): number | null => (v == null || v === '' ? null : Number.isInteger(v) ? (v as number) : NaN);

/** `existing` is the saved flight when editing: its times are not re-checked if they are left unchanged. */
export function parseFlight(body: any, id?: string, existing?: Flight): Flight {
  if (!body || typeof body !== 'object') throw new ValidationError('Invalid flight.');
  const s = (k: string) => (typeof body[k] === 'string' ? body[k].trim() : '');
  const f: Flight = {
    id: id ?? randomUUID(),
    date: s('date'), from: s('from').toUpperCase(), to: s('to').toUpperCase(),
    off: s('off'), on: s('on'), takeoff: s('takeoff'), land: s('land'),
    tachoStart: int(body.tachoStart) as number | null, tachoEnd: int(body.tachoEnd) as number | null,
    landings: (int(body.landings) ?? 0) as number, paidOn: s('paidOn'), paidPence: int(body.paidPence) as number | null,
  };
  f.kind = body.kind === 'maintenance' ? 'maintenance' : 'flight';
  f.notes = s('notes').slice(0, 300);
  const pax = body.passengers == null || body.passengers === '' ? 0 : Number(body.passengers);
  if (!Number.isInteger(pax) || pax < 0 || pax > 20) throw new ValidationError('Passengers must be a whole number from 0 to 20.');
  f.passengers = pax;
  // Names of passengers 2, 3 and 4. Left as they were if a form does not send them. A named passenger counts as a passenger.
  if (Array.isArray(body.crew)) {
    // Slots 0 to 2 are passengers 2 to 4; slot 3 is the PIC's name when it differs from the account name.
    const names = body.crew.slice(0, 4).map((n: unknown) => (typeof n === 'string' ? n.trim().slice(0, 60) : ''));
    while (names.length && !names[names.length - 1]) names.pop();
    f.crew = names;
  } else f.crew = existing?.crew ?? [];
  f.capacity = typeof body.capacity === 'string' && body.capacity in CAPACITIES ? body.capacity : (existing?.capacity ?? 'pic');
  f.passengers = Math.max(f.passengers, (f.crew ?? []).slice(0, 3).filter(Boolean).length);
  // Take-offs and landings by day and night. Left as they were if a form does not send them; a new flight starts with one of each by day.
  const count = (k: 'dayTakeoffs' | 'dayLandings' | 'nightTakeoffs' | 'nightLandings', dflt: number) => {
    const v = body[k] == null || body[k] === '' ? (existing?.[k] ?? dflt) : Number(body[k]);
    if (!Number.isInteger(v) || v < 0 || v > 20) throw new ValidationError('Take-offs and landings must be whole numbers from 0 to 20.');
    f[k] = v;
  };
  count('dayTakeoffs', 1); count('dayLandings', 1); count('nightTakeoffs', 0); count('nightLandings', 0);
  if (typeof body.planeId === 'string' && body.planeId) f.planeId = body.planeId;
  if (typeof body.userId === 'string' && body.userId) f.userId = body.userId;
  const rate = int(body.ratePence), landing = int(body.landingPence);
  if (rate != null) { if (Number.isNaN(rate) || rate < 0) throw new ValidationError('Rate must be zero or more.'); f.ratePence = rate; }
  if (landing != null) { if (Number.isNaN(landing) || landing < 0) throw new ValidationError('Landing fee must be zero or more.'); f.landingPence = landing; }
  if (!DATE.test(f.date)) throw new ValidationError('Enter the flight date.');
  if (!ICAO.test(f.from) || !ICAO.test(f.to)) throw new ValidationError('Enter both airfields as ICAO codes.');
  for (const t of [f.off, f.on, f.takeoff, f.land]) if (t && !TIME.test(t)) throw new ValidationError('Times must be HH:MM.');
  const sameTimes = !!existing && existing.off === f.off && existing.on === f.on && existing.takeoff === f.takeoff && existing.land === f.land;
  const timesBad = sameTimes ? '' : timeProblem(f);
  if (timesBad) throw new ValidationError(timesBad);
  if (f.tachoStart == null || f.tachoEnd == null || Number.isNaN(f.tachoStart) || Number.isNaN(f.tachoEnd))
    throw new ValidationError('Enter the tacho start and end readings.');
  if (f.tachoEnd < f.tachoStart) throw new ValidationError('Tacho end is lower than tacho start.');
  if (!Number.isInteger(f.landings) || f.landings < 0 || f.landings > 20) throw new ValidationError('Landings must be a whole number from 0 to 20.');
  if (f.kind === 'maintenance') { f.landings = 0; f.paidOn = ''; f.paidPence = null; } // never charged or paid
  if (f.paidOn && !DATE.test(f.paidOn)) throw new ValidationError('Paid on must be a date.');
  if (f.paidPence != null && (Number.isNaN(f.paidPence) || f.paidPence < 0)) throw new ValidationError('Amount transferred must be zero or more.');
  return f;
}

/* ---------- accounts, aircraft, bookings ---------- */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function parseEmail(v: unknown): string {
  const e = str(v, 254).toLowerCase();
  if (!EMAIL.test(e)) throw new ValidationError('Enter a valid email address.');
  return e;
}
export function parseName(v: unknown): string {
  const n = str(v, 80);
  if (!n) throw new ValidationError('Enter a name.');
  return n;
}

/** A contact number: digits with an optional leading + and the usual spaces, dashes and brackets. */
export function parsePhone(v: unknown): string {
  const p = str(v, 30);
  if (!p) throw new ValidationError('Enter a contact number.');
  if (!/^\+?[\d\s().-]+$/.test(p) || p.replace(/\D/g, '').length < 7 || p.replace(/\D/g, '').length > 15) throw new ValidationError('Enter a valid contact number.');
  return p;
}
/** Pilot licence number: letters, digits and the usual separators, kept upper case. */
export function parseLicence(v: unknown): string {
  const l = str(v, 30).toUpperCase();
  if (!l) throw new ValidationError('Enter your pilot licence number.');
  if (!/^[A-Z0-9][A-Z0-9 ./-]{2,29}$/.test(l)) throw new ValidationError('Enter a valid pilot licence number.');
  return l;
}

/** Details recorded about an aircraft: key, label-free validation kind. */
export const PLANE_DETAILS: Record<string, 'text' | 'date' | 'number'> = {
  manufacturer: 'text', serial: 'text', year: 'number', engine: 'text', propeller: 'text', seats: 'number',
  typeCode: 'text', icao24: 'text', aircraftClass: 'text', aircraftMake: 'text', aircraftModel: 'text', engineType: 'text', fuel: 'text', fuelLitres: 'number', mtowKg: 'number', emptyKg: 'number', cruiseKt: 'number',
  insuranceExpiry: 'date', arcExpiry: 'date', notes: 'text',
};

function parseDetails(raw: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, kind] of Object.entries(PLANE_DETAILS)) {
    const v = str(raw?.[k], k === 'notes' ? 500 : 80);
    if (!v) continue;
    if (kind === 'date' && !DATE.test(v)) throw new ValidationError('Dates must be valid dates.');
    if (kind === 'number' && !(Number.isFinite(Number(v)) && Number(v) >= 0)) throw new ValidationError('Numbers like seats, weights and year must be zero or more.');
    if (k === 'icao24') {
      if (!/^[0-9a-f]{6}$/i.test(v)) throw new ValidationError('The Mode S hex code is 6 characters, 0 to 9 and A to F, such as ABC123.');
      out[k] = v.toLowerCase();
      continue;
    }
    out[k] = v;
  }
  return out;
}

export function parseService(body: any): { tachoT10: number; doneOn: string; notes: string } {
  const t = int(body?.tachoT10);
  if (t == null || Number.isNaN(t) || t < 0) throw new ValidationError('Enter the tacho reading at the service.');
  const doneOn = str(body?.doneOn, 10);
  if (!DATE.test(doneOn)) throw new ValidationError('Enter the date of the service.');
  return { tachoT10: t, doneOn, notes: str(body?.notes, 300) };
}

export function parsePlane(body: any): { registration: string; description: string; ratePence: number; landingPence: number; home: string; active: boolean; bookable: boolean; details: Record<string, string>; serviceIntervalT10: number; isDefault: boolean } {
  const registration = str(body?.registration, 12).toUpperCase();
  if (!/^[A-Z0-9-]{2,12}$/.test(registration)) throw new ValidationError('Enter the aircraft registration.');
  const r = int(body?.ratePence), l = int(body?.landingPence);
  if (r == null || Number.isNaN(r) || r < 0 || l == null || Number.isNaN(l) || l < 0) throw new ValidationError('Rates must be zero or more.');
  const intervalIn = body?.serviceIntervalT10 == null || body.serviceIntervalT10 === '' ? 500 : int(body.serviceIntervalT10);
  if (intervalIn == null || Number.isNaN(intervalIn) || intervalIn < 10 || intervalIn > 5000) throw new ValidationError('Service interval must be between 1 and 500 hours.');
  const interval = intervalIn;
  const home = str(body?.home, 4).toUpperCase();
  if (!ICAO.test(home)) throw new ValidationError('Home airfield must be an ICAO code.');
  return { registration, description: str(body?.description, 120), ratePence: r, landingPence: l, home, active: body?.active !== false, bookable: body?.bookable !== false, details: parseDetails(body?.details), serviceIntervalT10: interval, isDefault: body?.isDefault === true && body?.active !== false };
}

export function parseMaintenance(body: any): { title: string; dueDate: string; dueTachoT10: number | null; notes: string } {
  const title = str(body?.title, 120);
  if (!title) throw new ValidationError('Enter what is due.');
  const dueDate = str(body?.dueDate, 10);
  if (dueDate && !DATE.test(dueDate)) throw new ValidationError('Due date must be a date.');
  const t = int(body?.dueTachoT10);
  if (t != null && (Number.isNaN(t) || t < 0)) throw new ValidationError('Due tacho must be zero or more.');
  if (!dueDate && t == null) throw new ValidationError('Enter a due date, a due tacho reading, or both.');
  return { title, dueDate, dueTachoT10: t, notes: str(body?.notes, 500) };
}

export function parseRange(body: any, what: string): { start: string; end: string } {
  const start = str(body?.start, 16), end = str(body?.end, 16);
  if (!DATETIME.test(start) || !DATETIME.test(end)) throw new ValidationError(`Enter a start and end for the ${what}.`);
  if (end <= start) throw new ValidationError(`The ${what} must end after it starts.`);
  return { start, end };
}

export function parseBooking(body: any): { planeId: string; userId: string; start: string; end: string; notes: string; kind: 'booking' | 'maintenance'; instructorId: string } {
  const planeId = str(body?.planeId, 40);
  if (!planeId) throw new ValidationError('Choose an aircraft.');
  return { planeId, userId: str(body?.userId, 60), ...parseRange(body, 'booking'), notes: str(body?.notes, 500), kind: body?.kind === 'maintenance' ? 'maintenance' : 'booking', instructorId: str(body?.instructorId, 60) };
}

/** What a piece of feedback is about. The labels are in public/js/feedback.js and must match. */
export const FEEDBACK_CATEGORIES = ['bug', 'idea', 'easier', 'confusing', 'praise', 'other'] as const;

export function parseFeedback(body: any): { category: string; message: string } {
  const category = str(body?.category, 20);
  if (!(FEEDBACK_CATEGORIES as readonly string[]).includes(category)) throw new ValidationError('Choose what your feedback is about.');
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (message.length < 3) throw new ValidationError('Write your feedback.');
  if (message.length > 2000) throw new ValidationError('Please keep feedback under 2000 characters.');
  return { category, message };
}

export const MAX_FEEDBACK_IMAGES = 3;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** The kind of picture from its first bytes, never from what the browser says. SVG is refused because it can carry script. */
export function imageType(b: Uint8Array): string | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (b.length > 12 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (b.length > 3 && at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (b.length > 6 && at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (b.length > 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** Screenshots sent as base64 in the JSON body: up to three, 4 MB each, PNG, JPEG, GIF or WebP. */
export function parseFeedbackImages(body: any): { name: string; mime: string; data: Uint8Array }[] {
  const list = body?.images;
  if (list == null) return [];
  if (!Array.isArray(list)) throw new ValidationError('The screenshots could not be read.');
  if (list.length > MAX_FEEDBACK_IMAGES) throw new ValidationError(`You can attach up to ${MAX_FEEDBACK_IMAGES} screenshots.`);
  return list.map((x: any) => {
    const name = (str(x?.name, 80).replace(/[^\w.\- ]+/g, '') || 'screenshot');
    const text = typeof x?.data === 'string' ? x.data : '';
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new ValidationError(`"${name}" could not be read as an image.`);
    const data = new Uint8Array(Buffer.from(text, 'base64'));
    if (data.byteLength > MAX_IMAGE_BYTES) throw new ValidationError(`"${name}" is larger than 4 MB. Use a smaller screenshot.`);
    const mime = imageType(data);
    if (!mime) throw new ValidationError(`"${name}" is not a PNG, JPEG, GIF or WebP image.`);
    return { name, mime, data };
  });
}
