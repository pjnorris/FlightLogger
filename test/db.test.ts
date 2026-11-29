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
  assert.equal(plane.registration, 'G-ABCD');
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
