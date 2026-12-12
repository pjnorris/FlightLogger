process.env.TZ = 'Europe/London';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { OpenSky, OpenSkyError, chunks, dayBounds, daysBetween, parseAircraft, TOKEN_URL, waitText } from '../src/opensky.ts';

type Call = { url: string; init: RequestInit };
/** A fetch that answers from a table of handlers, and records every call. */
function fakeFetch(routes: Record<string, (url: string, init: RequestInit) => Response>) {
  const calls: Call[] = [];
  const fn = (async (input: any, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.startsWith(k));
    if (!key) throw new Error('unexpected fetch ' + url);
    return routes[key]!(url, init);
  }) as typeof fetch;
  return { fn, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const okToken = () => json({ access_token: 'tok-1', expires_in: 1800 });
const flightRow = { icao24: 'abc123', firstSeen: 1797066000, lastSeen: 1797069600, estDepartureAirport: 'EGLK', estArrivalAirport: 'EGHO', callsign: 'GABCD   ' };

function setup(routes: Record<string, (url: string, init: RequestInit) => Response>) {
  const store = new Store(':memory:');
  const f = fakeFetch({
    [TOKEN_URL]: okToken,
    'https://hexdb.io/reg-hex': () => new Response('ABC123'),
    'https://hexdb.io/api/v1/aircraft/': () => json({ Registration: 'G-ABCD', Type: 'PA-28R T-201 Arrow IV' }),
    'https://opensky-network.org/api/flights/aircraft': () => json([flightRow]),
    ...routes,
  });
  const sky = new OpenSky(store, 'secret', f.fn);
  return { store, sky, calls: f.calls };
}

test('parseAircraft: hex codes, registrations and tidying', () => {
  assert.deepEqual(parseAircraft('ABC123'), { hex: 'abc123' });
  assert.deepEqual(parseAircraft(' 0xabc123 '), { hex: 'abc123' });
  assert.deepEqual(parseAircraft('g-abcd'), { registration: 'G-ABCD' });
  assert.deepEqual(parseAircraft('GABCD'), { registration: 'G-ABCD' });
  assert.deepEqual(parseAircraft('N123AB'), { registration: 'N123AB' });
  assert.throws(() => parseAircraft(''), OpenSkyError);
  assert.throws(() => parseAircraft('G ABCD; drop'), OpenSkyError);
});

test('dayBounds: a London day, in winter (GMT) and summer (BST)', () => {
  assert.deepEqual(dayBounds('2026-12-11'), { begin: Date.UTC(2026, 11, 11) / 1000, end: Date.UTC(2026, 11, 12) / 1000 });
  assert.deepEqual(dayBounds('2026-06-20'), { begin: Date.UTC(2026, 5, 19, 23) / 1000, end: Date.UTC(2026, 5, 20, 23) / 1000 });
  // The day the clocks go back is 25 hours long.
  const d = dayBounds('2026-10-25');
  assert.equal(d.end - d.begin, 25 * 3600);
});

test('save keeps the secret encrypted, blank keeps it, blank id clears both', () => {
  const { store, sky } = setup({});
  assert.equal(sky.configured(), false);
  sky.save({ clientId: 'me-api-client', clientSecret: 's3cret' });
  assert.ok(store.kv('opensky.client_secret')!.startsWith('enc:'));
  assert.ok(!store.kv('opensky.client_secret')!.includes('s3cret'));
  assert.deepEqual(sky.config(), { clientId: 'me-api-client', secretSet: true });
  const before = store.kv('opensky.client_secret');
  sky.save({ clientId: 'me-api-client', clientSecret: '' });
  assert.equal(store.kv('opensky.client_secret'), before);
  sky.save({ clientId: '' });
  assert.deepEqual(sky.config(), { clientId: '', secretSet: false });
});

test('flights: registration -> hex, token, the day as London midnights, results tidied', async () => {
  const { sky, calls } = setup({});
  sky.save({ clientId: 'me-api-client', clientSecret: 's3cret' });
  const r = await sky.flights('G-ABCD', '2026-12-12');
  const tok = calls.find((c) => c.url === TOKEN_URL)!;
  const form = new URLSearchParams(String(tok.init.body));
  assert.equal(form.get('grant_type'), 'client_credentials');
  assert.equal(form.get('client_id'), 'me-api-client');
  assert.equal(form.get('client_secret'), 's3cret');
  const q = new URL(calls.find((c) => c.url.includes('/flights/aircraft'))!.url).searchParams;
  assert.equal(q.get('icao24'), 'abc123');
  assert.equal(Number(q.get('begin')), Date.UTC(2026, 11, 12) / 1000);
  assert.equal(Number(q.get('end')), Date.UTC(2026, 11, 13) / 1000 - 1);
  assert.equal((calls.find((c) => c.url.includes('/flights/aircraft'))!.init.headers as any).Authorization, 'Bearer tok-1');
  assert.equal(r.icao24, 'abc123');
  assert.equal(r.registration, 'G-ABCD');
  assert.equal(r.flights.length, 1);
  assert.deepEqual(r.flights[0], {
    callsign: 'GABCD', from: 'EGLK', to: 'EGHO', firstSeen: '2026-12-12T09:00:00.000Z', lastSeen: '2026-12-12T10:00:00.000Z',
    departLocal: '09:00', arriveLocal: '10:00', departDate: '2026-12-12', arriveDate: '2026-12-12', minutes: 60,
  });
});

test('flights: a hex code skips the registration lookup, and the token is reused', async () => {
  const { sky, calls } = setup({});
  sky.save({ clientId: 'id', clientSecret: 'x' });
  await sky.flights('ABC123', '2026-12-12');
  await sky.flights('ABC123', '2026-12-11');
  assert.equal(calls.filter((c) => c.url.startsWith('https://hexdb.io/reg-hex')).length, 0);
  assert.equal(calls.filter((c) => c.url === TOKEN_URL).length, 1);
});

test('flights: 404 from OpenSky means no flights', async () => {
  const { sky } = setup({ 'https://opensky-network.org/api/flights/aircraft': () => new Response('', { status: 404 }) });
  sky.save({ clientId: 'id', clientSecret: 'x' });
  assert.deepEqual((await sky.flights('abc123', '2026-12-12')).flights, []);
});

test('flights: clear errors for missing keys, bad keys, unknown registrations and the rate limit', async () => {
  const bare = setup({});
  await assert.rejects(bare.sky.flights('G-ABCD', '2026-12-12'), (e: any) => e instanceof OpenSkyError && e.status === 422 && /not set up/.test(e.message));

  const bad = setup({ [TOKEN_URL]: () => json({ error: 'unauthorized_client' }, 401) });
  bad.sky.save({ clientId: 'id', clientSecret: 'wrong' });
  await assert.rejects(bad.sky.flights('G-ABCD', '2026-12-12'), (e: any) => e.status === 422 && /did not accept/.test(e.message));

  const unknown = setup({ 'https://hexdb.io/reg-hex': () => new Response('n/a') });
  unknown.sky.save({ clientId: 'id', clientSecret: 'x' });
  await assert.rejects(unknown.sky.flights('G-ZZZZ', '2026-12-12'), (e: any) => e.status === 404 && /hex code/.test(e.message));

  const limited = setup({ 'https://opensky-network.org/api/flights/aircraft': () => new Response('', { status: 429 }) });
  limited.sky.save({ clientId: 'id', clientSecret: 'x' });
  await assert.rejects(limited.sky.flights('abc123', '2026-12-12'), (e: any) => e.status === 429);

  await assert.rejects(limited.sky.flights('abc123', '12/12/2026'), (e: any) => e.status === 400);
});

test('chunks: no request touches more than two UTC days', () => {
  const day = 86400;
  // A summer London day (23:00Z to 23:00Z) is one request across two partitions.
  const summer = dayBounds('2026-07-29');
  assert.deepEqual(chunks(summer.begin, summer.end), [[summer.begin, summer.end - 1]]);
  // A month: every piece starts and ends within two UTC days, they follow on with no gap, and cover the whole period.
  const { begin } = dayBounds('2026-07-01'), { end } = dayBounds('2026-07-31');
  const c = chunks(begin, end);
  assert.equal(c[0]![0], begin);
  assert.equal(c.at(-1)![1], end - 1);
  for (const [a, b] of c) assert.ok(Math.floor(b / day) - Math.floor(a / day) <= 1, `${a}..${b} spans three partitions`);
  for (let i = 1; i < c.length; i++) assert.equal(c[i]![0], c[i - 1]![1] + 1);
  assert.equal(daysBetween('2026-07-01', '2026-07-31'), 31);
  assert.equal(daysBetween('2026-10-25', '2026-10-25'), 1);
});

test('flightsBetween: a period is fetched in pieces, joined, sorted and de-duplicated', async () => {
  let n = 0;
  const row = (h: number, cs: string) => ({ ...flightRow, firstSeen: Date.UTC(2026, 6, 1 + h, 9) / 1000, lastSeen: Date.UTC(2026, 6, 1 + h, 10) / 1000, callsign: cs });
  const { sky, calls } = setup({
    'https://opensky-network.org/api/flights/aircraft': () => {
      n++;
      // Second piece returns a flight, third returns it again plus another, the rest have none.
      if (n === 2) return json([row(3, 'B')]);
      if (n === 3) return json([row(5, 'C'), row(3, 'B')]);
      if (n === 1) return json([row(0, 'A')]);
      return new Response('', { status: 404 });
    },
  });
  sky.save({ clientId: 'id', clientSecret: 'x' });
  const r = await sky.flightsBetween('abc123', '2026-07-01', '2026-07-31');
  assert.equal(r.from, '2026-07-01');
  assert.equal(r.to, '2026-07-31');
  assert.equal(calls.filter((c) => c.url.includes('/flights/aircraft')).length, chunks(dayBounds('2026-07-01').begin, dayBounds('2026-07-31').end).length);
  assert.deepEqual(r.flights.map((f) => f.callsign), ['A', 'B', 'C']);
  assert.deepEqual(r.flights.map((f) => f.departDate), ['2026-07-01', '2026-07-04', '2026-07-06']);
});

test('flightsBetween: the period is checked', async () => {
  const { sky } = setup({});
  sky.save({ clientId: 'id', clientSecret: 'x' });
  await assert.rejects(sky.flightsBetween('abc123', '2026-07-10', '2026-07-01'), (e: any) => e.status === 400 && /before/.test(e.message));
  await assert.rejects(sky.flightsBetween('abc123', '2026-01-01', '2026-06-30'), (e: any) => e.status === 400 && /up to 62 days/.test(e.message));
  await assert.rejects(sky.flightsBetween('abc123', '2026-07-01', 'soon'), (e: any) => e.status === 400);
  assert.equal((await sky.flightsBetween('abc123', '2026-07-01', '')).to, '2026-07-01');
});

test('credits: the balance comes from OpenSky\'s header, and each lookup says what it used', async () => {
  let left = 2830;
  const { sky, store } = setup({
    'https://opensky-network.org/api/flights/aircraft': () => { left -= 4; return new Response('[]', { status: 200, headers: { 'X-Rate-Limit-Remaining': String(left) } }); },
  });
  sky.save({ clientId: 'id', clientSecret: 'x' });
  assert.equal(sky.credits().remaining, null);
  const first = await sky.flights('abc123', '2026-12-10');
  assert.equal(first.credits.remaining, 2826);
  assert.equal(first.credits.used, null); // nothing to compare with the first time
  const month = await sky.flightsBetween('abc123', '2026-11-01', '2026-11-30');
  const pieces = chunks(dayBounds('2026-11-01').begin, dayBounds('2026-11-30').end).length;
  assert.equal(month.credits.used, pieces * 4);
  assert.equal(month.credits.remaining, 2826 - pieces * 4);
  // Kept in the database, so it survives a restart.
  assert.equal(new OpenSky(store, 'secret').credits().remaining, month.credits.remaining);
  // The allowance was reset in between (the balance went up): the cost cannot be told.
  left = 4004;
  assert.equal((await sky.flights('abc123', '2026-12-10')).credits.used, null);
  // Another account starts unknown.
  sky.save({ clientId: 'someone-else', clientSecret: 'y' });
  assert.equal(sky.credits().remaining, null);
});

test('credits: running out says when to try again', async () => {
  const { sky } = setup({
    'https://opensky-network.org/api/flights/aircraft': () => new Response('', { status: 429, headers: { 'X-Rate-Limit-Retry-After-Seconds': '12000' } }),
  });
  sky.save({ clientId: 'id', clientSecret: 'x' });
  await assert.rejects(sky.flights('abc123', '2026-12-10'), (e: any) => e.status === 429 && /Try again in 3 h 20 min/.test(e.message));
  const c = sky.credits();
  assert.equal(c.remaining, 0);
  assert.ok(Math.abs(Date.parse(c.retryAt) - Date.now() - 12000_000) < 5000);
  assert.equal(waitText(30), '1 min');
  assert.equal(waitText(0), 'under a minute');
  assert.equal(waitText(2700), '45 min');
  assert.equal(waitText(7200), '2 h');
});

test('an unreachable OpenSky is a 424 that says why, so a reverse proxy does not swap it for its own 502 page', async () => {
  const store = new Store(':memory:');
  const fetchFn = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), { code: 'ETIMEDOUT' }) }); }) as typeof fetch;
  const sky = new OpenSky(store, 'secret', fetchFn);
  sky.save({ clientId: 'id', clientSecret: 'x' });
  await assert.rejects(sky.flights('abc123', '2026-12-11'), (e: any) => {
    assert.ok(e instanceof OpenSkyError);
    assert.equal(e.status, 424);
    assert.match(e.message, /Could not reach the OpenSky sign-in server: fetch failed \(ETIMEDOUT connect ETIMEDOUT 1\.2\.3\.4:443\)/);
    return true;
  });
});
