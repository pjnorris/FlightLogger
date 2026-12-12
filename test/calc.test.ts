import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLedger, derive, hhmm, span, parseTenths, fmtTenths, type Flight, type Settings } from '../src/calc.ts';
import { sampleFlights } from './fixtures.ts';

const S: Settings = { ratePence: 18000, landingPence: 2400, home: 'EGLK' };
const sample = sampleFlights;

test('sample totals: tacho, block and airborne time, cost, landings, charges, paid and outstanding', () => {
  const { rows, totals } = buildLedger(sample(), S);
  assert.equal(totals.n, 8);
  assert.equal(fmtTenths(totals.t10), '7.3');
  assert.equal(hhmm(totals.block), '08:08');
  assert.equal(hhmm(totals.air), '06:29');
  assert.equal(totals.costPence, 131400);
  assert.equal(totals.landingPence, 12000);
  assert.equal(rows.filter((r) => r.d.landingPence > 0).length, 5);
  assert.equal(totals.chargePence, 143400);
  assert.equal(totals.paidPence, 143400);
  assert.equal(totals.outstandingPence, 0);
  assert.equal(rows.at(-1)!.balPence, 0);
});

test('carry-forward chain: the third flight owes 12.00 after a 120.00 payment and is cleared by the next', () => {
  const { rows } = buildLedger(sample(), S);
  const r3 = rows[2]!;
  assert.equal(r3.balPence, 1200);
  assert.equal(r3.carried, true);
  assert.equal(r3.status, 'settled');
  assert.equal(rows[3]!.bfPence, 1200);
  assert.equal(rows[3]!.totalPence, 25200);
  assert.equal(rows[3]!.balPence, 0);
});

test('carry-forward chain: an unpaid flight owes 180.00 and is cleared by the next', () => {
  const { rows } = buildLedger(sample(), S);
  const r = rows[5]!;
  assert.equal(r.balPence, 18000);
  assert.equal(r.status, 'settled');
  assert.equal(rows[6]!.totalPence, 36600);
  assert.equal(rows[6]!.balPence, 0);
});

test('an unpaid last flight shows Owing and Outstanding', () => {
  const flights = sample();
  const last = flights.at(-1)!;
  last.paidPence = null;
  last.paidOn = '';
  const { rows, totals } = buildLedger(flights, S);
  assert.equal(rows.at(-1)!.status, 'owing');
  assert.equal(rows.at(-1)!.balPence, 27600);
  assert.equal(totals.outstandingPence, 27600);
  // only the latest row can show Owing
  assert.equal(rows.filter((r) => r.status === 'owing').length, 1);
});

test('overpayment shows Credit', () => {
  const flights = sample();
  flights.at(-1)!.paidPence = 40000;
  const { rows, totals } = buildLedger(flights, S);
  assert.equal(rows.at(-1)!.status, 'credit');
  assert.equal(totals.outstandingPence, -12400);
});

test('flights are ordered by date then off blocks, whatever the input order', () => {
  const { rows } = buildLedger(sample().reverse(), S);
  assert.deepEqual(rows.slice(0, 3).map((r) => r.f.off), ['09:05', '09:50', '11:20']); // the sample's UK local times (BST), as UTC
});

test('block time wraps past midnight', () => {
  assert.equal(span('23:30', '00:15'), 45);
  assert.equal(span('', '00:15'), null);
});

test('tacho uses integer tenths, no float error', () => {
  assert.equal(parseTenths('1298.1'), 12981);
  const f = { ...sample()[0]!, tachoStart: parseTenths('1300.1'), tachoEnd: parseTenths('1300.4') } as Flight;
  assert.equal(derive(f, S).t10, 3);
  assert.equal(derive(f, S).costPence, 5400);
});

test('cost rounds to the nearest penny', () => {
  const f = { ...sample()[0]!, tachoStart: 0, tachoEnd: 1 } as Flight;
  assert.equal(derive(f, { ...S, ratePence: 18005 }).costPence, 1801); // 1800.5 -> 1801
});

test('landing fee is charged once per landing; negative tacho clamps to zero', () => {
  const f = { ...sample()[0]!, landings: 0, tachoStart: 100, tachoEnd: 50 } as Flight;
  const d = derive(f, S);
  assert.equal(d.landingPence, 0);
  assert.equal(d.t10, 0);
});

test('a flight keeps the rates it was logged with when the settings change', () => {
  const flights = sample().map((f) => ({ ...f, ratePence: 18000, landingPence: 2400 }));
  const later = { ratePence: 20000, landingPence: 3000, home: 'EGLK' };
  assert.equal(buildLedger(flights, later).totals.chargePence, 143400); // history unchanged
  const added = { ...flights[0]!, id: 'new', date: '2026-09-01', ratePence: 20000, landingPence: 3000, landings: 1, tachoStart: 100, tachoEnd: 110 } as Flight;
  assert.equal(derive(added, later).chargePence, 20000 + 3000);
  // flights without a stamp follow the current settings
  const bare = { ...added, ratePence: undefined, landingPence: undefined } as Flight;
  assert.equal(derive(bare, S).chargePence, 18000 + 2400);
});

test('timeProblem: take off strictly after off blocks, landing strictly before on blocks', async () => {
  const { timeProblem } = await import('../src/calc.ts');
  const ok = { off: '11:06', on: '11:37', takeoff: '11:13', land: '11:35' };
  assert.equal(timeProblem(ok), '');
  assert.match(timeProblem({ off: '08:40', on: '09:55', takeoff: '08:52', land: '09:55' }), /Landing/); // equal to on blocks is refused
  assert.match(timeProblem({ ...ok, takeoff: '11:06' }), /Take off/); // equal to off blocks is refused
  assert.match(timeProblem({ ...ok, takeoff: '11:00' }), /Take off/);
  assert.match(timeProblem({ ...ok, land: '11:50' }), /Landing/);
  assert.equal(timeProblem({ off: '23:30', on: '00:40', takeoff: '23:40', land: '00:35' }), ''); // across midnight
  assert.match(timeProblem({ off: '23:30', on: '00:40', takeoff: '23:10', land: '00:35' }), /Take off/);
  assert.equal(timeProblem({ off: '', on: '', takeoff: '', land: '' }), ''); // times are optional
});

test('three landings at the home airfield cost three landing fees', () => {
  const f = { ...sample()[0]!, landings: 3, landingPence: 2400, ratePence: 18000, tachoStart: 100, tachoEnd: 110 } as Flight;
  const d = derive(f, S);
  assert.equal(d.landingPence, 7200);
  assert.equal(d.chargePence, 18000 + 7200);
});

test('tachoGaps finds the stretches of tacho no entry accounts for', async () => {
  const { tachoGaps } = await import('../src/calc.ts');
  const flights = sample().map((f) => ({ ...f, planeId: 'p1' }));
  const gaps = tachoGaps(flights);
  assert.deepEqual(gaps.map((g) => [g.fromT10, g.toT10]), [[12033, 12050], [12057, 12102], [12121, 12150]]);
  assert.equal(gaps[0]!.before.date, '2026-04-18');
  assert.equal(gaps[0]!.after.date, '2026-05-02');
  // a different aircraft is its own chain, and a flight overlapping the previous one leaves no gap
  const other = { ...flights[0]!, id: 'x', planeId: 'p2', tachoStart: 100, tachoEnd: 110 };
  const overlap = { ...flights[0]!, id: 'y', planeId: 'p2', tachoStart: 105, tachoEnd: 120 };
  assert.deepEqual(tachoGaps([other, overlap]), []);
});

test('a maintenance flight uses tacho but is charged to nobody', async () => {
  const { isMaintenance } = await import('../src/calc.ts');
  const m = { ...sample()[0]!, kind: 'maintenance' as const, landings: 2 };
  const d = derive(m, S);
  assert.equal(d.chargePence, 0);
  assert.equal(d.landingPence, 0);
  assert.ok(d.t10 > 0, 'its tacho time still counts');
  assert.equal(isMaintenance(m), true);
  const ledger = buildLedger([m, ...sample().slice(1, 2)], S);
  assert.equal(ledger.rows.length, 1, 'it is not in anyone\'s ledger');
});
