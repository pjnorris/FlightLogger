import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, reportCsv } from '../src/reports.ts';
import type { Flight } from '../src/calc.ts';
import type { UserRec } from '../src/db.ts';

const rates = () => ({ ratePence: 18000, landingPence: 2400, home: 'EGLK' });
const user = (id: string, over: Partial<UserRec> = {}): UserRec => ({
  id, email: id + '@x.test', name: id.toUpperCase(), role: 'user', status: 'active', instructor: false, phone: '', licenceNumber: '',
  lastLogin: null, createdAt: '2026-01-01T00:00:00Z', invitedAt: null, registeredAt: null,
  passwordHash: '', inviteTokenHash: null, inviteTokenExpires: null, resetTokenHash: null, resetTokenExpires: null, ...over,
} as UserRec);
const flight = (id: string, userId: string, date: string, over: Partial<Flight> = {}): Flight => ({
  id, date, from: 'EGLK', to: 'EGLK', off: '10:00', on: '11:00', takeoff: '10:05', land: '10:55', tachoStart: 100, tachoEnd: 110,
  landings: 1, paidOn: '', paidPence: null, userId, planeId: 'p1', ...over,
});

const base = {
  users: [user('a'), user('b', { status: 'invited' }), user('c', { instructor: true, lastLogin: '2026-11-20T09:00:00Z' })],
  flights: [
    flight('f1', 'a', '2026-11-10', { paidPence: 20400 }),
    flight('f2', 'a', '2026-06-01', { tachoStart: 110, tachoEnd: 115 }),
    flight('f3', 'c', '2026-11-12'),
    flight('m1', 'c', '2026-11-13', { kind: 'maintenance' }),
  ],
  bookings: [], feedback: [{ userId: 'a' }, { userId: null }], rates, today: '2026-12-01',
};

test('per-user totals use tacho tenths and pence, and maintenance flights are ignored', () => {
  const r = buildReport({ ...base, period: 'all' });
  const a = r.users.find((u) => u.id === 'a')!;
  assert.equal(a.flights, 2);
  assert.equal(a.t10, 15);
  assert.equal(a.chargePence, 18000 + 2400 + 9000 + 2400);
  assert.equal(a.paidPence, 20400);
  assert.equal(a.outstandingPence, 11400);
  assert.equal(a.feedback, 1);
  assert.equal(r.users.find((u) => u.id === 'c')!.flights, 1); // the maintenance flight is not counted
  assert.equal(r.activity.flights, 3);
});

test('the period limits flights but a person\'s owing list covers everything', () => {
  const r = buildReport({ ...base, period: '30' });
  assert.equal(r.users.find((u) => u.id === 'a')!.flights, 1);
  assert.equal(r.activity.flights, 2);
  assert.equal(r.owing.find((o) => o.id === 'a')!.pence, 11400);
});

test('people counts, dormant list and months', () => {
  const r = buildReport({ ...base, period: 'all' });
  assert.deepEqual([r.people.total, r.people.active, r.people.invited, r.people.instructors], [3, 2, 1, 1]);
  assert.equal(r.people.neverSignedIn, 1); // a has never signed in, c has
  assert.equal(r.people.signedInRecently, 1);
  assert.deepEqual(r.dormant, []); // a and c both flew in the last 90 days
  assert.deepEqual(r.months.map((m) => m.month), ['2026-06', '2026-11']);
  assert.equal(r.months[1]!.pilots, 2);
  const late = buildReport({ ...base, today: '2027-06-01', period: 'all' });
  assert.deepEqual(late.dormant.map((d) => d.id), ['a', 'c']);
});

test('csv has a header and one row per person', () => {
  const lines = reportCsv(buildReport({ ...base, period: 'all' })).trim().split('\r\n');
  assert.equal(lines.length, 4);
  assert.match(lines[0]!, /^Name,Email,/);
});
