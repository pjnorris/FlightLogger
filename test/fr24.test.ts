process.env.TZ = 'Europe/London';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { FR24, FR24_PER_MINUTE, FR24_URL, fr24Sec } from '../src/fr24.ts';
import { OpenSky } from '../src/opensky.ts';
import { FlightSync } from '../src/flightSync.ts';
import { FlightDataError, selectedSource, setSelectedSource } from '../src/flightData.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const KEY = 'test-key|not-a-real-one';

/** A flight as Flight summary (light) returns it. Invented aircraft and times. */
const fr = (id: string, takeoff: string, landed: string, o: Record<string, unknown> = {}) => ({
  fr24_id: id, flight: null, callsign: 'GABCD', type: 'P28A', reg: 'G-ABCD', hex: 'ABC123', orig_icao: 'EGLK', dest_icao: 'EGHO', dest_icao_actual: 'EGHO',
  datetime_takeoff: takeoff, datetime_landed: landed,
  first_seen: new Date(Date.parse(takeoff) - 6 * 60000).toISOString().replace('.000', ''), last_seen: new Date(Date.parse(landed) + 4 * 60000).toISOString().replace('.000', ''),
  flight_ended: true, ...o,
});

/** Flightradar24 (and hexdb.io), faked. `summary` gets each flight summary request's parameters. */
function setup(o: { summary?: (p: URLSearchParams) => Response; track?: (id: string) => Response; usage?: () => Response; fail?: Error } = {}) {
  const store = new Store(':memory:');
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const sleeps: number[] = [];
  let clock = Date.parse('2026-12-12T09:00:00Z');
  const fetchFn = (async (input: any, init: any = {}) => {
    const url = String(input);
    calls.push({ url, headers: init.headers ?? {} });
    clock += 100;
    if (o.fail) throw o.fail;
    if (url.startsWith('https://hexdb.io/api/v1/aircraft/')) return json({ Registration: 'G-ABCD', Type: 'Piper PA-28' });
    const u = new URL(url);
    if (u.pathname === '/api/flight-summary/light') return o.summary ? o.summary(u.searchParams) : json({ data: [] });
    if (u.pathname === '/api/flight-tracks') return o.track ? o.track(u.searchParams.get('flight_id')!) : json([]);
    if (u.pathname === '/api/usage') return o.usage ? o.usage() : json({ data: [{ endpoint: 'flight-summary/light', request_count: 3, credits: 7 }] });
    throw new Error('unexpected ' + url);
  }) as typeof fetch;
  const fr24 = new FR24(store, 'secret', fetchFn, { sleep: async (ms) => { sleeps.push(ms); clock += ms; }, now: () => clock });
  return { store, fr24, calls, sleeps, summaries: () => calls.filter((c) => c.url.includes('/flight-summary/')) };
}

test('the API key is stored encrypted, a blank key keeps it, and remove deletes it', () => {
  const { store, fr24 } = setup();
  assert.equal(fr24.configured(), false);
  fr24.save({ apiKey: '  ' + KEY + ' ' });
  assert.equal(fr24.configured(), true);
  assert.ok(!store.kv('fr24.api_key')!.includes('test-key'), 'not stored in the clear');
  assert.deepEqual(fr24.config(), { keySet: true }); // nothing about the key itself
  fr24.save({ apiKey: '' });
  assert.equal(fr24.configured(), true);
  fr24.save({ remove: true });
  assert.equal(fr24.configured(), false);
});

test('summary: bearer key and version header, registration filter, UTC times, 14 days at most per request, no duplicates', async () => {
  const asked: URLSearchParams[] = [];
  const { fr24, summaries } = setup({ summary: (p) => { asked.push(p); return json({ data: [fr('a1', '2026-11-03T10:00:00Z', '2026-11-03T11:00:00Z'), fr('a1', '2026-11-03T10:00:00Z', '2026-11-03T11:00:00Z')] }); } });
  fr24.save({ apiKey: KEY });
  const begin = Date.parse('2026-11-01T00:00:00Z') / 1000, end = Date.parse('2026-12-01T00:00:00Z') / 1000; // 30 days
  const rows = await fr24.summary(['G-ABCD'], begin, end);
  assert.equal(rows.length, 1, 'the same fr24_id is kept once');
  assert.equal(summaries().length, 3);
  const h = summaries()[0]!.headers;
  assert.equal(h.Authorization, 'Bearer ' + KEY);
  assert.equal(h['Accept-Version'], 'v1');
  assert.ok(summaries()[0]!.url.startsWith(FR24_URL + '/flight-summary/light?'));
  assert.deepEqual(asked.map((p) => [p.get('flight_datetime_from'), p.get('flight_datetime_to')]), [
    ['2026-11-01T00:00:00', '2026-11-14T23:59:59'], ['2026-11-15T00:00:00', '2026-11-28T23:59:59'], ['2026-11-29T00:00:00', '2026-11-30T23:59:59'],
  ]);
  assert.equal(asked[0]!.get('registrations'), 'G-ABCD');
});

test('requests are spaced to stay inside the per-minute limit', async () => {
  const { fr24, sleeps } = setup();
  fr24.save({ apiKey: KEY });
  for (let i = 0; i < FR24_PER_MINUTE; i++) await fr24.usage();
  assert.deepEqual(sleeps, [], 'the first ten go straight away');
  await fr24.usage();
  assert.equal(sleeps.length, 1);
  assert.ok(sleeps[0]! > 55_000 && sleeps[0]! <= 61_000, 'waits for the oldest to leave the minute');
});

test('clear errors: no key, refused key, credits used up, rate limit, refused request, unreachable', async () => {
  const day = Date.parse('2026-12-11T00:00:00Z') / 1000;
  const run = async (res: Response | Error) => {
    const s = res instanceof Error ? setup({ fail: res }) : setup({ summary: () => res });
    s.fr24.save({ apiKey: KEY });
    return s.fr24.summary(['G-ABCD'], day, day + 86400).then(() => null, (e) => e);
  };
  const none = setup();
  await assert.rejects(none.fr24.summary(['G-ABCD'], day, day + 86400), (e: any) => e instanceof FlightDataError && e.status === 422 && /not set up/.test(e.message));
  let e = await run(json({ message: 'Unauthenticated.', details: 'Invalid API key.' }, 401));
  assert.equal(e.status, 422); assert.match(e.message, /did not accept the API key/);
  e = await run(json({ message: 'Forbidden', details: 'Credit limit reached. Please top up your account.' }, 402));
  assert.equal(e.status, 429); assert.match(e.message, /credits have run out \(Forbidden: Credit limit reached/);
  e = await run(json({ message: 'Too many requests' }, 429));
  assert.equal(e.status, 429); assert.match(e.message, /rate limit/);
  e = await run(json({ message: 'Validation failed', details: 'The date is outside your plan\'s history.' }, 400));
  assert.equal(e.status, 422); assert.match(e.message, /refused the request: Validation failed: The date is outside/);
  e = await run(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }) }));
  assert.equal(e.status, 424); assert.match(e.message, /Could not reach Flightradar24: fetch failed \(ENOTFOUND/);
});

test('track: feet become metres, points sorted, none when empty', async () => {
  const { fr24 } = setup({ track: (id) => (id === 'a1' ? json([{ fr24_id: 'a1', tracks: [
    { timestamp: '2026-12-11T10:05:00Z', lat: 51.4, lon: -0.9, alt: 2000, gspeed: 100, track: 90 },
    { timestamp: '2026-12-11T10:00:00Z', lat: 51.3, lon: -0.8, alt: 0, gspeed: 10, track: 0 },
  ] }]) : json([])) });
  fr24.save({ apiKey: KEY });
  const t = await fr24.track('a1');
  assert.equal(t.status, 'ok');
  assert.deepEqual(t.status === 'ok' && t.path, [[fr24Sec('2026-12-11T10:00:00Z'), 51.3, -0.8, 0, 0, true], [fr24Sec('2026-12-11T10:05:00Z'), 51.4, -0.9, 610, 90, false]]);
  assert.deepEqual(await fr24.track('zz'), { status: 'none' });
});

test('flightsBetween (the Settings test box): a hex code is turned into a registration, and take off and landing are used', async () => {
  let reg = '';
  const { fr24 } = setup({ summary: (p) => { reg = p.get('registrations')!; return json({ data: [fr('b2', '2026-12-11T14:00:00Z', '2026-12-11T14:45:00Z', { datetime_landed: null }), fr('b1', '2026-12-11T10:00:00Z', '2026-12-11T11:00:00Z')] }); } });
  fr24.save({ apiKey: KEY });
  const r = await fr24.flightsBetween('abc123', '2026-12-11');
  assert.equal(reg, 'G-ABCD');
  assert.equal(r.source, 'fr24');
  assert.equal(r.icao24, 'abc123');
  assert.deepEqual(r.flights.map((f) => [f.departLocal, f.arriveLocal, f.minutes, f.exact, f.from, f.to]), [
    ['10:00', '11:00', 60, true, 'EGLK', 'EGHO'],
    ['14:00', '14:49', 49, false, 'EGLK', 'EGHO'], // no landing time: until last seen
  ]);
  assert.equal(r.usage!.credits, 7);
  await assert.rejects(fr24.flightsBetween('G-ABCD', '2026-12-11', '2026-10-01'), /before the start/);
});

test('sync with Flightradar24 chosen: days asked for by registration in one request, stored apart from OpenSky, then tracks', async () => {
  const asked: string[] = [];
  const s = setup({
    summary: (p) => { asked.push(`${p.get('registrations')} ${p.get('flight_datetime_from')} ${p.get('flight_datetime_to')}`); return json({ data: [fr('c1', '2026-12-08T10:00:00Z', '2026-12-08T11:05:00Z'), fr('c2', '2026-12-11T14:00:00Z', '2026-12-11T14:40:00Z', { dest_icao: 'EGHO', dest_icao_actual: 'EGTF' })] }); },
    track: (id) => json([{ fr24_id: id, tracks: [{ timestamp: '2026-12-11T14:00:00Z', lat: 51.3, lon: -0.8, alt: 0 }, { timestamp: '2026-12-11T14:10:00Z', lat: 51.4, lon: -0.9, alt: 1500 }] }]),
  });
  const { store, fr24 } = s;
  const osCalls: string[] = [];
  const sky = new OpenSky(store, 'secret', (async (u: any) => { osCalls.push(String(u)); return json([]); }) as typeof fetch);
  sky.save({ clientId: 'id', clientSecret: 'x' });
  const sync = new FlightSync(store, sky, { fr24, sleep: async () => {}, log: () => {} });
  const plane = store.listPlanes()[0]!;

  // Not chosen yet: an OpenSky run. Then Flightradar24 without a key: the run says so and asks nobody.
  assert.equal(selectedSource(store), 'opensky');
  setSelectedSource(store, 'fr24');
  const nokey = await sync.start({ trigger: 'manual', now: new Date('2026-12-12T00:00:30Z') });
  assert.match(nokey.error, /Flightradar24 is not set up/);
  assert.equal(s.summaries().length, 0);

  fr24.save({ apiKey: KEY });
  const r = await sync.start({ trigger: 'schedule', now: new Date('2026-12-12T00:00:30Z') });
  assert.equal(r.error, '');
  assert.equal(r.requests, 1, 'seven days in one request');
  assert.equal(r.days, 7);
  assert.equal(r.newFlights, 2);
  assert.equal(r.tracks, 2);
  assert.deepEqual(asked, [`${plane.registration} 2026-12-05T00:00:00 2026-12-11T23:59:59`]);
  assert.equal(osCalls.length, 0, 'OpenSky is never asked: no fallback');
  const stored = store.listSkyFlights({ source: 'fr24' });
  assert.deepEqual(stored.map((f) => [f.day, f.from, f.to, f.extId, f.trackStatus]), [['2026-12-11', 'EGLK', 'EGTF', 'c2', 'ok'], ['2026-12-08', 'EGLK', 'EGHO', 'c1', 'ok']]);
  assert.equal(store.listSkyFlights({ source: 'opensky' }).length, 0);
  assert.equal(store.skyDay(plane.id, '2026-12-10', 'fr24')!.settled, true);
  assert.equal(store.skyDay(plane.id, '2026-12-11', 'fr24')!.settled, false, 'yesterday is asked for again later');
  assert.equal(store.skyDay(plane.id, '2026-12-10'), null, 'OpenSky\'s days are its own');
  assert.equal(store.listSkyRuns()[0]!.source, 'fr24');
  assert.equal(fr24.lastUsage().credits, 7);

  // The next night: the new day and the one that was not final, in one request; the same flights are not added twice.
  asked.length = 0;
  const next = await sync.start({ trigger: 'schedule', now: new Date('2026-12-13T00:00:30Z') });
  assert.deepEqual(asked, [`${plane.registration} 2026-12-11T00:00:00 2026-12-12T23:59:59`]);
  assert.equal(next.newFlights, 0);
  assert.equal(store.listSkyFlights({ source: 'fr24' }).length, 2);

  // Back to OpenSky: its own (empty) days are asked for; Flightradar24's flights stay stored.
  setSelectedSource(store, 'opensky');
  await sync.start({ trigger: 'manual', now: new Date('2026-12-13T09:00:00Z') });
  assert.ok(osCalls.length > 0);
  assert.equal(store.listSkyFlights({ source: 'fr24' }).length, 2);
});

test('sync with Flightradar24: an error stops the run and the day is not marked as stored', async () => {
  const { store, fr24 } = setup({ summary: () => json({ message: 'Forbidden', details: 'Credit limit reached.' }, 402) });
  fr24.save({ apiKey: KEY });
  setSelectedSource(store, 'fr24');
  const sync = new FlightSync(store, new OpenSky(store, 'secret'), { fr24, sleep: async () => {}, log: () => {} });
  const r = await sync.start({ trigger: 'manual', now: new Date('2026-12-12T09:00:00Z') });
  assert.match(r.error, /^G-AAAA 2026-12-05 to 2026-12-11: Flightradar24's credits have run out/);
  assert.equal(store.skyDay(store.listPlanes()[0]!.id, '2026-12-05', 'fr24'), null);
});
