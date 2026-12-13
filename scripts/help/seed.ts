/**
 * Builds a demonstration database full of invented data, for the Help screenshots and videos.
 * Nothing here is real: the registrations (G-ABCD, G-ABCE), the hex code (ABC123), the people and the flights are made up.
 *
 *   node scripts/help/seed.ts /path/to/demo.db [today=YYYY-MM-DD]
 *
 * Every account's password is "demo-password-1". The file is replaced if it exists.
 */
import { existsSync, rmSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Store } from '../../src/db.ts';
import { hashPassword, encrypt } from '../../src/auth.ts';
import { ensureSecret } from '../../src/bootstrap.ts';
import type { Flight } from '../../src/calc.ts';

const path = process.argv[2];
if (!path) { console.error('usage: node scripts/help/seed.ts <db file> [today]'); process.exit(1); }
const today = process.argv[3] ?? new Date().toISOString().slice(0, 10);
for (const ext of ['', '-wal', '-shm']) if (existsSync(path + ext)) rmSync(path + ext);

const store = new Store(path);
const secret = ensureSecret(store, process.env.APP_SECRET);
const PASSWORD = hashPassword('demo-password-1');
const id = () => randomUUID();
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const now = new Date(today + 'T09:00:00Z').toISOString();

/* ---------- people ---------- */
function person(email: string, name: string, role: 'admin' | 'user', extra: { instructor?: boolean; phone?: string; licence?: string; status?: 'active' | 'invited' | 'disabled' } = {}) {
  const u = store.insertUser({ email, name, passwordHash: PASSWORD, role, status: extra.status ?? 'active', instructor: extra.instructor });
  store.updateUser(u.id, { phone: extra.phone ?? '', licenceNumber: extra.licence ?? '', ...(extra.status === 'invited' ? { registeredAt: null, invitedAt: addDays(today, -2) + 'T10:00:00.000Z' } : { lastLogin: addDays(today, -1) + 'T18:30:00.000Z' }) });
  return store.getUser(u.id)!;
}
const alex = person('alex@example.com', 'Alex Morgan', 'admin', { phone: '07700 900001', licence: 'UK.FCL.PPL.00001' });
const sam = person('sam@example.com', 'Sam Taylor', 'user', { phone: '07700 900002', licence: 'UK.FCL.PPL.00002' });
const jo = person('jo@example.com', 'Jo Patel', 'user', { phone: '07700 900003', licence: 'UK.FCL.PPL.00003' });
const chris = person('chris@example.com', 'Chris Evans', 'user', { instructor: true, phone: '07700 900004', licence: 'UK.FCL.CPL.00004' });
person('robin@example.com', 'Robin Lee', 'user', { status: 'invited' });
person('former@example.com', 'Dana Former', 'user', { status: 'disabled' });

/* ---------- aircraft ---------- */
const [first] = store.listPlanes();
const abcd = { ...first!, registration: 'G-ABCD', description: 'Piper PA-28-161 Warrior II', ratePence: 18000, landingPence: 2400, home: 'EGLK', active: true, bookable: true,
  details: { icao24: 'abc123', typeCode: 'P28A', aircraftClass: 'Single-Engine Land', aircraftMake: 'Piper', aircraftModel: 'PA-28-161', engineType: 'Piston', serial: '28-0000001', arcExpiry: addDays(today, 140), insuranceExpiry: addDays(today, 200) },
  serviceIntervalT10: 500, isDefault: true };
store.updatePlane(abcd);
store.setDefaultPlane(abcd.id);
const abce = store.insertPlane({ registration: 'G-ABCE', description: 'Cessna 172S Skyhawk', ratePence: 19500, landingPence: 2400, home: 'EGLK', active: true, bookable: true,
  details: { typeCode: 'C172', aircraftClass: 'Single-Engine Land', aircraftMake: 'Cessna', aircraftModel: '172S', engineType: 'Piston' }, serviceIntervalT10: 500, isDefault: false });

/* ---------- flights ---------- */
const routes: [string, string][] = [['EGLK', 'EGLK'], ['EGLK', 'EGHH'], ['EGHH', 'EGLK'], ['EGLK', 'EGTF'], ['EGTF', 'EGLK'], ['EGLK', 'EGKA'], ['EGKA', 'EGLK'], ['EGLK', 'EGLK']];
const pilots = [sam, jo, chris, alex, sam, jo];
const hm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
let tacho = 24500; // tenths
let n = 0;
const flights: Flight[] = [];
for (let d = -95; d <= -2; d += 3 + (n % 3)) {
  const date = addDays(today, d);
  const pilot = pilots[n % pilots.length]!;
  const [from, to] = routes[n % routes.length]!;
  const start = 9 * 60 + ((n * 47) % 300);
  const block = 55 + ((n * 13) % 50);
  const t10 = Math.round(block / 6) - 1;
  if (n === 9) tacho += 12; // someone flew in between without logging it: shows on Missing tacho
  const f: Flight = {
    id: id(), date, from, to, off: hm(start), on: hm(start + block), takeoff: hm(start + 10), land: hm(start + block - 6),
    tachoStart: tacho, tachoEnd: tacho + t10, landings: to === 'EGLK' ? 1 : 0, paidOn: '', paidPence: null,
    ratePence: 18000, landingPence: 2400, planeId: abcd.id, userId: pilot.id, kind: 'flight', notes: '', passengers: n % 4 === 1 ? 1 : 0,
    capacity: pilot === chris ? 'pic' : n % 7 === 3 ? 'dualReceived' : 'pic', crew: n % 4 === 1 ? ['Pat Passenger'] : [],
  };
  tacho += t10;
  flights.push(f);
  n++;
}
// Payments: everyone pays a few days later, except the latest flights; one underpaid so a balance carries forward.
const byPilot = new Map<string, Flight[]>();
for (const f of flights) byPilot.set(f.userId!, [...(byPilot.get(f.userId!) ?? []), f]);
for (const list of byPilot.values()) {
  list.forEach((f, i) => {
    if (i === list.length - 1) return; // the latest one is still owing
    const cost = Math.round(f.ratePence! * (f.tachoEnd! - f.tachoStart!) / 10) + f.landings * f.landingPence!;
    f.paidOn = addDays(f.date, 2);
    f.paidPence = i === 1 ? Math.floor(cost / 1000) * 1000 : cost;
  });
}
// A maintenance flight (never charged).
flights.push({ id: id(), date: addDays(today, -40), from: 'EGLK', to: 'EGLK', off: '15:00', on: '15:20', takeoff: '15:05', land: '15:15', tachoStart: null, tachoEnd: null,
  landings: 0, paidOn: '', paidPence: null, planeId: abcd.id, userId: alex.id, kind: 'maintenance', notes: 'Check flight after the 50 hour check' });
// G-ABCE: a handful.
let t2 = 61200;
for (let i = 0; i < 6; i++) {
  const date = addDays(today, -80 + i * 13);
  const p = [jo, sam, chris][i % 3]!;
  flights.push({ id: id(), date, from: 'EGLK', to: i % 2 ? 'EGTF' : 'EGLK', off: '10:00', on: '11:10', takeoff: '10:10', land: '11:02', tachoStart: t2, tachoEnd: t2 + 11,
    landings: i % 2 ? 0 : 1, paidOn: addDays(date, 1), paidPence: Math.round(19500 * 1.1) + (i % 2 ? 0 : 2400), ratePence: 19500, landingPence: 2400, planeId: abce.id, userId: p.id, kind: 'flight' });
  t2 += 11;
}
for (const f of flights) store.insertFlight(f);

/* ---------- maintenance and services ---------- */
store.insertService({ planeId: abcd.id, tachoT10: 24350, doneOn: addDays(today, -110), notes: '50 hour check' });
store.saveMaintenance({ id: id(), planeId: abcd.id, title: '50 hour check', dueDate: '', dueTachoT10: 24850 + 30, notes: 'Book with the maintenance organisation', doneAt: null });
store.saveMaintenance({ id: id(), planeId: abcd.id, title: 'ELT battery', dueDate: addDays(today, 20), dueTachoT10: null, notes: '', doneAt: null });
store.saveMaintenance({ id: id(), planeId: abce.id, title: 'Annual check', dueDate: addDays(today, 75), dueTachoT10: null, notes: '', doneAt: null });

/* ---------- bookings ---------- */
const booking = (planeId: string, user: { id: string }, day: number, from: string, to: string, notes = '', extra: { kind?: 'booking' | 'maintenance'; instructorId?: string | null } = {}) =>
  store.saveBooking({ id: id(), planeId, userId: user.id, start: `${addDays(today, day)}T${from}`, end: `${addDays(today, day)}T${to}`, notes, kind: extra.kind ?? 'booking', instructorId: extra.instructorId ?? null });
booking(abcd.id, sam, 1, '09:00', '12:00', 'Local flying');
booking(abcd.id, jo, 1, '13:00', '16:00', 'Land away at Bournemouth');
booking(abcd.id, sam, 3, '10:00', '12:00', 'Lesson', { instructorId: chris.id });
booking(abcd.id, alex, 5, '08:00', '17:00', '50 hour check', { kind: 'maintenance' });
booking(abcd.id, jo, 7, '11:00', '15:00', '');
booking(abcd.id, chris, 9, '09:30', '11:30', 'Check ride');
booking(abcd.id, sam, 12, '14:00', '17:00', 'Fly to Shoreham');
booking(abce.id, jo, 2, '10:00', '13:00', '');
booking(abce.id, chris, 4, '09:00', '11:00', '');
booking(abcd.id, jo, -3, '10:00', '12:00', '');
store.saveBlock({ id: id(), planeId: abcd.id, start: `${addDays(today, 15)}T00:00`, end: `${addDays(today, 17)}T23:59`, reason: 'Avionics upgrade' });

/* ---------- notices ---------- */
const notice = (title: string, body: string, from: number, to: number | null, pinned = false) =>
  store.saveNotice({ id: id(), title, body, activeFrom: addDays(today, from), activeTo: to === null ? '' : addDays(today, to), pinned,
    createdBy: alex.id, createdByName: alex.name, createdAt: now, updatedByName: alex.name, updatedAt: now });
notice('Winter operations', '<p>Please allow extra time for the pre-flight in cold weather:</p><ul><li>Check for frost on the wings and tail, and clear it fully before flight.</li><li>Pre-heat is available from the club house: ask at the desk.</li><li>Use carburettor heat early on the descent.</li></ul><p>Thanks, Alex</p>', -10, 60, true);
notice('Christmas opening hours', '<p>The airfield is closed on <strong>25 and 26 December</strong>. The aircraft cannot be booked on those days.</p>', -3, 14);
notice('New fuel card', '<p>The new fuel card is in the aircraft documents bag. The old one has been cancelled.</p>', -20, null);
notice('Spring fly-out', '<p>Details to follow.</p>', 30, null);

/* ---------- defects ---------- */
const defect = (o: Partial<Parameters<Store['saveDefect']>[0]> & { title: string; severity: string; status: string }) => {
  const d = { id: id(), planeId: abcd.id, reportedBy: sam.id, reporterName: sam.name, reportedAt: `${addDays(today, -4)}T10:20`, description: '', category: 'other', phase: 'preflight',
    tachoT10: tacho, location: '', techlogRef: '', scheduledFor: '', deferredUntil: '', rectifiedAt: '', rectifiedBy: '', rectification: '', crsRef: '',
    createdAt: now, updatedAt: now, updatedByName: alex.name, ...o };
  store.saveDefect(d);
  return d;
};
const tyre = defect({ title: 'Nose wheel tyre worn', severity: 'restricted', status: 'acknowledged', category: 'gear', phase: 'preflight',
  description: '<p>Nose wheel tyre is worn on one side, tread nearly gone. Fine for now, but no grass strips until it is changed.</p>', techlogRef: 'TL-0142' });
store.addDefectComment({ id: id(), defectId: tyre.id, userId: alex.id, userName: alex.name, kind: 'status', body: 'Status changed from Reported to Acknowledged.', createdAt: addDays(today, -3) + 'T08:15:00.000Z' });
store.addDefectComment({ id: id(), defectId: tyre.id, userId: alex.id, userName: alex.name, kind: 'comment', body: 'Thanks Sam. A new tyre is on order; please avoid grass strips until it is fitted.', createdAt: addDays(today, -3) + 'T08:16:00.000Z' });
defect({ title: 'Map light does not work', severity: 'minor', status: 'reported', category: 'electrical', phase: 'postflight', reportedBy: jo.id, reporterName: jo.name, reportedAt: `${addDays(today, -1)}T17:05`,
  description: '<p>The map light over the left seat does not come on. Bulb or switch?</p>' });
defect({ title: 'Passenger seat belt frayed', severity: 'minor', status: 'deferred', category: 'cabin', deferredUntil: addDays(today, 30), reportedAt: `${addDays(today, -12)}T09:00`,
  description: '<p>Rear right seat belt webbing is frayed near the buckle.</p>' });
const radio = defect({ planeId: abce.id, title: 'COM 1 intermittent', severity: 'unserviceable', status: 'scheduled', category: 'avionics', phase: 'flight', reportedBy: jo.id, reporterName: jo.name,
  reportedAt: `${addDays(today, -2)}T11:40`, scheduledFor: addDays(today, 3), description: '<p>COM 1 drops out when transmitting. COM 2 works. Grounded until the radio is looked at.</p>' });
store.addDefectComment({ id: id(), defectId: radio.id, userId: alex.id, userName: alex.name, kind: 'status', body: `Status changed from Reported to Scheduled for repair, for ${addDays(today, 3).split('-').reverse().join('/')}.`, createdAt: addDays(today, -1) + 'T09:00:00.000Z' });
defect({ title: 'Oil leak at the rocker cover', severity: 'restricted', status: 'rectified', category: 'engine', reportedAt: `${addDays(today, -50)}T14:00`, rectifiedAt: `${addDays(today, -45)}T12:00`,
  rectifiedBy: 'Example Aero Maintenance', rectification: 'Rocker cover gasket replaced, ground run, no leaks.', crsRef: 'CRS-2026-118', description: '<p>Small oil leak at number 2 rocker cover.</p>' });

// Optional demonstration photos (made by scripts/help/capture.mjs): attached to the tyre defect.
const imgDir = process.env.DEMO_IMAGES;
if (imgDir) for (const name of ['tyre-1.png', 'tyre-2.png']) {
  const file = `${imgDir}/${name}`;
  if (existsSync(file)) store.addDefectImage(tyre.id, sam.id, { id: id(), name, mime: 'image/png', data: new Uint8Array(readFileSync(file)) });
}

/* ---------- feedback ---------- */
store.insertFeedback({ id: id(), userId: jo.id, userName: jo.name, category: 'idea', message: 'Could the calendar show sunset times?', createdAt: addDays(today, -6) + 'T19:12:00.000Z' });
store.insertFeedback({ id: id(), userId: sam.id, userName: sam.name, category: 'like', message: 'Booking from my phone is really quick now. Thanks!', createdAt: addDays(today, -15) + 'T08:40:00.000Z' });

/* ---------- flight data (Missing flights) ---------- */
store.setKv('flightdata.source', 'opensky');
store.setKv('opensky.client_id', 'demo-client');
store.setKv('opensky.client_secret', encrypt(secret, 'demo-secret'));
store.setKv('opensky.nightly', '1');
const sec = (date: string, t: string) => Date.parse(`${date}T${t}:00Z`) / 1000;
for (const f of flights.filter((x) => x.planeId === abcd.id && x.kind === 'flight' && x.date >= addDays(today, -30))) {
  store.upsertSkyFlight({ planeId: abcd.id, icao24: 'abc123', callsign: 'GABCD', firstSeen: sec(f.date, f.takeoff) - 120, lastSeen: sec(f.date, f.land) + 60, from: f.from, to: f.to, day: f.date, raw: {} });
}
// Two flights the tracker saw that nobody logged.
for (const [d, a, b, from, to] of [[-8, '14:05', '15:10', 'EGLK', 'EGTF'], [-8, '15:50', '16:45', 'EGTF', 'EGLK']] as const) {
  store.upsertSkyFlight({ planeId: abcd.id, icao24: 'abc123', callsign: 'GABCD', firstSeen: sec(addDays(today, d), a), lastSeen: sec(addDays(today, d), b), from, to, day: addDays(today, d), raw: {} });
}
for (let d = -30; d <= -1; d++) store.setSkyDay(abcd.id, addDays(today, d), 'abc123', 0, d < -2);
const run = store.startSkyRun('nightly', addDays(today, -30));
store.finishSkyRun(run, { days: 3, requests: 2, newFlights: 1, tracks: 1, error: '' });

/* ---------- settings ---------- */
store.setKv('base_url', 'https://flights.example.com');
store.setKv('about.creator', 'Alex Morgan');
store.setKv('about.bio', 'Private pilot and club member. Built this to replace the shared spreadsheet.');

console.log(`Demo database written to ${path} (today ${today}): ${flights.length} flights, password demo-password-1`);
