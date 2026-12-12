import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { buildLedger, type Flight } from '../src/calc.ts';
import { parseFlight } from '../src/validate.ts';

const body = { date: '2026-09-01', from: 'EGLK', to: 'EGLK', tachoStart: 0, tachoEnd: 10, landings: 1 };

function setup() {
  const st = new Store(':memory:');
  const plane = st.listPlanes()[0]!;
  return { st, plane };
}

test('migration creates the default aircraft from the old global settings', () => {
  const { plane } = setup();
  assert.equal(plane.registration, 'G-AAAA');
  assert.deepEqual([plane.ratePence, plane.landingPence, plane.home], [18000, 2400, 'EGLK']);
});

test('new flights are stamped with the aircraft rates; later rate changes leave them alone', () => {
  const { st, plane } = setup();
  st.insertFlight({ ...parseFlight(body), planeId: plane.id });
  st.updatePlane({ ...plane, ratePence: 20000, landingPence: 3000 });
  st.insertFlight({ ...parseFlight({ ...body, date: '2026-09-02' }), planeId: plane.id });
  const list = st.listFlights();
  assert.deepEqual(list.map((f) => [f.ratePence, f.landingPence]), [[18000, 2400], [20000, 3000]]);
  assert.deepEqual(buildLedger(list, st.planeRates(plane.id)).rows.map((r) => r.d.chargePence), [20400, 23000]);
});

test('editing a flight keeps its stamped rates unless the request carries new ones', () => {
  const { st, plane } = setup();
  const a = { ...parseFlight(body), planeId: plane.id };
  st.insertFlight(a);
  st.updatePlane({ ...plane, ratePence: 25000 });
  st.updateFlight({ ...a, tachoEnd: 20 } as Flight);
  assert.equal(st.getFlight(a.id)!.ratePence, 18000);
  assert.equal(st.getFlight(a.id)!.tachoEnd, 20);
});

test('bookings: overlap detection is half-open, so back-to-back slots are fine', () => {
  const { st, plane } = setup();
  const u = st.insertUser({ email: 'a@x.com', name: 'A', passwordHash: 'x', role: 'user', status: 'active' });
  st.saveBooking({ id: 'b1', planeId: plane.id, userId: u.id, start: '2026-09-01T09:00', end: '2026-09-01T11:00', notes: '' });
  assert.equal(st.bookingConflict(plane.id, '2026-09-01T11:00', '2026-09-01T12:00'), null);
  assert.equal(st.bookingConflict(plane.id, '2026-09-01T10:59', '2026-09-01T12:00')?.id, 'b1');
  assert.equal(st.bookingConflict(plane.id, '2026-09-01T09:00', '2026-09-01T11:00', 'b1'), null);
});

test('a plane with flights or bookings cannot be deleted; an unused one can', () => {
  const { st, plane } = setup();
  st.insertFlight({ ...parseFlight(body), planeId: plane.id });
  assert.equal(st.planeInUse(plane.id), true);
  const p2 = st.insertPlane({ registration: 'G-ABCD', description: '', ratePence: 1, landingPence: 1, home: 'EGLK', active: true });
  assert.equal(st.planeInUse(p2.id), false);
});

/** A database file as it was before invite-only accounts: every earlier migration applied, none of the newest. */
async function oldDatabase(): Promise<string> {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { MIGRATIONS } = await import('../src/db.ts');
  const path = join(mkdtempSync(join(tmpdir(), 'fl-mig-')), 'old.db');
  const old = new DatabaseSync(path);
  old.exec('PRAGMA foreign_keys = ON; CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY)');
  const before = 10; // everything before the invite-only users table (migration 11)
  for (let v = 0; v < before; v++) { old.exec(MIGRATIONS[v]!); old.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(v + 1); }
  const user = (id: string, email: string, status: string, role = 'user') =>
    old.prepare("INSERT INTO users (id, email, name, password_hash, role, status, created_at, instructor) VALUES (?,?,?,?,?,?,'2026-01-02T03:04:05.000Z',1)").run(id, email, 'Name ' + id, 'hash', role, status);
  user('a', 'admin@x.test', 'active', 'admin'); user('p', 'pat@x.test', 'active'); user('w', 'wait@x.test', 'pending_approval'); user('e', 'mail@x.test', 'pending_email'); user('d', 'gone@x.test', 'disabled');
  const planeId = (old.prepare('SELECT id FROM planes LIMIT 1').get() as { id: string }).id;
  old.prepare(`INSERT INTO flights (id, date, from_icao, to_icao, off_blocks, on_blocks, take_off, landing, tacho_start_t10, tacho_end_t10, landing_fee_applies, paid_on, created_at, updated_at, plane_id, user_id)
    VALUES ('f1','2026-05-01','EGLK','EGLK','10:00','11:00','10:05','10:55',100,110,1,'','x','x',?,'p')`).run(planeId);
  old.close();
  return path;
}

test('upgrading from self-registration: pending people become invited, everyone and their flights are kept', async () => {
  const path = await oldDatabase();
  const st = new Store(path);
  const byId = (id: string) => st.getUser(id)!;
  assert.deepEqual(['a', 'p', 'w', 'e', 'd'].map((id) => byId(id).status), ['active', 'active', 'invited', 'invited', 'disabled']);
  assert.equal(byId('p').instructor, true);
  assert.equal(byId('p').registeredAt, '2026-01-02T03:04:05.000Z');
  assert.equal(byId('w').registeredAt, null);
  assert.equal(byId('p').phone, '');
  assert.equal(st.listFlights().length, 1);
  assert.equal(st.listFlights()[0]!.userId, 'p');
  assert.equal(st.userInUse('p'), true);
  assert.deepEqual(st.db.prepare('PRAGMA foreign_key_check').all(), [], 'nothing points at a missing user');
  assert.equal((st.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys, 1, 'foreign keys are back on');
  st.close();
});

test('restoring a backup made before invite-only accounts keeps its people, pending ones as invited', async () => {
  const path = await oldDatabase();
  const st = new Store(':memory:');
  const info = st.restoreFrom(path);
  assert.equal(info.flights, 1);
  assert.deepEqual(['p', 'w', 'e', 'd'].map((id) => st.getUser(id)!.status), ['active', 'invited', 'invited', 'disabled']);
  assert.equal(st.listFlights()[0]!.userId, 'p');
  assert.deepEqual(st.db.prepare('PRAGMA foreign_key_check').all(), []);
});
