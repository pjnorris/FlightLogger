process.env.TZ = 'Europe/London';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/db.ts';
import { OpenSky, TOKEN_URL } from '../src/opensky.ts';
import { FlightSync, loggedPeriod, matchLogged, RECHECK_DAYS, SyncBusy } from '../src/flightSync.ts';

const T = (iso: string) => Date.parse(iso) / 1000;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

/** OpenSky and hexdb, faked. `flights` maps a UTC day to the rows OpenSky returns for it. */
function setup(o: { flights?: Record<string, any[]>; flightStatus?: number; failDay?: string; onFlights?: (day: string) => void; track?: (url: string) => Response } = {}) {
  const store = new Store(':memory:');
  const calls: string[] = [];
  const fetchFn = (async (input: any) => {
    const url = String(input);
    calls.push(url);
    if (url === TOKEN_URL) return json({ access_token: 't', expires_in: 1800 });
    if (url.startsWith('https://hexdb.io/reg-hex')) return new Response('ABC123');
    if (url.startsWith('https://hexdb.io/api/v1/aircraft/')) return json({ Registration: 'G-ABCD' });
    if (url.includes('/flights/aircraft')) {
      if (o.flightStatus) return new Response('', { status: o.flightStatus, headers: { 'X-Rate-Limit-Retry-After-Seconds': '3600' } });
      const begin = Number(new URL(url).searchParams.get('begin'));
      const day = new Date(begin * 1000).toISOString().slice(0, 10);
      o.onFlights?.(day);
      if (day === o.failDay) return new Response('boom', { status: 500 });
      const rows = o.flights?.[day] ?? [];
      return rows.length ? json(rows, 200, { 'X-Rate-Limit-Remaining': '3000' }) : new Response('', { status: 404, headers: { 'X-Rate-Limit-Remaining': '3000' } });
    }
    if (url.includes('/tracks/all')) return o.track ? o.track(url) : new Response('', { status: 404 });
    throw new Error('unexpected ' + url);
  }) as typeof fetch;
  const sky = new OpenSky(store, 'secret', fetchFn);
  sky.save({ clientId: 'id', clientSecret: 'x' });
  const sync = new FlightSync(store, sky, { sleep: async () => {}, log: () => {} });
  const plane = store.listPlanes()[0]!;
  return { store, sky, sync, calls, plane, flightCalls: () => calls.filter((u) => u.includes('/flights/aircraft')) };
}
const row = (first: string, last: string, from = 'EGLK', to = 'EGHO') => ({ icao24: 'abc123', firstSeen: T(first), lastSeen: T(last), estDepartureAirport: from, estArrivalAirport: to, callsign: 'GABCD   ' });

test('days: the last week to yesterday (UTC), or a backfill from a date, capped', () => {
  const now = new Date('2026-12-12T00:00:30Z');
  const d = FlightSync.days(now);
  assert.equal(d.length, RECHECK_DAYS);
  assert.equal(d.at(-1), '2026-12-11');
  assert.equal(d[0], '2026-12-05');
  assert.deepEqual(FlightSync.days(now, '2026-12-09'), ['2026-12-09', '2026-12-10', '2026-12-11']);
  assert.deepEqual(FlightSync.days(now, '2026-12-20'), ['2026-12-11']); // a future date means just yesterday
  assert.equal(FlightSync.days(now, '2026-01-01').length, 62);
});

test('sync: stores each day once, finds the hex code, and asks again only for days that are not final', async () => {
  const { store, sync, plane, flightCalls } = setup({
    flights: { '2026-12-08': [row('2026-12-08T10:00:00Z', '2026-12-08T11:05:00Z')], '2026-12-11': [row('2026-12-11T14:00:00Z', '2026-12-11T14:40:00Z', 'EGHO', '')] },
  });
  const first = await sync.start({ trigger: 'schedule', now: new Date('2026-12-12T00:00:30Z') });
  assert.equal(first.error, '');
  assert.equal(first.requests, 7);
  assert.equal(first.newFlights, 2);
  assert.equal(store.getPlane(plane.id)!.details.icao24, 'abc123'); // looked up once and saved
  const stored = store.listSkyFlights();
  assert.deepEqual(stored.map((f) => [f.day, f.from, f.to, f.callsign]), [['2026-12-11', 'EGHO', '', 'GABCD'], ['2026-12-08', 'EGLK', 'EGHO', 'GABCD']]);
  // Yesterday ended 30 seconds before the sync, so OpenSky may not have processed it: not final. The others are.
  assert.equal(store.skyDay(plane.id, '2026-12-11')!.settled, false);
  assert.equal(store.skyDay(plane.id, '2026-12-10')!.settled, true);

  // The next night: only the new day and the one that was not final are asked for.
  const before = flightCalls().length;
  const second = await sync.start({ trigger: 'schedule', now: new Date('2026-12-13T00:00:30Z') });
  assert.equal(second.requests, 2);
  assert.equal(second.newFlights, 0); // the same flight again is updated, not duplicated
  assert.equal(flightCalls().length - before, 2);
  assert.equal(store.skyDay(plane.id, '2026-12-11')!.settled, true);
  assert.equal(store.listSkyFlights().length, 2);
  assert.deepEqual(store.listSkyRuns().map((r) => r.trigger), ['schedule', 'schedule']);

  // Sync now in the morning: 12/12 was synced only seconds after it ended, so it is asked for again.
  const third = await sync.start({ trigger: 'manual', now: new Date('2026-12-13T09:00:00Z') });
  assert.equal(third.requests, 1); // only 12/12, which was not final at 00:00:30
  // 20 hours after 12/12 ended it is asked for one last time and becomes final; after that, nothing.
  const fourth = await sync.start({ trigger: 'manual', now: new Date('2026-12-13T21:00:00Z') });
  assert.equal(fourth.requests, 1);
  const fifth = await sync.start({ trigger: 'manual', now: new Date('2026-12-13T22:00:00Z') });
  assert.equal(fifth.requests, 0);
});

test('sync: tracks only for recent flights, trimmed to the flight', async () => {
  const path = [[T('2026-12-11T13:00:00Z'), 51.3, -0.8, 100, 90, false], [T('2026-12-11T14:00:30Z'), 51.32, -0.85, 300, 90, false], [T('2026-12-11T14:20:00Z'), 51.4, -0.9, 900, 80, false], [T('2026-12-11T16:00:00Z'), 50.9, -1.0, 0, 0, true]];
  const asked: number[] = [];
  const { store, sync } = setup({
    flights: { '2026-12-01': [row('2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z')], '2026-12-11': [row('2026-12-11T14:00:00Z', '2026-12-11T14:40:00Z')] },
    track: (url) => { asked.push(Number(new URL(url).searchParams.get('time'))); return json({ path }); },
  });
  const r = await sync.start({ trigger: 'manual', from: '2026-12-01', now: new Date('2026-12-12T08:00:00Z') });
  assert.equal(r.tracks, 1);
  assert.equal(asked.length, 1); // the 01/12 flight is too old to be worth the credits
  assert.equal(asked[0], T('2026-12-11T14:20:00Z')); // asked for the middle of the flight
  const [recent, old] = store.listSkyFlights();
  assert.equal(recent!.trackStatus, 'ok');
  assert.equal(old!.trackStatus, 'old');
  assert.deepEqual(store.skyTrack(recent!.id)!.map((p: any) => p[0]), [T('2026-12-11T14:00:30Z'), T('2026-12-11T14:20:00Z')]); // points outside the flight dropped
  // OpenSky's "never" answer for a track is not mistaken for running out of credits.
  const never = setup({ flights: { '2026-12-11': [row('2026-12-11T14:00:00Z', '2026-12-11T14:40:00Z')] }, track: () => new Response('', { status: 429, headers: { 'X-Rate-Limit-Retry-After-Seconds': '9223372036' } }) });
  const n = await never.sync.start({ trigger: 'manual', now: new Date('2026-12-12T08:00:00Z') });
  assert.equal(n.error, '');
  assert.equal(never.store.listSkyFlights()[0]!.trackStatus, 'old');
  assert.equal(never.sky.credits('tracks').retryAt, '');
});

test('sync: out of credits stops the run and says so; nothing is marked as stored', async () => {
  const { store, sync, plane } = setup({ flightStatus: 429 });
  const r = await sync.start({ trigger: 'schedule', now: new Date('2026-12-12T00:00:30Z') });
  assert.match(r.error, /credits have run out/);
  assert.equal(r.requests, 0);
  assert.equal(store.skyDay(plane.id, '2026-12-11'), null);
  assert.match(store.listSkyRuns()[0]!.error, /credits have run out/);
});

test('sync: any error stops the run straight away, with no further days or tracks', async () => {
  let tracks = 0;
  const { store, sync, plane, flightCalls } = setup({
    failDay: '2026-12-09',
    flights: { '2026-12-08': [row('2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z')] },
    track: () => { tracks++; return new Response('', { status: 404 }); },
  });
  const r = await sync.start({ trigger: 'manual', now: new Date('2026-12-12T09:00:00Z') });
  assert.deepEqual(flightCalls().map((u) => new Date(Number(new URL(u).searchParams.get('begin')) * 1000).toISOString().slice(0, 10)),
    ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09']); // nothing after the failing day
  assert.match(r.error, /^G-ABCD 2026-12-09: /);
  assert.equal(r.cancelled, false);
  assert.equal(tracks, 0, 'no tracks after an error');
  assert.equal(store.listSkyFlights().length, 1, 'what came before the error is kept');
  assert.equal(store.skyDay(plane.id, '2026-12-09'), null, 'the failing day is not marked as stored');
  assert.equal(store.listSkyRuns()[0]!.error, r.error);
});

test('sync: cancel stops before the next OpenSky request and is recorded', async () => {
  let n = 0;
  let sync!: FlightSync;
  const s = setup({ onFlights: () => { if (++n === 2) assert.equal(sync.cancel(), true); } });
  sync = s.sync;
  assert.equal(sync.cancel(), false, 'nothing to cancel');
  const r = await sync.start({ trigger: 'manual', now: new Date('2026-12-12T09:00:00Z') });
  assert.equal(s.flightCalls().length, 2);
  assert.equal(r.cancelled, true);
  assert.equal(r.requests, 2);
  const run = s.store.listSkyRuns()[0]!;
  assert.equal(run.cancelled, true);
  assert.ok(run.finishedAt);
  assert.equal(sync.running, false);
  // The next sync is not affected by the old cancel.
  const next = await sync.start({ trigger: 'manual', now: new Date('2026-12-12T09:00:00Z') });
  assert.equal(next.cancelled, false);
});

test('sync: a fetch-from date is used for that run only', async () => {
  const { store, sync, flightCalls } = setup();
  const now = new Date('2026-12-12T21:00:00Z'); // late enough that 11/12 is final
  const back = await sync.start({ trigger: 'manual', from: '2026-11-20', now });
  assert.equal(back.requests, 22);
  assert.equal(store.listSkyRuns()[0]!.fromDay, '2026-11-20');
  // The next day's sync covers the last 7 days again, not back to 20/11: only the new day is asked for.
  const before = flightCalls().length;
  const next = await sync.start({ trigger: 'manual', now: new Date('2026-12-13T21:00:00Z') });
  assert.equal(next.requests, 1);
  assert.equal(flightCalls().length - before, 1);
  assert.equal(store.listSkyRuns()[0]!.fromDay, '');
});

test('sync: one at a time, and nothing happens without keys', async () => {
  const { sync, sky } = setup({});
  const a = sync.start({ trigger: 'manual', now: new Date('2026-12-12T08:00:00Z') });
  assert.throws(() => sync.start({ trigger: 'manual' }), SyncBusy);
  await a;
  sky.save({ clientId: '' });
  const r = await sync.start({ trigger: 'manual', now: new Date('2026-12-12T08:00:00Z') });
  assert.match(r.error, /not set up/);
});

test('loggedPeriod and matchLogged: overlapping times on the same aircraft, past midnight, and entries without times', () => {
  assert.deepEqual(loggedPeriod({ date: '2026-12-11', takeoff: '23:30', land: '00:20', off: '', on: '' }), [T('2026-12-11T23:30:00Z'), T('2026-12-12T00:20:00Z')]);
  assert.deepEqual(loggedPeriod({ date: '2026-12-11', takeoff: '', land: '', off: '10:00', on: '11:00' }), [T('2026-12-11T10:00:00Z'), T('2026-12-11T11:00:00Z')]);
  assert.equal(loggedPeriod({ date: '2026-12-11', takeoff: '', land: '', off: '', on: '' }), null);
  const sky = [
    { id: 'a', planeId: 'p1', day: '2026-12-11', firstSeen: T('2026-12-11T10:12:00Z'), lastSeen: T('2026-12-11T10:58:00Z') }, // logged
    { id: 'b', planeId: 'p1', day: '2026-12-11', firstSeen: T('2026-12-11T15:00:00Z'), lastSeen: T('2026-12-11T15:30:00Z') }, // nobody logged it
    { id: 'c', planeId: 'p2', day: '2026-12-11', firstSeen: T('2026-12-11T10:12:00Z'), lastSeen: T('2026-12-11T10:58:00Z') }, // other aircraft
    { id: 'd', planeId: 'p1', day: '2026-12-12', firstSeen: T('2026-12-12T00:05:00Z'), lastSeen: T('2026-12-12T00:15:00Z') }, // night flight logged the day before
    { id: 'e', planeId: 'p3', day: '2026-12-11', firstSeen: T('2026-12-11T09:00:00Z'), lastSeen: T('2026-12-11T09:30:00Z') }, // logged without times
    { id: 'f', planeId: 'p1', day: '2026-12-11', firstSeen: T('2026-12-11T11:15:00Z'), lastSeen: T('2026-12-11T11:40:00Z') }, // within 20 minutes of the end
  ];
  const logged = [
    { id: 'L1', planeId: 'p1', date: '2026-12-11', takeoff: '10:10', land: '11:00', off: '10:00', on: '11:05' },
    { id: 'L2', planeId: 'p1', date: '2026-12-11', takeoff: '23:30', land: '00:20', off: '', on: '' },
    { id: 'L3', planeId: 'p3', date: '2026-12-11', takeoff: '', land: '', off: '', on: '' },
  ];
  const m = matchLogged(sky, logged);
  assert.deepEqual(Object.fromEntries(m), { a: 'L1', b: null, c: null, d: 'L2', e: 'L3', f: 'L1' });
});

test('restoring a backup from before Missing flights keeps the OpenSky history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fl-'));
  const { store, sync } = setup({ flights: { '2026-12-11': [row('2026-12-11T14:00:00Z', '2026-12-11T14:40:00Z')] } });
  await sync.start({ trigger: 'manual', now: new Date('2026-12-12T08:00:00Z') });
  assert.equal(store.listSkyFlights().length, 1);
  const file = join(dir, 'flightlogger-old.db');
  store.backupTo(file);
  const old = new DatabaseSync(file);
  old.exec('DROP TABLE opensky_flights; DROP TABLE opensky_days; DROP TABLE opensky_runs;');
  old.close();
  store.restoreFrom(file);
  assert.equal(store.listSkyFlights().length, 1);
});

test('the same flight reported twice, seconds apart, is stored once with the airfields either row knew', async () => {
  const twice = [
    { ...row('2026-12-11T14:53:29Z', '2026-12-11T16:06:23Z', 'EGLK', ''), estArrivalAirport: null },
    row('2026-12-11T14:53:20Z', '2026-12-11T16:06:15Z', 'EGLK', 'EGLK'),
    row('2026-12-11T17:00:00Z', '2026-12-11T17:30:00Z', 'EGLK', 'EGHO'), // a different flight later the same day
  ];
  const { store, sync } = setup({ flights: { '2026-12-11': twice } });
  const r = await sync.start({ trigger: 'manual', now: new Date('2026-12-12T08:00:00Z') });
  assert.equal(r.newFlights, 2);
  assert.deepEqual(store.listSkyFlights().map((f) => [f.from, f.to]), [['EGLK', 'EGHO'], ['EGLK', 'EGLK']]);

  // Duplicates stored before this was handled are merged, keeping the track and the known airfields.
  const plane = store.listPlanes()[0]!;
  const ins = store.db.prepare("INSERT INTO opensky_flights (id, plane_id, icao24, callsign, first_seen, last_seen, from_icao, to_icao, day, raw, track, track_status, fetched_at) VALUES (?,?,?,?,?,?,?,?,?,'{}',?,?,'x')");
  ins.run('d1', plane.id, 'aaaaaa', 'X', 1000, 5000, 'EGLK', '', '1970-01-01', '[[1,2,3,4,5,false]]', 'ok');
  ins.run('d2', plane.id, 'aaaaaa', 'X', 1009, 5008, 'EGLK', 'EGTF', '1970-01-01', null, 'pending');
  ins.run('d3', plane.id, 'aaaaaa', 'X', 9000, 9900, 'EGTF', 'EGLK', '1970-01-01', null, 'pending');
  assert.equal(store.mergeSkyDuplicates(), 1);
  const left = store.listSkyFlights().filter((f) => f.icao24 === 'aaaaaa');
  assert.deepEqual(left.map((f) => [f.from, f.to]), [['EGTF', 'EGLK'], ['EGLK', 'EGTF']]);
  const merged = left[1]!;
  assert.equal(merged.trackStatus, 'ok');
  assert.ok(store.skyTrack(merged.id));
});
