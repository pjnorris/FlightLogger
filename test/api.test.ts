import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { Store } from '../src/db.ts';
import { Sessions, Throttle } from '../src/auth.ts';
import { Mailer } from '../src/mail.ts';
import { ensureAdmin } from '../src/bootstrap.ts';
import { OpenSky, TOKEN_URL } from '../src/opensky.ts';
import { FlightSync } from '../src/flightSync.ts';
import { FR24 } from '../src/fr24.ts';

class FakeMailer extends Mailer {
  sent: { to: string | string[]; subject: string; text: string; html?: string }[] = [];
  on = true;
  override configured() { return this.on; }
  override async send(to: string | string[], subject: string, text: string, html?: string) { this.sent.push({ to, subject, text, html }); }
}

const mailers = new WeakMap<object, FakeMailer>();
const offline = (async () => { throw new Error('no network in tests'); }) as unknown as typeof fetch;
function setup(today = '2026-08-01', fetchFn: typeof fetch = offline) {
  const store = new Store(':memory:');
  const { admin } = ensureAdmin(store, { ADMIN_EMAIL: 'boss@club.test', ADMIN_PASSWORD: 'correct-horse-battery' });
  const mailer = new FakeMailer(store, 'secret');
  const app = createApp({
    store, mailer, ...(() => { const opensky = new OpenSky(store, 'secret', fetchFn); const fr24 = new FR24(store, 'secret', fetchFn, { sleep: async () => {} }); return { opensky, fr24, flightSync: new FlightSync(store, opensky, { fr24, sleep: async () => {}, log: () => {} }) }; })(), sessions: new Sessions('secret'), throttle: new Throttle(),
    secureCookie: false, backupDir: '/tmp/none', backupKeep: 3, today: () => today,
    publicDir: new URL('../public', import.meta.url).pathname, srcDir: new URL('../src', import.meta.url).pathname,
  });
  mailers.set(app, mailer);
  return { store, mailer, app, admin };
}
type App = ReturnType<typeof setup>['app'];

async function call(app: App, method: string, path: string, body?: unknown, cookie = '') {
  const res = await app.request(path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { res, json, text, cookie: (res.headers.get('set-cookie') ?? '').split(';')[0]! };
}
async function login(app: App, email: string, password: string) {
  const r = await call(app, 'POST', '/api/login', { email, password });
  assert.equal(r.res.status, 200, r.text);
  return r.cookie;
}
/** The invitation link's token from the most recent email to this address. */
function inviteToken(mailer: FakeMailer, to: string) {
  const m = [...mailer.sent].reverse().find((x) => x.to === to && /invite=/.test(x.text));
  return m!.text.match(/invite=([\w-]+)/)![1]!;
}
/** Add a person as an admin, send the invitation, and complete their registration. Returns their id and a signed-in cookie. */
async function makeUser(app: App, adminCookie: string, email = 'pat@club.test', name = 'Pat Pilot') {
  const mailer = mailers.get(app)!;
  const r = await call(app, 'POST', '/api/admin/users', { email, role: 'user' }, adminCookie);
  assert.equal(r.res.status, 201, r.text);
  const sent = await call(app, 'POST', `/api/admin/users/${r.json.user.id}/invite`, {}, adminCookie);
  assert.equal(sent.res.status, 200, sent.text);
  const done = await call(app, 'POST', '/api/invite/complete', { token: inviteToken(mailer, email), name, phone: '07700 900123', licenceNumber: 'GB.PPL.12345', password: 'another-long-password' });
  assert.equal(done.res.status, 200, done.text);
  return { id: r.json.user.id as string, cookie: await login(app, email, 'another-long-password') };
}
const flightBody = (planeId: string, extra = {}) => ({
  date: '2026-09-01', from: 'EGLK', to: 'EGLK', off: '10:00', on: '11:00', takeoff: '10:05', land: '10:55', tachoStart: 1000, tachoEnd: 1010, planeId, ...extra,
});

test('the default admin is created and can sign in; wrong passwords cannot', async () => {
  const { app } = setup();
  assert.equal((await call(app, 'POST', '/api/login', { email: 'boss@club.test', password: 'nope' })).res.status, 401);
  assert.equal((await call(app, 'GET', '/api/state')).res.status, 401);
  const cookie = await login(app, 'BOSS@club.test', 'correct-horse-battery');
  const me = await call(app, 'GET', '/api/me', undefined, cookie);
  assert.equal(me.json.user.role, 'admin');
});

test('the app shell redirects to login without a session', async () => {
  const { app } = setup();
  const r = await app.request('/');
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/login');
});

test('only an admin can add someone: they start pending, are invited by email, and register themselves', async () => {
  const { app, mailer, store } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  // no self-registration
  assert.notEqual((await call(app, 'POST', '/api/register', { name: 'X', email: 'x@club.test', password: 'a-long-password-1' }, adminCookie)).res.status, 201);
  assert.equal(store.getUserByEmail('x@club.test'), null);

  const added = await call(app, 'POST', '/api/admin/users', { email: 'New@Club.test', role: 'user', instructor: true }, adminCookie);
  assert.equal(added.res.status, 201, added.text);
  const id = added.json.user.id;
  assert.equal(added.json.user.status, 'invited');
  assert.equal(added.json.user.email, 'new@club.test');
  assert.equal(added.json.user.invitedAt, null);
  assert.equal(mailer.sent.length, 0, 'adding someone does not send anything yet');
  assert.equal((await call(app, 'POST', '/api/admin/users', { email: 'new@club.test' }, adminCookie)).res.status, 409);

  // pending: listed, cannot sign in, not offered as a pilot
  const listed = (await call(app, 'GET', '/api/admin/users', undefined, adminCookie)).json.users.find((u: any) => u.id === id);
  assert.equal(listed.status, 'invited');
  assert.equal((await call(app, 'POST', '/api/login', { email: 'new@club.test', password: 'anything-at-all-1' })).res.status, 401);
  assert.ok(!(await call(app, 'GET', '/api/state', undefined, adminCookie)).json.users.some((u: any) => u.id === id));

  // sending needs email
  mailer.on = false;
  assert.equal((await call(app, 'POST', `/api/admin/users/${id}/invite`, {}, adminCookie)).res.status, 503);
  mailer.on = true;
  const sent = await call(app, 'POST', `/api/admin/users/${id}/invite`, {}, adminCookie);
  assert.equal(sent.res.status, 200, sent.text);
  assert.ok(sent.json.user.invitedAt);
  assert.equal(mailer.sent.at(-1)!.to, 'new@club.test');
  assert.match(mailer.sent.at(-1)!.html ?? '', /Set up my account/, 'the invitation is HTML too');
  assert.match(mailer.sent.at(-1)!.html ?? '', /href="http[^"]+\/login\?invite=[\w-]+"/);
  const first = inviteToken(mailer, 'new@club.test');
  assert.equal((await call(app, 'GET', '/api/invite?token=' + first)).json.email, 'new@club.test');

  // resending replaces the link
  await call(app, 'POST', `/api/admin/users/${id}/invite`, {}, adminCookie);
  const token = inviteToken(mailer, 'new@club.test');
  assert.notEqual(token, first);
  assert.equal((await call(app, 'GET', '/api/invite?token=' + first)).res.status, 400);

  // details are all required and checked
  const ok = { token, name: 'Nina New', phone: '+44 7700 900456', licenceNumber: 'gb.ppl.99887', password: 'a-long-password-1' };
  for (const bad of [{ name: '' }, { phone: '' }, { phone: 'abc' }, { phone: '123' }, { licenceNumber: '' }, { licenceNumber: '!!' }, { password: 'short' }]) {
    const r = await call(app, 'POST', '/api/invite/complete', { ...ok, ...bad });
    assert.equal(r.res.status, 400, JSON.stringify(bad));
  }
  assert.equal((await call(app, 'POST', '/api/invite/complete', { ...ok, token: 'nope' })).res.status, 400);
  assert.equal(store.getUser(id)!.status, 'invited');

  const done = await call(app, 'POST', '/api/invite/complete', ok);
  assert.equal(done.res.status, 200, done.text);
  assert.ok(done.cookie.startsWith('fl_session='), 'registering signs them in');
  const me = (await call(app, 'GET', '/api/me', undefined, done.cookie)).json.user;
  assert.deepEqual([me.name, me.phone, me.licenceNumber, me.status, me.instructor], ['Nina New', '+44 7700 900456', 'GB.PPL.99887', 'active', true]);
  assert.ok(me.registeredAt);

  // the list now says registered, the link is used up, and the password works
  const after = (await call(app, 'GET', '/api/admin/users', undefined, adminCookie)).json.users.find((u: any) => u.id === id);
  assert.equal(after.status, 'active');
  assert.equal(after.licenceNumber, 'GB.PPL.99887');
  assert.equal((await call(app, 'POST', '/api/invite/complete', ok)).res.status, 400);
  assert.equal((await call(app, 'POST', `/api/admin/users/${id}/invite`, {}, adminCookie)).res.status, 409);
  await login(app, 'new@club.test', 'a-long-password-1');
});

test('an invitation expires, and changing the address kills the old link', async () => {
  const { app, mailer, store } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const id = (await call(app, 'POST', '/api/admin/users', { email: 'late@club.test' }, adminCookie)).json.user.id;
  await call(app, 'POST', `/api/admin/users/${id}/invite`, {}, adminCookie);
  const token = inviteToken(mailer, 'late@club.test');
  store.updateUser(id, { inviteTokenExpires: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await call(app, 'GET', '/api/invite?token=' + token)).res.status, 400);
  await call(app, 'POST', `/api/admin/users/${id}/invite`, {}, adminCookie);
  const fresh = inviteToken(mailer, 'late@club.test');
  assert.equal((await call(app, 'GET', '/api/invite?token=' + fresh)).res.status, 200);
  const moved = await call(app, 'PUT', '/api/admin/users/' + id, { email: 'other@club.test' }, adminCookie);
  assert.equal(moved.json.user.invitedAt, null);
  assert.equal((await call(app, 'GET', '/api/invite?token=' + fresh)).res.status, 400);
  // an unregistered person cannot be made active or given a password by an admin
  assert.equal((await call(app, 'PUT', '/api/admin/users/' + id, { status: 'active' }, adminCookie)).res.status, 400);
  assert.equal((await call(app, 'PUT', '/api/admin/users/' + id, { password: 'a-long-password-1' }, adminCookie)).res.status, 400);
  // and can simply be removed
  assert.equal((await call(app, 'DELETE', '/api/admin/users/' + id, undefined, adminCookie)).res.status, 200);
});

test('an admin can revoke an account at any time, and restore it', async () => {
  const { app } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  assert.equal((await call(app, 'PUT', '/api/admin/users/' + pat.id, { status: 'disabled' }, adminCookie)).res.status, 200);
  assert.equal((await call(app, 'GET', '/api/me', undefined, pat.cookie)).res.status, 401, 'signed out at once');
  const denied = await call(app, 'POST', '/api/login', { email: 'pat@club.test', password: 'another-long-password' });
  assert.equal(denied.res.status, 403);
  assert.match(denied.json.error, /revoked/);
  // a revoked account cannot get back in through a password reset either
  const { mailer } = { mailer: mailers.get(app)! };
  const before = mailer.sent.length;
  await call(app, 'POST', '/api/forgot', { email: 'pat@club.test' });
  assert.equal(mailer.sent.length, before);
  assert.equal((await call(app, 'PUT', '/api/admin/users/' + pat.id, { status: 'active' }, adminCookie)).res.status, 200);
  await login(app, 'pat@club.test', 'another-long-password');
});

test('people manage their own details and can ask for a reset link', async () => {
  const { app, mailer } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const put = (b: object) => call(app, 'PUT', '/api/me', b, pat.cookie);
  assert.equal((await put({ name: 'Pat P', phone: '01234 567890', licenceNumber: 'ppl 4455' })).res.status, 200);
  const me = (await call(app, 'GET', '/api/me', undefined, pat.cookie)).json.user;
  assert.deepEqual([me.name, me.phone, me.licenceNumber], ['Pat P', '01234 567890', 'PPL 4455']);
  assert.equal((await put({ name: 'Pat P', phone: 'x', licenceNumber: 'PPL 4455' })).res.status, 400);
  assert.equal((await put({ name: 'Pat P', phone: '01234 567890', licenceNumber: '' })).res.status, 400);
  assert.equal((await put({ name: '', phone: '01234 567890', licenceNumber: 'PPL 4455' })).res.status, 400);

  const r = await call(app, 'POST', '/api/me/reset-request', {}, pat.cookie);
  assert.equal(r.res.status, 200, r.text);
  const mail = mailer.sent.at(-1)!;
  assert.equal(mail.to, 'pat@club.test');
  const token = mail.text.match(/reset=([\w-]+)/)![1]!;
  assert.equal((await call(app, 'POST', '/api/reset', { token, password: 'brand-new-password' })).res.status, 200);
  await login(app, 'pat@club.test', 'brand-new-password');
  assert.equal((await call(app, 'POST', '/api/me/reset-request', {})).res.status, 401, 'needs sign-in');
  mailer.on = false;
  assert.equal((await call(app, 'POST', '/api/me/reset-request', {}, await login(app, 'pat@club.test', 'brand-new-password'))).res.status, 503);
});

test('password reset by email, which also signs out old sessions', async () => {
  const { app, mailer } = setup();
  const old = await login(app, 'boss@club.test', 'correct-horse-battery');
  await call(app, 'POST', '/api/forgot', { email: 'boss@club.test' });
  const token = mailer.sent.at(-1)!.text.match(/reset=([\w-]+)/)![1]!;
  assert.equal((await call(app, 'POST', '/api/reset', { token, password: 'short' })).res.status, 400);
  assert.equal((await call(app, 'POST', '/api/reset', { token, password: 'brand-new-password' })).res.status, 200);
  assert.equal((await call(app, 'POST', '/api/reset', { token, password: 'brand-new-password' })).res.status, 400);
  assert.equal((await call(app, 'GET', '/api/me', undefined, old)).res.status, 401);
  await login(app, 'boss@club.test', 'brand-new-password');
});

test('standard users see flights without any costs; admins see everything', async () => {
  const { app, store, admin } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  // admin logs a flight with a payment
  const f = await call(app, 'POST', '/api/flights', flightBody(plane.id, { paidPence: 5000, paidOn: '2026-09-02' }), adminCookie);
  assert.equal(f.res.status, 201);
  assert.equal(f.json.flight.userId, admin.id);

  const patState = await call(app, 'GET', '/api/state', undefined, pat.cookie);
  assert.equal(patState.json.flights.length, 1, 'standard users see everyone\'s flights');
  const seen = patState.json.flights[0];
  for (const k of ['ratePence', 'landingPence', 'paidPence', 'paidOn', 'landings']) assert.equal(k in seen, false, `${k} must not be exposed`);
  assert.equal(seen.tachoEnd, 1010);
  assert.equal('ratePence' in patState.json.planes[0], false);
  assert.equal('email' in patState.json.users[0], false);
  assert.equal(JSON.stringify(patState.json).includes('5000'), false);

  const adminState = await call(app, 'GET', '/api/state', undefined, adminCookie);
  assert.equal(adminState.json.flights[0].paidPence, 5000);
  assert.equal(adminState.json.planes[0].ratePence, 18000);
});

test('standard users can log and edit their own flights but cannot touch costs or others\' flights', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const adminFlight = (await call(app, 'POST', '/api/flights', flightBody(plane.id), adminCookie)).json.flight;

  // pat tries to smuggle in rates, payment and another pilot
  const mine = await call(app, 'POST', '/api/flights', flightBody(plane.id, { ratePence: 1, landingPence: 1, paidPence: 99999, paidOn: '2026-09-03', userId: adminFlight.userId, landings: 5 }), pat.cookie);
  assert.equal(mine.res.status, 201);
  const stored = store.getFlight(mine.json.flight.id)!;
  assert.equal(stored.userId, pat.id);
  assert.equal(stored.ratePence, 18000);
  assert.equal(stored.paidPence, null);
  assert.equal(stored.landings, 1, 'the landing count follows the destination being the home airfield');

  const edit = await call(app, 'PUT', '/api/flights/' + stored.id, flightBody(plane.id, { tachoEnd: 1020, ratePence: 5, paidPence: 100 }), pat.cookie);
  assert.equal(edit.res.status, 200);
  const after = store.getFlight(stored.id)!;
  assert.equal(after.tachoEnd, 1020);
  assert.equal(after.ratePence, 18000);
  assert.equal(after.paidPence, null);

  assert.equal((await call(app, 'PUT', '/api/flights/' + adminFlight.id, flightBody(plane.id), pat.cookie)).res.status, 403);
  assert.equal((await call(app, 'DELETE', '/api/flights/' + adminFlight.id, undefined, pat.cookie)).res.status, 403);
  assert.equal((await call(app, 'DELETE', '/api/flights/' + stored.id, undefined, pat.cookie)).res.status, 200);
});

test('admin-only endpoints reject standard users', async () => {
  const { app } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  for (const [m, p] of [['GET', '/api/admin/users'], ['GET', '/api/admin/smtp'], ['GET', '/api/admin/export.csv'], ['GET', '/api/admin/backups'], ['POST', '/api/admin/planes']] as const) {
    const r = await call(app, m, p, m === 'POST' ? {} : undefined, pat.cookie);
    assert.equal(r.res.status, 403, `${m} ${p}`);
  }
});

test('bookings: everyone sees them with names, owners edit their own, admins edit any, clashes are refused', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const sam = await makeUser(app, adminCookie, 'sam@club.test', 'Sam');
  const slot = { planeId: plane.id, start: '2026-09-05T09:00', end: '2026-09-05T11:00', notes: 'local' };

  const b = await call(app, 'POST', '/api/bookings', slot, pat.cookie);
  assert.equal(b.res.status, 201);
  assert.equal(b.json.booking.userId, pat.id);

  const seenBySam = await call(app, 'GET', '/api/bookings?month=2026-09', undefined, sam.cookie);
  assert.equal(seenBySam.json.bookings.length, 1);
  assert.equal(seenBySam.json.bookings[0].userId, pat.id);

  const clash = await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-09-05T10:00', end: '2026-09-05T12:00' }, sam.cookie);
  assert.equal(clash.res.status, 409);
  assert.match(clash.json.error, /Pat Pilot/);
  assert.equal((await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-09-05T11:00', end: '2026-09-05T12:00' }, sam.cookie)).res.status, 201);

  assert.equal((await call(app, 'PUT', '/api/bookings/' + b.json.booking.id, { ...slot, notes: 'mine now' }, sam.cookie)).res.status, 403);
  assert.equal((await call(app, 'DELETE', '/api/bookings/' + b.json.booking.id, undefined, sam.cookie)).res.status, 403);
  assert.equal((await call(app, 'PUT', '/api/bookings/' + b.json.booking.id, { ...slot, notes: 'changed' }, pat.cookie)).res.status, 200);
  assert.equal((await call(app, 'PUT', '/api/bookings/' + b.json.booking.id, { ...slot, notes: 'admin edit' }, adminCookie)).res.status, 200);
  // a standard user cannot book on behalf of someone else
  const forged = await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-09-06T09:00', end: '2026-09-06T10:00', userId: pat.id }, sam.cookie);
  assert.equal(forged.json.booking.userId, sam.id);
  // but an admin can
  const onBehalf = await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-09-07T09:00', end: '2026-09-07T10:00', userId: pat.id }, adminCookie);
  assert.equal(onBehalf.json.booking.userId, pat.id);
  assert.equal((await call(app, 'DELETE', '/api/bookings/' + b.json.booking.id, undefined, adminCookie)).res.status, 200);
});

test('unavailable periods block bookings and report affected ones', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  await call(app, 'POST', '/api/bookings', { planeId: plane.id, start: '2026-10-02T09:00', end: '2026-10-02T10:00' }, adminCookie);
  const blk = await call(app, 'POST', `/api/admin/planes/${plane.id}/blocks`, { start: '2026-10-01T00:00', end: '2026-10-03T00:00', reason: 'Annual' }, adminCookie);
  assert.equal(blk.res.status, 201);
  assert.equal(blk.json.affectedBookings, 1);
  const r = await call(app, 'POST', '/api/bookings', { planeId: plane.id, start: '2026-10-01T09:00', end: '2026-10-01T10:00' }, adminCookie);
  assert.equal(r.res.status, 409);
  assert.match(r.json.error, /Annual/);
  assert.equal((await call(app, 'POST', '/api/bookings', { planeId: plane.id, start: '2026-10-03T09:00', end: '2026-10-03T10:00' }, adminCookie)).res.status, 201);
  // An unavailable period can be edited: the dates, and the reason.
  const put = await call(app, 'PUT', `/api/admin/blocks/${blk.json.block.id}`, { start: '2026-10-05T00:00', end: '2026-10-05T23:59', reason: 'Repair' }, adminCookie);
  assert.equal(put.res.status, 200);
  assert.equal(store.getBlock(blk.json.block.id)!.reason, 'Repair');
  assert.equal(store.getBlock(blk.json.block.id)!.end, '2026-10-05T23:59');
  assert.equal((await call(app, 'PUT', `/api/admin/blocks/${blk.json.block.id}`, { start: '2026-10-05T00:00', end: '2026-10-04T00:00' }, adminCookie)).res.status, 400);
  assert.equal((await call(app, 'PUT', '/api/admin/blocks/nope', { start: '2026-10-05T00:00', end: '2026-10-06T00:00' }, adminCookie)).res.status, 404);
});

test('the last active admin cannot be demoted, disabled or deleted; users with records are disabled not deleted', async () => {
  const { app, admin, store } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  assert.equal((await call(app, 'PUT', '/api/admin/users/' + admin.id, { role: 'user' }, adminCookie)).res.status, 400);
  assert.equal((await call(app, 'PUT', '/api/admin/users/' + admin.id, { status: 'disabled' }, adminCookie)).res.status, 400);
  assert.equal((await call(app, 'DELETE', '/api/admin/users/' + admin.id, undefined, adminCookie)).res.status, 400);
  const pat = await makeUser(app, adminCookie);
  await call(app, 'POST', '/api/flights', flightBody(store.listPlanes()[0]!.id), pat.cookie);
  assert.equal((await call(app, 'DELETE', '/api/admin/users/' + pat.id, undefined, adminCookie)).res.status, 409);
  assert.equal((await call(app, 'PUT', '/api/admin/users/' + pat.id, { status: 'disabled' }, adminCookie)).res.status, 200);
  assert.equal((await call(app, 'GET', '/api/me', undefined, pat.cookie)).res.status, 401, 'disabling signs the user out');
});

test('SMTP settings never return the password, and a blank password keeps the old one', async () => {
  const { app, store } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const put = await call(app, 'PUT', '/api/admin/smtp', { host: 'smtp.club.test', port: 587, secure: false, user: 'u', pass: 's3cret', from: 'Log <log@club.test>' }, adminCookie);
  assert.equal(put.res.status, 200);
  assert.equal(JSON.stringify(put.json).includes('s3cret'), false);
  assert.equal(put.json.config.passSet, true);
  assert.ok(store.kv('smtp.pass')!.startsWith('enc:'));
  const before = store.kv('smtp.pass');
  await call(app, 'PUT', '/api/admin/smtp', { host: 'smtp.club.test', port: 465, security: 'tls', verifyCert: false, user: 'u', pass: '', from: 'Log <log@club.test>' }, adminCookie);
  assert.equal(store.kv('smtp.pass'), before);
  const got = await call(app, 'GET', '/api/admin/smtp', undefined, adminCookie);
  assert.equal(got.json.config.security, 'tls');
  assert.equal(got.json.config.verifyCert, false);
  const bad = await call(app, 'PUT', '/api/admin/smtp', { host: 'smtp.club.test', port: 587, security: 'ssl3', from: 'Log <log@club.test>' }, adminCookie);
  assert.equal(bad.res.status, 400);
  // The old boolean still works for older clients.
  await call(app, 'PUT', '/api/admin/smtp', { host: 'smtp.club.test', port: 587, secure: false, from: 'Log <log@club.test>' }, adminCookie);
  assert.equal(store.kv('smtp.security'), 'starttls');
});

test('OpenSky settings: administrators only, the secret is never returned, and the test box finds flights', async () => {
  const seen: string[] = [];
  const fake = (async (input: any) => {
    const url = String(input);
    seen.push(url);
    if (url === TOKEN_URL) return new Response(JSON.stringify({ access_token: 't', expires_in: 1800 }));
    if (url.startsWith('https://hexdb.io/reg-hex')) return new Response('ABC123');
    if (url.startsWith('https://hexdb.io/api/v1/aircraft/')) return new Response(JSON.stringify({ Registration: 'G-ABCD', Type: 'PA-28R' }));
    if (url.startsWith('https://opensky-network.org/api/flights/aircraft')) return new Response(JSON.stringify([{ icao24: 'abc123', firstSeen: 1785920400, lastSeen: 1785924000, estDepartureAirport: 'EGLK', estArrivalAirport: null, callsign: 'GABCD' }]));
    throw new Error('unexpected ' + url);
  }) as unknown as typeof fetch;
  const { app, store } = setup('2026-08-01', fake);
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const { cookie } = await makeUser(app, adminCookie);
  assert.equal((await call(app, 'GET', '/api/admin/opensky', undefined, cookie)).res.status, 403);
  assert.equal((await call(app, 'POST', '/api/admin/opensky/flights', { aircraft: 'G-ABCD', date: '2026-08-05' }, cookie)).res.status, 403);

  const early = await call(app, 'POST', '/api/admin/opensky/flights', { aircraft: 'G-ABCD', date: '2026-08-05' }, adminCookie);
  assert.equal(early.res.status, 422);
  assert.match(early.json.error, /not set up/);
  assert.equal((await call(app, 'PUT', '/api/admin/opensky', { clientId: 'me-api-client', clientSecret: '' }, adminCookie)).res.status, 400);

  const put = await call(app, 'PUT', '/api/admin/opensky', { clientId: 'me-api-client', clientSecret: 'sky-s3cret' }, adminCookie);
  assert.equal(put.res.status, 200, put.text);
  assert.deepEqual(put.json, { config: { clientId: 'me-api-client', secretSet: true }, configured: true, credits: { remaining: null, at: '', retryAt: '' } });
  assert.equal(JSON.stringify((await call(app, 'GET', '/api/admin/opensky', undefined, adminCookie)).json).includes('sky-s3cret'), false);
  assert.ok(store.kv('opensky.client_secret')!.startsWith('enc:'));

  const r = await call(app, 'POST', '/api/admin/opensky/flights', { aircraft: 'g-abcd', date: '2026-08-05' }, adminCookie);
  assert.equal(r.res.status, 200, r.text);
  assert.equal(r.json.icao24, 'abc123');
  assert.equal(r.json.flights.length, 1);
  assert.equal(r.json.flights[0].to, '');
  const period = await call(app, 'POST', '/api/admin/opensky/flights', { aircraft: 'ABC123', from: '2026-08-01', to: '2026-08-07' }, adminCookie);
  assert.equal(period.res.status, 200, period.text);
  assert.equal(period.json.from, '2026-08-01');
  assert.equal(period.json.to, '2026-08-07');
  const bad = await call(app, 'POST', '/api/admin/opensky/flights', { aircraft: 'not a reg!', date: '2026-08-05' }, adminCookie);
  assert.equal(bad.res.status, 400);
  // The audit log says the settings changed, never what they are.
  const audit = await call(app, 'GET', '/api/admin/audit?category=settings', undefined, adminCookie);
  assert.equal(JSON.stringify(audit.json).includes('sky-s3cret'), false);
  assert.ok(audit.json.entries.some((e: any) => e.action === 'settings.opensky'));
});

test('flight data source: administrators choose OpenSky or Flightradar24; the FR24 key is never sent back or logged', async () => {
  const fake = (async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    if (url.hostname !== 'fr24api.flightradar24.com') throw new Error('unexpected ' + url);
    if (init.headers?.Authorization !== 'Bearer fr24-s3cret-key') return new Response(JSON.stringify({ message: 'Unauthenticated.' }), { status: 401 });
    if (url.pathname === '/api/usage') return new Response(JSON.stringify({ data: [{ endpoint: 'flight-summary/light', request_count: 2, credits: 5 }] }));
    if (url.pathname === '/api/flight-summary/light') return new Response(JSON.stringify({ data: [{ fr24_id: 'x1', reg: 'G-ABCD', hex: 'ABC123', callsign: 'GABCD', orig_icao: 'EGLK', dest_icao: 'EGHO', datetime_takeoff: '2026-08-05T10:00:00Z', datetime_landed: '2026-08-05T11:00:00Z', first_seen: '2026-08-05T09:55:00Z', last_seen: '2026-08-05T11:04:00Z' }] }));
    throw new Error('unexpected ' + url);
  }) as unknown as typeof fetch;
  const { app, store } = setup('2026-08-01', fake);
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const { cookie } = await makeUser(app, adminCookie);
  assert.equal((await call(app, 'GET', '/api/admin/flight-data', undefined, cookie)).res.status, 403);
  assert.equal((await call(app, 'PUT', '/api/admin/fr24', { apiKey: 'x' }, cookie)).res.status, 403);

  const start = await call(app, 'GET', '/api/admin/flight-data', undefined, adminCookie);
  assert.equal(start.json.source, 'opensky');
  assert.equal(start.json.fr24.configured, false);
  assert.equal((await call(app, 'PUT', '/api/admin/fr24', { apiKey: '' }, adminCookie)).res.status, 400);
  // A wrong key is refused when it is checked.
  const bad = await call(app, 'PUT', '/api/admin/fr24', { apiKey: 'wrong' }, adminCookie);
  assert.equal(bad.res.status, 200); // saved; the usage check is quiet about failures
  assert.equal((await call(app, 'POST', '/api/admin/fr24/check', {}, adminCookie)).res.status, 422);
  const put = await call(app, 'PUT', '/api/admin/fr24', { apiKey: 'fr24-s3cret-key' }, adminCookie);
  assert.equal(put.res.status, 200, put.text);
  assert.equal(put.json.fr24.configured, true);
  assert.equal(put.json.fr24.usage.credits, 5);
  assert.equal(put.text.includes('fr24-s3cret-key'), false);
  assert.ok(!store.kv('fr24.api_key')!.includes('fr24-s3cret-key'));

  // The test box can use either source; Flightradar24 gives take off and landing.
  const look = await call(app, 'POST', '/api/admin/opensky/flights', { source: 'fr24', aircraft: 'G-ABCD', from: '2026-08-05' }, adminCookie);
  assert.equal(look.res.status, 200, look.text);
  assert.equal(look.json.source, 'fr24');
  assert.deepEqual(look.json.flights.map((f: any) => [f.firstSeen, f.lastSeen, f.exact]), [['2026-08-05T10:00:00.000Z', '2026-08-05T11:00:00.000Z', true]]);

  // Choose Flightradar24; its key cannot be removed while it is the chosen source.
  assert.equal((await call(app, 'PUT', '/api/admin/flight-data/source', { source: 'nope' }, adminCookie)).res.status, 400);
  const chosen = await call(app, 'PUT', '/api/admin/flight-data/source', { source: 'fr24' }, adminCookie);
  assert.equal(chosen.json.source, 'fr24');
  const st = await call(app, 'GET', '/api/admin/missing-flights/status', undefined, adminCookie);
  assert.deepEqual([st.json.source, st.json.sourceName, st.json.configured], ['fr24', 'Flightradar24', true]);
  assert.equal((await call(app, 'PUT', '/api/admin/fr24', { remove: true }, adminCookie)).res.status, 400);
  await call(app, 'PUT', '/api/admin/flight-data/source', { source: 'opensky' }, adminCookie);
  assert.equal((await call(app, 'PUT', '/api/admin/fr24', { remove: true }, adminCookie)).json.fr24.configured, false);

  const audit = await call(app, 'GET', '/api/admin/audit?category=settings', undefined, adminCookie);
  assert.equal(JSON.stringify(audit.json).includes('fr24-s3cret-key'), false);
  assert.ok(audit.json.entries.some((e: any) => e.action === 'settings.fr24'));
  assert.ok(audit.json.entries.some((e: any) => e.action === 'settings.flight-source' && /Flightradar24/.test(e.detail)));
});

test('Missing flights: administrators only, sync runs in the background, flights are checked against the log', async () => {
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const t = (hm: string) => Date.parse(`${yesterday}T${hm}:00Z`) / 1000;
  const fake = (async (input: any) => {
    const url = String(input);
    if (url === TOKEN_URL) return new Response(JSON.stringify({ access_token: 't', expires_in: 1800 }));
    if (url.startsWith('https://hexdb.io/reg-hex')) return new Response('ABC123');
    if (url.includes('/flights/aircraft')) {
      const day = new Date(Number(new URL(url).searchParams.get('begin')) * 1000).toISOString().slice(0, 10);
      if (day !== yesterday) return new Response('', { status: 404, headers: { 'X-Rate-Limit-Remaining': '2970' } });
      return new Response(JSON.stringify([
        { icao24: 'abc123', firstSeen: t('10:05'), lastSeen: t('10:55'), estDepartureAirport: 'EGLK', estArrivalAirport: 'EGLK', callsign: 'GABCD' },
        { icao24: 'abc123', firstSeen: t('15:00'), lastSeen: t('15:40'), estDepartureAirport: 'EGLK', estArrivalAirport: 'EGHO', callsign: 'GABCD' },
      ]), { headers: { 'X-Rate-Limit-Remaining': '2940' } });
    }
    if (url.includes('/tracks/all')) return new Response(JSON.stringify({ path: [[t('15:10'), 51.3, -0.8, 500, 90, false], [t('15:20'), 51.2, -1.0, 700, 250, false]] }), { headers: { 'X-Rate-Limit-Remaining': '3960' } });
    throw new Error('unexpected ' + url);
  }) as unknown as typeof fetch;
  const { app, store } = setup('2026-08-01', fake);
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const { cookie } = await makeUser(app, adminCookie);
  for (const [m, p] of [['GET', '/api/admin/missing-flights'], ['POST', '/api/admin/missing-flights/sync'], ['POST', '/api/admin/missing-flights/cancel'], ['GET', '/api/admin/missing-flights/status']] as const)
    assert.equal((await call(app, m, p, m === 'POST' ? {} : undefined, cookie)).res.status, 403, p);

  assert.equal((await call(app, 'POST', '/api/admin/missing-flights/sync', {}, adminCookie)).res.status, 400); // no keys yet
  assert.equal((await call(app, 'POST', '/api/admin/missing-flights/cancel', {}, adminCookie)).res.status, 409); // nothing running
  await call(app, 'PUT', '/api/admin/opensky', { clientId: 'me', clientSecret: 's' }, adminCookie);
  const plane = store.listPlanes()[0]!;
  // The morning flight is in the log; the afternoon one is not.
  const f = await call(app, 'POST', '/api/flights', flightBody(plane.id, { date: yesterday, off: '10:00', takeoff: '10:05', land: '10:55', on: '11:00' }), adminCookie);
  assert.equal(f.res.status, 201, f.text);

  const started = await call(app, 'POST', '/api/admin/missing-flights/sync', {}, adminCookie);
  assert.equal(started.res.status, 202, started.text);
  assert.equal(started.json.running, true);
  assert.equal((await call(app, 'POST', '/api/admin/missing-flights/sync', {}, adminCookie)).res.status, 409); // one at a time
  for (let i = 0; i < 50 && (await call(app, 'GET', '/api/admin/missing-flights/status', undefined, adminCookie)).json.running; i++) await new Promise((r) => setTimeout(r, 20));

  const page = await call(app, 'GET', '/api/admin/missing-flights', undefined, adminCookie);
  assert.equal(page.res.status, 200, page.text);
  assert.equal(page.json.runs[0].requests, 7);
  assert.equal(page.json.runs[0].newFlights, 2);
  assert.equal(page.json.credits.flights.remaining, 2940); // yesterday is asked for last, and that answer said 2940
  assert.equal(page.json.credits.tracks.remaining, 3960);
  const [late, early] = page.json.flights;
  assert.equal(early.loggedFlightId, f.json.flight.id);
  assert.equal(late.loggedFlightId, null);
  assert.equal(late.to, 'EGHO');
  assert.equal(late.trackStatus, 'ok');
  const track = await call(app, 'GET', `/api/admin/missing-flights/${late.id}/track`, undefined, adminCookie);
  assert.equal(track.json.path.length, 2);
  assert.equal((await call(app, 'GET', '/api/admin/missing-flights/nope/track', undefined, adminCookie)).res.status, 404);

  assert.equal((await call(app, 'POST', '/api/admin/missing-flights/sync', { from: '2020-01-01' }, adminCookie)).res.status, 400); // too far back
  const off = await call(app, 'PUT', '/api/admin/missing-flights/nightly', { on: false }, adminCookie);
  assert.equal(off.json.nightly, false);
  const audit = await call(app, 'GET', '/api/admin/audit?category=settings', undefined, adminCookie);
  assert.ok(audit.json.entries.some((e: any) => e.action === 'settings.opensky-sync'));
});

test('CSV import previews, skips duplicates and reports bad rows', async () => {
  const { app, store, admin } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const csv = 'date,from,to,off,on,takeoff,landing,start,end,landing_fee,paid_on,transferred\n'
    + '2026-06-20,EGLK,EGHO,11:06,11:37,11:13,11:35,1298.1,1298.6,0,2026-06-22,90.00\n'
    + '20/06/2026,EGHO,EGLK,13:20,13:58,13:26,13:52,1299.6,1300.1,1,22/06/2026,"£96.00"\n'
    + 'bad,EGLK,EGHO,,,,,1,2,0,,\n';
  const base = { csv, planeId: plane.id, userId: admin.id };
  const preview = await call(app, 'POST', '/api/admin/import', base, adminCookie);
  assert.deepEqual([preview.json.toAdd, preview.json.errors.length, preview.json.committed], [2, 1, false]);
  assert.equal(store.count(), 0);
  assert.equal((await call(app, 'POST', '/api/admin/import', { ...base, commit: true }, adminCookie)).res.status, 400);
  const good = csv.split('\n').slice(0, 3).join('\n') + '\n';
  const done = await call(app, 'POST', '/api/admin/import', { ...base, csv: good, commit: true }, adminCookie);
  assert.equal(done.json.toAdd, 2);
  assert.equal(store.count(), 2);
  assert.equal(store.listFlights()[1]!.paidPence, 9600);
  const again = await call(app, 'POST', '/api/admin/import', { ...base, csv: good, commit: true }, adminCookie);
  assert.deepEqual([again.json.toAdd, again.json.duplicates], [0, 2]);
});

test('CSV export keeps a running balance per pilot', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  await call(app, 'POST', '/api/flights', flightBody(plane.id, { date: '2026-09-01', off: '09:00' }), adminCookie);
  await call(app, 'POST', '/api/flights', flightBody(plane.id, { date: '2026-09-02', off: '09:00' }), pat.cookie);
  const csv = (await call(app, 'GET', '/api/admin/export.csv', undefined, adminCookie)).text.trim().split('\n');
  assert.equal(csv.length, 3);
  assert.match(csv[0]!, /Aircraft,Pilot,Hourly rate/);
  // each flight is its pilot's first, so the balance is that flight's own charge. The admin's has no landing fee set, Pat's follows the destination.
  assert.match(csv[1]!, /,180\.00,G-AAAA,Administrator,180\.00,24\.00,Flight,,1,0,1,1,0,0,UTC,PIC$/);
  assert.match(csv[2]!, /,204\.00,G-AAAA,Pat Pilot,180\.00,24\.00,Flight,,1,0,1,1,0,0,UTC,PIC$/);
});

test('the account page: change password signs out other sessions but not this one', async () => {
  const { app } = setup();
  const a = await login(app, 'boss@club.test', 'correct-horse-battery');
  const b = await login(app, 'boss@club.test', 'correct-horse-battery');
  const r = await call(app, 'POST', '/api/me/password', { current: 'correct-horse-battery', password: 'a-new-long-password' }, a);
  assert.equal(r.res.status, 200);
  assert.equal((await call(app, 'GET', '/api/me', undefined, r.cookie)).res.status, 200);
  assert.equal((await call(app, 'GET', '/api/me', undefined, b)).res.status, 401);
  assert.equal((await call(app, 'POST', '/api/me/password', { current: 'wrong', password: 'whatever-long-pass' }, r.cookie)).res.status, 400);
});

test('time checks are strict, but a saved flight keeps working when its times are untouched', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const bad = { off: '08:50', on: '10:04', takeoff: '09:04', land: '10:04' }; // landing equals on blocks
  const refused = await call(app, 'POST', '/api/flights', flightBody(plane.id, bad), adminCookie);
  assert.equal(refused.res.status, 400);
  assert.match(refused.json.error, /Landing/);

  // a flight already stored with such times (as imported or seeded) can still be edited
  const seeded = { ...(await call(app, 'POST', '/api/flights', flightBody(plane.id), adminCookie)).json.flight };
  const f = store.getFlight(seeded.id)!;
  store.updateFlight({ ...f, ...bad });
  const keep = await call(app, 'PUT', '/api/flights/' + f.id, flightBody(plane.id, { ...bad, tachoEnd: 1030 }), adminCookie);
  assert.equal(keep.res.status, 200);
  // but changing a time re-applies the check
  const change = await call(app, 'PUT', '/api/flights/' + f.id, flightBody(plane.id, { ...bad, land: '10:03', takeoff: '08:50' }), adminCookie);
  assert.equal(change.res.status, 400);
  assert.match(change.json.error, /Take off/);
});

test('an admin can set the number of landings, and it is validated', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const ok = await call(app, 'POST', '/api/flights', flightBody(plane.id, { landings: 3 }), adminCookie);
  assert.equal(ok.res.status, 201);
  assert.equal(store.getFlight(ok.json.flight.id)!.landings, 3);
  for (const bad of [-1, 21, 1.5]) assert.equal((await call(app, 'POST', '/api/flights', flightBody(plane.id, { landings: bad }), adminCookie)).res.status, 400);
});

test('maintenance flights: admins record them, they are never charged, and pilots cannot create them', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const m = await call(app, 'POST', '/api/flights', flightBody(plane.id, { kind: 'maintenance', notes: 'Engine run after oil change', landings: 3, paidPence: 500, paidOn: '2026-09-02' }), adminCookie);
  assert.equal(m.res.status, 201);
  const saved = store.getFlight(m.json.flight.id)!;
  assert.equal(saved.kind, 'maintenance');
  assert.equal(saved.notes, 'Engine run after oil change');
  assert.equal(saved.landings, 0);
  assert.equal(saved.paidPence, null);

  const pat = await makeUser(app, adminCookie);
  const tryIt = await call(app, 'POST', '/api/flights', flightBody(plane.id, { kind: 'maintenance', notes: 'x' }), pat.cookie);
  assert.equal(store.getFlight(tryIt.json.flight.id)!.kind, 'flight');
  const state = await call(app, 'GET', '/api/state', undefined, pat.cookie);
  const seen = state.json.flights.find((f: any) => f.id === saved.id);
  assert.equal(seen.kind, 'maintenance');
  assert.equal('notes' in seen, false, 'notes stay with admins');
});

test('bookings before today can be viewed but not made, moved or cancelled', async () => {
  const { app, store } = setup('2026-09-10');
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const slot = (day: string, extra = {}) => ({ planeId: plane.id, start: `2026-09-${day}T09:00`, end: `2026-09-${day}T11:00`, ...extra });

  // nothing can be booked in the past, by anyone
  assert.equal((await call(app, 'POST', '/api/bookings', slot('09'), pat.cookie)).res.status, 400);
  assert.equal((await call(app, 'POST', '/api/bookings', slot('09'), adminCookie)).res.status, 400);
  // today and later are fine
  const today = await call(app, 'POST', '/api/bookings', slot('10'), pat.cookie);
  assert.equal(today.res.status, 201);
  const later = await call(app, 'POST', '/api/bookings', slot('12'), pat.cookie);
  assert.equal(later.res.status, 201);
  // cannot be moved into the past
  assert.equal((await call(app, 'PUT', '/api/bookings/' + later.json.booking.id, slot('08'), pat.cookie)).res.status, 400);

  // an old booking can still be seen but not changed or cancelled, even by an admin
  const old = { id: 'old', ...slot('02'), userId: pat.id, notes: '' };
  store.saveBooking(old);
  const seen = await call(app, 'GET', '/api/bookings?month=2026-09', undefined, pat.cookie);
  assert.ok(seen.json.bookings.some((b: any) => b.id === 'old'));
  for (const cookie of [pat.cookie, adminCookie]) {
    assert.equal((await call(app, 'PUT', '/api/bookings/old', { ...slot('02'), notes: 'x' }, cookie)).res.status, 400);
    assert.equal((await call(app, 'DELETE', '/api/bookings/old', undefined, cookie)).res.status, 400);
  }
  assert.ok(store.getBooking('old'));
});

test('maintenance bookings: admins can make them, they block the slot, pilots cannot', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const slot = { planeId: plane.id, start: '2026-09-05T09:00', end: '2026-09-05T12:00' };

  const m = await call(app, 'POST', '/api/bookings', { ...slot, kind: 'maintenance', notes: 'Annual' }, adminCookie);
  assert.equal(m.res.status, 201);
  assert.equal(m.json.booking.kind, 'maintenance');
  // it blocks the same slot for everyone else
  assert.equal((await call(app, 'POST', '/api/bookings', slot, pat.cookie)).res.status, 409);
  // pilots see it as maintenance
  const seen = await call(app, 'GET', '/api/bookings?month=2026-09', undefined, pat.cookie);
  assert.equal(seen.json.bookings[0].kind, 'maintenance');
  // a pilot cannot create one, even by asking
  const sneaky = await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-09-06T09:00', end: '2026-09-06T10:00', kind: 'maintenance' }, pat.cookie);
  assert.equal(sneaky.json.booking.kind, 'booking');
});

test('instructors: admins flag them, a booking can name one, and double-booking people is refused', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const sam = await makeUser(app, adminCookie, 'sam@club.test', 'Sam Student');
  const ivy = await makeUser(app, adminCookie, 'ivy@club.test', 'Ivy Instructor');
  const slot = { planeId: plane.id, start: '2026-09-05T09:00', end: '2026-09-05T11:00' };

  // not an instructor yet
  assert.equal((await call(app, 'POST', '/api/bookings', { ...slot, instructorId: ivy.id }, pat.cookie)).res.status, 400);
  assert.equal((await call(app, 'PUT', '/api/admin/users/' + ivy.id, { instructor: true }, adminCookie)).res.status, 200);
  // pilots cannot make instructors
  assert.equal((await call(app, 'PUT', '/api/admin/users/' + sam.id, { instructor: true }, pat.cookie)).res.status, 403);
  // everyone sees who the instructors are
  const state = await call(app, 'GET', '/api/state', undefined, pat.cookie);
  assert.equal(state.json.users.find((u: any) => u.id === ivy.id).instructor, true);

  const ok = await call(app, 'POST', '/api/bookings', { ...slot, instructorId: ivy.id }, pat.cookie);
  assert.equal(ok.res.status, 201);
  assert.equal(ok.json.booking.instructorId, ivy.id);
  // the same instructor cannot take a second booking at the same time, even on another slot of the day
  assert.equal((await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-09-05T10:00', end: '2026-09-05T12:00', instructorId: ivy.id }, sam.cookie)).res.status, 409);
  // an instructor cannot be their own instructor
  assert.equal((await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-09-06T09:00', end: '2026-09-06T10:00', instructorId: sam.id }, sam.cookie)).res.status, 400);
  // removing the instructor works
  const edit = await call(app, 'PUT', '/api/bookings/' + ok.json.booking.id, { ...slot, instructorId: '' }, pat.cookie);
  assert.equal(edit.res.status, 200);
  assert.equal(store.getBooking(ok.json.booking.id)!.instructorId, null);
});

test('passengers default to 0, are validated, and count towards the number on board in the CSV', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const none = await call(app, 'POST', '/api/flights', flightBody(plane.id), pat.cookie);
  assert.equal(store.getFlight(none.json.flight.id)!.passengers, 0);
  const two = await call(app, 'POST', '/api/flights', flightBody(plane.id, { passengers: 2}), pat.cookie);
  assert.equal(two.res.status, 201);
  assert.equal(store.getFlight(two.json.flight.id)!.passengers, 2);
  for (const bad of [-1, 21, 1.5, 'x']) assert.equal((await call(app, 'POST', '/api/flights', flightBody(plane.id, { passengers: bad }), pat.cookie)).res.status, 400);
  const csv = (await (await app.request('/api/admin/export.csv', { headers: { cookie: adminCookie } })).text()).split('\n');
  assert.ok(csv.some((l) => l.endsWith(',Flight,,3,2,1,1,0,0,UTC,PIC')), 'pilot + 2 passengers = 3 on board');
});

test('aircraft details and the service record: admins record them, pilots never see them', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const body = { registration: plane.registration, description: plane.description, ratePence: plane.ratePence, landingPence: plane.landingPence, home: plane.home, active: true };
  const up = await call(app, 'PUT', '/api/admin/planes/' + plane.id, { ...body, serviceIntervalT10: 500, details: { serial: ' 28-1234 ', engine: 'Lycoming O-320', arcExpiry: '2027-03-01', bogus: 'x' } }, adminCookie);
  assert.equal(up.res.status, 200);
  assert.deepEqual(store.getPlane(plane.id)!.details, { serial: '28-1234', engine: 'Lycoming O-320', arcExpiry: '2027-03-01' });
  assert.equal((await call(app, 'PUT', '/api/admin/planes/' + plane.id, { ...body, details: { arcExpiry: 'soon' } }, adminCookie)).res.status, 400);
  assert.equal((await call(app, 'PUT', '/api/admin/planes/' + plane.id, { ...body, serviceIntervalT10: 5 }, adminCookie)).res.status, 400);

  const s1 = await call(app, 'POST', `/api/admin/planes/${plane.id}/services`, { tachoT10: 13000, doneOn: '2026-08-01', notes: 'oil' }, adminCookie);
  assert.equal(s1.res.status, 201);
  const s2 = await call(app, 'POST', `/api/admin/planes/${plane.id}/services`, { tachoT10: 13500, doneOn: '2026-09-01' }, adminCookie);
  assert.equal(store.listServices().length, 2);
  assert.equal((await call(app, 'POST', `/api/admin/planes/${plane.id}/services`, { tachoT10: 1, doneOn: 'x' }, adminCookie)).res.status, 400);
  const admState = await call(app, 'GET', '/api/state', undefined, adminCookie);
  assert.equal(admState.json.services.length, 2);
  const state = await call(app, 'GET', '/api/state', undefined, pat.cookie);
  assert.deepEqual(state.json.services, []);
  assert.equal('details' in state.json.planes[0], false);
  assert.equal((await call(app, 'POST', `/api/admin/planes/${plane.id}/services`, { tachoT10: 1, doneOn: '2026-01-01' }, pat.cookie)).res.status, 403);
  const ed = await call(app, 'PUT', '/api/admin/services/' + s2.json.service.id, { tachoT10: 13600, doneOn: '2026-09-02', notes: 'fixed' }, adminCookie);
  assert.equal(ed.res.status, 200);
  assert.deepEqual(store.getService(s2.json.service.id), { id: s2.json.service.id, planeId: plane.id, tachoT10: 13600, doneOn: '2026-09-02', notes: 'fixed' });
  assert.equal((await call(app, 'PUT', '/api/admin/services/' + s2.json.service.id, { tachoT10: 1, doneOn: 'x' }, adminCookie)).res.status, 400);
  assert.equal((await call(app, 'PUT', '/api/admin/services/' + s2.json.service.id, { tachoT10: 1, doneOn: '2026-01-01' }, pat.cookie)).res.status, 403);
  assert.equal((await call(app, 'DELETE', '/api/admin/services/' + s2.json.service.id, undefined, adminCookie)).res.status, 200);
  assert.equal(store.listServices().length, 1);
});

test('only one aircraft can be the default, and everyone is told which', async () => {
  const { app, store } = setup();
  const first = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const body = (p: any, extra = {}) => ({ registration: p.registration, description: p.description, ratePence: p.ratePence, landingPence: p.landingPence, home: p.home, active: true, ...extra });
  const second = (await call(app, 'POST', '/api/admin/planes', body({ registration: 'G-ABCD', description: '', ratePence: 100, landingPence: 10, home: 'EGLK' }, { isDefault: true }), adminCookie)).json.plane;
  assert.equal(second.isDefault, true);
  assert.deepEqual(store.listPlanes().filter((p) => p.isDefault).map((p) => p.registration), ['G-ABCD']);
  await call(app, 'PUT', '/api/admin/planes/' + first.id, body(first, { isDefault: true }), adminCookie);
  assert.deepEqual(store.listPlanes().filter((p) => p.isDefault).map((p) => p.registration), [first.registration]);
  const seen = (await call(app, 'GET', '/api/state', undefined, pat.cookie)).json.planes.filter((p: any) => p.isDefault);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].id, first.id);
  await call(app, 'PUT', '/api/admin/planes/' + first.id, body(first, { isDefault: true, active: false }), adminCookie);
  assert.equal(store.listPlanes().some((p) => p.isDefault), false, 'an inactive aircraft cannot be the default');
  await call(app, 'PUT', '/api/admin/planes/' + second.id, body(second, { isDefault: true }), adminCookie);
  await call(app, 'PUT', '/api/admin/planes/' + second.id, body(second, { isDefault: false }), adminCookie);
  assert.equal(store.listPlanes().some((p) => p.isDefault), false);
});

test('an aircraft that is not bookable is hidden from pilots, who cannot book it or log flights on it; admins still can', async () => {
  const { app, store } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const add = await call(app, 'POST', '/api/admin/planes', { registration: 'G-ABCF', description: 'Tracked', ratePence: 100, landingPence: 10, home: 'EGLK', active: true, bookable: false }, adminCookie);
  assert.equal(add.res.status, 201);
  const tracked = add.json.plane;
  assert.equal(tracked.bookable, false);
  assert.equal(store.getPlane(tracked.id)!.bookable, false);
  assert.equal(store.listPlanes().find((p) => p.id !== tracked.id)!.bookable, true, 'existing aircraft stay bookable');

  const pilotPlanes = (await call(app, 'GET', '/api/state', undefined, pat.cookie)).json.planes;
  assert.equal(pilotPlanes.some((p: any) => p.id === tracked.id), false);
  assert.ok(pilotPlanes.every((p: any) => p.bookable === true));
  assert.ok((await call(app, 'GET', '/api/state', undefined, adminCookie)).json.planes.some((p: any) => p.id === tracked.id));

  const slot = { planeId: tracked.id, start: '2026-09-05T09:00', end: '2026-09-05T11:00' };
  const refused = await call(app, 'POST', '/api/bookings', slot, pat.cookie);
  assert.equal(refused.res.status, 400);
  assert.match(refused.json.error, /not bookable/);
  assert.equal((await call(app, 'POST', '/api/flights', flightBody(tracked.id), pat.cookie)).res.status, 400);
  assert.equal((await call(app, 'POST', '/api/flights', flightBody(tracked.id), adminCookie)).res.status, 201);
  assert.equal((await call(app, 'POST', '/api/bookings', slot, adminCookie)).res.status, 201);

  // Ticking it again makes it bookable for everyone.
  await call(app, 'PUT', '/api/admin/planes/' + tracked.id, { registration: 'G-ABCF', description: 'Tracked', ratePence: 100, landingPence: 10, home: 'EGLK', active: true, bookable: true }, adminCookie);
  assert.ok((await call(app, 'GET', '/api/state', undefined, pat.cookie)).json.planes.some((p: any) => p.id === tracked.id));
  assert.equal((await call(app, 'POST', '/api/flights', flightBody(tracked.id), pat.cookie)).res.status, 201);
});

test('every user is told the tacho at which the next service is due, once one is recorded', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const due = async (cookie: string) => (await call(app, 'GET', '/api/state', undefined, cookie)).json.planes.find((p: any) => p.id === plane.id).serviceDueT10;
  assert.equal(await due(pat.cookie), null);
  await call(app, 'POST', `/api/admin/planes/${plane.id}/services`, { tachoT10: 13000, doneOn: '2026-08-01' }, adminCookie);
  await call(app, 'POST', `/api/admin/planes/${plane.id}/services`, { tachoT10: 13200, doneOn: '2026-09-01' }, adminCookie);
  assert.equal(await due(pat.cookie), 13700);
  assert.equal(await due(adminCookie), 13700);
});

test('bookings export lists every booking and maintenance slot, past and future, and is admin only', async () => {
  const { app, store } = setup('2026-09-10');
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const slot = (day: string, extra = {}) => ({ planeId: plane.id, start: `2026-09-${day}T09:00`, end: `2026-09-${day}T11:30`, notes: 'n, with comma', ...extra });
  assert.equal((await call(app, 'POST', '/api/bookings', slot('20'), pat.cookie)).res.status, 201);
  assert.equal((await call(app, 'POST', '/api/bookings', slot('25', { kind: 'maintenance', notes: 'annual' }), adminCookie)).res.status, 201);
  store.saveBooking?.({ id: 'old1', planeId: plane.id, userId: store.listUsers()[0]!.id, start: '2026-08-01T09:00', end: '2026-08-01T10:00', notes: 'past', kind: 'booking', instructorId: null });
  const text = await (await app.request('/api/admin/export-bookings.csv', { headers: { cookie: adminCookie } })).text();
  const lines = text.trim().split('\n');
  assert.equal(lines[0], 'Start date,Start time,End date,End time,Aircraft,Pilot,Type,Instructor,Notes');
  assert.equal(lines.length, 4, 'a past booking, a pilot booking and a maintenance slot');
  assert.ok(lines.some((l) => l.startsWith('20/09/2026,09:00,20/09/2026,11:30,') && l.includes(',Booking,') && l.endsWith('"n, with comma"')));
  assert.ok(lines.some((l) => l.includes(',Maintenance,')));
  assert.equal((await app.request('/api/admin/export-bookings.csv', { headers: { cookie: pat.cookie } })).status, 403);
});

test('aircraft export has one row per aircraft with details and the latest service, and is admin only', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  await call(app, 'PUT', '/api/admin/planes/' + plane.id, { registration: plane.registration, description: plane.description, ratePence: plane.ratePence, landingPence: plane.landingPence, home: plane.home, active: true, isDefault: true, serviceIntervalT10: 500, details: { serial: '28-1', arcExpiry: '2027-03-01', notes: 'a, b' } }, adminCookie);
  await call(app, 'POST', `/api/admin/planes/${plane.id}/services`, { tachoT10: 13000, doneOn: '2026-08-01' }, adminCookie);
  await call(app, 'POST', `/api/admin/planes/${plane.id}/services`, { tachoT10: 13300, doneOn: '2026-09-01' }, adminCookie);
  const lines = (await (await app.request('/api/admin/export-aircraft.csv', { headers: { cookie: adminCookie } })).text()).trim().split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0]!.startsWith('Registration,Description,Home airfield,Active,Default,Hourly rate'));
  assert.ok(lines[1]!.startsWith(plane.registration + ','));
  assert.ok(lines[1]!.includes(',28-1,'));
  assert.ok(lines[1]!.includes(',01/03/2027,"a, b",01/09/2026,1330.0,1380.0,2'));
  assert.equal((await app.request('/api/admin/export-aircraft.csv', { headers: { cookie: pat.cookie } })).status, 403);
});

test('import reads the file to see which export it is, and restores each one', async () => {
  // Source system with data of every kind.
  const a = setup('2026-08-01');
  const planeA = a.store.listPlanes()[0]!;
  const adminA = await login(a.app, 'boss@club.test', 'correct-horse-battery');
  const patA = await makeUser(a.app, adminA);
  await call(a.app, 'POST', '/api/flights', flightBody(planeA.id, { passengers: 1 }), patA.cookie);
  await call(a.app, 'POST', '/api/bookings', { planeId: planeA.id, start: '2026-09-20T09:00', end: '2026-09-20T11:00', notes: 'trip' }, patA.cookie);
  await call(a.app, 'PUT', '/api/admin/planes/' + planeA.id, { registration: planeA.registration, description: 'Warrior', ratePence: 17000, landingPence: 2500, home: 'EGLK', active: true, isDefault: true, serviceIntervalT10: 500, details: { serial: '28-1', arcExpiry: '2027-03-01' } }, adminA);
  await call(a.app, 'POST', `/api/admin/planes/${planeA.id}/services`, { tachoT10: 13000, doneOn: '2026-08-01' }, adminA);
  const get = async (p: string) => (await a.app.request(p, { headers: { cookie: adminA } })).text();
  const flightsCsv = await get('/api/admin/export.csv'), bookingsCsv = await get('/api/admin/export-bookings.csv'), aircraftCsv = await get('/api/admin/export-aircraft.csv');

  // A fresh system that has the same aircraft registration and pilot name, but nothing else.
  const b = setup('2026-08-01');
  const adminB = await login(b.app, 'boss@club.test', 'correct-horse-battery');
  const patB = await makeUser(b.app, adminB);
  const imp = (csv: string, commit: boolean, extra = {}) => call(b.app, 'POST', '/api/admin/import', { csv, commit, ...extra }, adminB);

  // No aircraft or pilot chosen: the file names them.
  const pf = await imp(flightsCsv, false);
  assert.equal(pf.json.kind, 'flights');
  assert.equal(pf.json.toAdd, 1);
  assert.equal((await imp(flightsCsv, true)).json.committed, true);
  const f = b.store.listFlights()[0]!;
  assert.equal(f.userId, patB.id);
  assert.equal(f.passengers, 1);
  assert.equal((await imp(flightsCsv, false)).json.duplicates, 1, 'importing twice adds nothing');

  const pb = await imp(bookingsCsv, false);
  assert.equal(pb.json.kind, 'bookings');
  assert.equal(pb.json.toAdd, 1);
  await imp(bookingsCsv, true);
  assert.equal(b.store.listBookings('0000-01-01T00:00', '9999-12-31T23:59')[0]!.userId, patB.id);
  assert.equal((await imp(bookingsCsv, false)).json.duplicates, 1);

  const pa = await imp(aircraftCsv, false);
  assert.equal(pa.json.kind, 'aircraft');
  assert.equal(pa.json.toUpdate, 1);
  await imp(aircraftCsv, true);
  const planeB = b.store.listPlanes()[0]!;
  assert.equal(planeB.ratePence, 17000);
  assert.equal(planeB.isDefault, true);
  assert.equal(planeB.details.serial, '28-1');
  assert.equal(b.store.listServices().length, 1);
  assert.equal((await imp(aircraftCsv, false)).json.toUpdate, 0, 'nothing left to update');

  // Unknown names are reported instead of guessed.
  const bad = await imp(flightsCsv.replace('Pat Pilot', 'Nobody Here'), false, {});
  assert.equal(bad.json.toAdd, 0);
  assert.match(bad.json.errors[0].error, /Unknown pilot/);
  // A booking that clashes with an existing one is refused.
  const clash = bookingsCsv.replace('09:00,20/09/2026,11:00', '10:00,20/09/2026,12:00');
  assert.match((await imp(clash, false)).json.errors[0].error, /already booked/);
  assert.equal((await imp(clash, true)).res.status, 400);
});

test('settings export carries no passwords, and importing it restores the settings', async () => {
  const a = setup();
  const adminA = await login(a.app, 'boss@club.test', 'correct-horse-battery');
  await call(a.app, 'PUT', '/api/admin/general', { baseUrl: 'https://flights.example.com/' }, adminA);
  await call(a.app, 'PUT', '/api/admin/smtp', { host: 'smtp.example.com', port: 587, secure: false, user: 'me', pass: 'super-secret-pass', from: 'Log <log@example.com>' }, adminA);
  const csv = await (await a.app.request('/api/admin/export-settings.csv', { headers: { cookie: adminA } })).text();
  assert.ok(csv.startsWith('Setting,Value\n'));
  assert.ok(csv.includes('Public address,https://flights.example.com\n'));
  assert.ok(!csv.includes('super-secret-pass'), 'no passwords in the export');

  const b = setup();
  const adminB = await login(b.app, 'boss@club.test', 'correct-horse-battery');
  const imp = (text: string, commit: boolean) => call(b.app, 'POST', '/api/admin/import', { csv: text, commit }, adminB);
  const prev = await imp(csv, false);
  assert.equal(prev.json.kind, 'settings');
  assert.ok(prev.json.toUpdate >= 5);
  assert.ok(prev.json.items.some((i: any) => i.title === 'SMTP host' && i.detail === 'blank → smtp.example.com'));
  await imp(csv, true);
  assert.equal(b.store.kv('base_url'), 'https://flights.example.com');
  assert.equal(b.store.kv('smtp.host'), 'smtp.example.com');
  assert.equal(b.store.kv('smtp.pass'), null, 'a password is never imported');
  assert.equal((await imp(csv, false)).json.toUpdate, 0, 'nothing left to change');
  // Bad values are listed, not applied.
  const bad = await imp(csv.replace('SMTP port,587', 'SMTP port,abc').replace('SMTP host,smtp.example.com', 'Colour,blue'), false);
  assert.equal(bad.json.errors.length, 2);
  assert.equal((await imp(csv.replace('SMTP port,587', 'SMTP port,abc'), true)).res.status, 400);
  assert.equal((await a.app.request('/api/admin/export-settings.csv')).status, 401);
});


test('restore: inspect, upload, restore from a backup, safety copy, and the sign-in key is kept', async () => {
  const { mkdtempSync, readdirSync, existsSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'fl-restore-'));
  const { store, admin } = setup();
  const sessions = new Sessions('secret');
  const real = createApp({
    store, mailer: new FakeMailer(store, 'secret'), sessions, throttle: new Throttle(),
    secureCookie: false, backupDir: dir, backupKeep: 5, today: () => '2026-08-01',
    publicDir: new URL('../public', import.meta.url).pathname, srcDir: new URL('../src', import.meta.url).pathname,
  });
  const cookie = 'fl_session=' + sessions.issue(admin);
  const plane = store.listPlanes()[0]!;
  const flight = (date: string) => ({ date, from: 'EGLK', to: 'EGLK', offBlocks: '10:00', onBlocks: '11:00', tachoStart: 1, tachoEnd: 2, planeId: plane.id });
  const post = (b: unknown) => call(real, 'POST', '/api/flights', b, cookie);

  assert.equal((await post(flight('2026-07-01'))).res.status, 201);
  const made = await call(real, 'POST', '/api/admin/backups', {}, cookie);
  assert.equal(made.res.status, 201);
  const name = made.json.backups[0].name as string;
  store.setKv('secret_key', 'live-key');

  assert.equal((await post(flight('2026-07-02'))).res.status, 201);
  assert.equal(store.count(), 2);

  const info = await call(real, 'GET', `/api/admin/backups/${name}/info`, undefined, cookie);
  assert.equal(info.json.info.flights, 1);

  assert.equal((await call(real, 'POST', '/api/admin/backups/restore', { name }, cookie)).res.status, 400);
  assert.equal(store.count(), 2);

  const r = await call(real, 'POST', '/api/admin/backups/restore', { name, confirm: 'RESTORE' }, cookie);
  assert.equal(r.res.status, 200, r.text);
  assert.equal(store.count(), 1);
  assert.equal(store.kv('secret_key'), 'live-key');
  assert.match(r.json.safety, /before-restore/);
  assert.ok(existsSync(join(dir, r.json.safety)));

  // The safety copy holds the 2-flight state, so the restore can be undone.
  const undo = await call(real, 'POST', '/api/admin/backups/restore', { name: r.json.safety, confirm: 'RESTORE' }, cookie);
  assert.equal(undo.res.status, 200, undo.text);
  assert.equal(store.count(), 2);

  const send = (body: BodyInit) => real.request('/api/admin/backups/upload', { method: 'POST', headers: { cookie, 'Content-Type': 'application/octet-stream' }, body });
  assert.equal((await send('not a database')).status, 400);
  assert.equal(readdirSync(dir).filter((f) => f.startsWith('upload-')).length, 0);
  const up = await send(readFileSync(join(dir, name)));
  assert.equal(up.status, 200);
  const { token, info: upInfo } = await up.json() as any;
  assert.equal(upInfo.flights, 1);
  const rr = await call(real, 'POST', '/api/admin/backups/restore', { token, confirm: 'RESTORE' }, cookie);
  assert.equal(rr.res.status, 200, rr.text);
  assert.equal(store.count(), 1);
  assert.equal(readdirSync(dir).filter((f) => f.startsWith('upload-')).length, 0);

  assert.equal((await call(real, 'POST', '/api/admin/backups/restore', { name, confirm: 'RESTORE' })).res.status, 401);
});

test('feedback: anyone signed in can send it, the server records their name and the time, only admins can read it', async () => {
  const { app, store } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const patCookie = pat.cookie;

  assert.equal((await call(app, 'POST', '/api/feedback', { category: 'idea', message: 'Email me before a booking' })).res.status, 401);
  // A name or time in the body is ignored: the server uses the signed-in person and its own clock.
  const ok = await call(app, 'POST', '/api/feedback', { category: 'idea', message: '  Email me before a booking  ', userName: 'Someone Else', createdAt: '1999-01-01T00:00' }, patCookie);
  assert.equal(ok.res.status, 201);
  assert.equal(ok.json.feedback.userName, 'Pat Pilot');
  assert.equal(ok.json.feedback.message, 'Email me before a booking');
  assert.match(ok.json.feedback.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  assert.notEqual(ok.json.feedback.createdAt, '1999-01-01T00:00');

  for (const bad of [{ category: 'nonsense', message: 'hello there' }, { category: 'bug', message: '  ' }, { category: 'bug', message: 'x'.repeat(2001) }, { message: 'no category' }]) {
    assert.equal((await call(app, 'POST', '/api/feedback', bad, patCookie)).res.status, 400);
  }

  await call(app, 'POST', '/api/feedback', { category: 'bug', message: 'The picker is slow' }, adminCookie);
  assert.equal((await call(app, 'GET', '/api/admin/feedback', undefined, patCookie)).res.status, 403);
  const list = await call(app, 'GET', '/api/admin/feedback', undefined, adminCookie);
  assert.equal(list.res.status, 200);
  assert.deepEqual(list.json.feedback.map((f: any) => f.message), ['The picker is slow', 'Email me before a booking']);
  // The name is kept as written when the person is deleted.
  store.updateUser(pat.id, { status: 'disabled' });
  assert.equal(store.listFeedback().find((f) => f.message.startsWith('Email'))!.userName, 'Pat Pilot');
});

// A 1x1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('feedback screenshots: kept with the feedback, shown to admins only, checked by their bytes', async () => {
  const { app, store } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);

  const ok = await call(app, 'POST', '/api/feedback', { category: 'bug', message: 'See the picture', images: [{ name: 'shot.png', data: PNG }] }, pat.cookie);
  assert.equal(ok.res.status, 201, ok.text);
  assert.equal(ok.json.feedback.images.length, 1);
  const imgId = ok.json.feedback.images[0].id;

  const get = (id: string, cookie?: string) => app.request('/api/admin/feedback/images/' + id, { headers: cookie ? { cookie } : {} });
  assert.equal((await get(imgId, pat.cookie)).status, 403);
  assert.equal((await get(imgId)).status, 401);
  const res = await get(imgId, adminCookie);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(Buffer.from(await res.arrayBuffer()).toString('base64'), PNG);
  assert.equal((await get('nope', adminCookie)).status, 404);
  const listed = (await call(app, 'GET', '/api/admin/feedback', undefined, adminCookie)).json.feedback[0];
  assert.deepEqual(listed.images.map((i: any) => i.name), ['shot.png']);
  assert.equal(JSON.stringify(listed).includes(PNG), false, 'the list carries no image data');

  const send = (images: unknown) => call(app, 'POST', '/api/feedback', { category: 'bug', message: 'x y z', images }, pat.cookie);
  // Not a picture, whatever it is called or claims to be.
  assert.equal((await send([{ name: 'a.png', data: Buffer.from('<svg onload=alert(1)>').toString('base64') }])).res.status, 400);
  assert.equal((await send([{ name: 'a.png', data: 'not base64!!' }])).res.status, 400);
  assert.equal((await send(Array(4).fill({ name: 'a.png', data: PNG }))).res.status, 400);
  const big = Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.alloc(4 * 1024 * 1024)]).toString('base64');
  assert.equal((await send([{ name: 'big.png', data: big }])).res.status, 400);
  assert.equal(store.listFeedback().length, 1, 'refused feedback leaves nothing behind');

  // Deleting the feedback deletes its pictures.
  assert.equal((await call(app, 'DELETE', '/api/admin/feedback/' + listed.id, undefined, adminCookie)).res.status, 200);
  assert.equal((await get(imgId, adminCookie)).status, 404);
});

test('feedback: an admin can acknowledge, un-acknowledge, edit and delete it; nobody else can', async () => {
  const { app, store } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const sent = await call(app, 'POST', '/api/feedback', { category: 'idea', message: 'Add reminders' }, pat.cookie);
  const id = sent.json.feedback.id;
  assert.equal(store.getFeedback(id)!.acknowledgedAt, null);

  for (const [m, path, body] of [['POST', `/api/admin/feedback/${id}/acknowledge`, {}], ['PUT', `/api/admin/feedback/${id}`, { category: 'bug', message: 'changed' }], ['DELETE', `/api/admin/feedback/${id}`, undefined]] as const) {
    assert.equal((await call(app, m, path, body, pat.cookie)).res.status, 403, m);
  }
  assert.equal(store.getFeedback(id)!.message, 'Add reminders');

  const ack = await call(app, 'POST', `/api/admin/feedback/${id}/acknowledge`, { acknowledged: true }, adminCookie);
  assert.equal(ack.json.feedback.acknowledgedBy, 'Administrator');
  assert.match(ack.json.feedback.acknowledgedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  const un = await call(app, 'POST', `/api/admin/feedback/${id}/acknowledge`, { acknowledged: false }, adminCookie);
  assert.equal(un.json.feedback.acknowledgedAt, null);

  const ed = await call(app, 'PUT', `/api/admin/feedback/${id}`, { category: 'bug', message: 'Add booking reminders' }, adminCookie);
  assert.equal(ed.res.status, 200);
  assert.equal(ed.json.feedback.category, 'bug');
  assert.equal(ed.json.feedback.message, 'Add booking reminders');
  assert.ok(ed.json.feedback.editedAt);
  assert.equal(ed.json.feedback.userName, 'Pat Pilot', 'the sender is not changed by an edit');
  assert.equal((await call(app, 'PUT', `/api/admin/feedback/${id}`, { category: 'bug', message: '' }, adminCookie)).res.status, 400);

  assert.equal((await call(app, 'DELETE', `/api/admin/feedback/${id}`, undefined, adminCookie)).res.status, 200);
  assert.equal(store.getFeedback(id), null);
  assert.equal((await call(app, 'DELETE', `/api/admin/feedback/${id}`, undefined, adminCookie)).res.status, 404);
});

test('about box: anyone signed in can read it, only an admin can change the creator and biography', async () => {
  const { app } = setup();
  assert.equal((await call(app, 'GET', '/api/about')).res.status, 401);
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const first = await call(app, 'GET', '/api/about', undefined, pat.cookie);
  assert.equal(first.res.status, 200);
  assert.equal(first.json.created, '2026-11-26');
  assert.ok(first.json.creator && first.json.bio);

  assert.equal((await call(app, 'PUT', '/api/admin/general', { baseUrl: '', aboutCreator: 'Someone', aboutBio: 'x' }, pat.cookie)).res.status, 403);
  const put = await call(app, 'PUT', '/api/admin/general', { baseUrl: '', aboutCreator: 'Sam Hill', aboutBio: 'Pilot and tinkerer.\nBuilt this at home.' }, adminCookie);
  assert.equal(put.res.status, 200, put.text);
  const now = (await call(app, 'GET', '/api/about', undefined, pat.cookie)).json;
  assert.equal(now.creator, 'Sam Hill');
  assert.equal(now.bio, 'Pilot and tinkerer.\nBuilt this at home.');
  assert.equal((await call(app, 'PUT', '/api/admin/general', { baseUrl: '', aboutCreator: '  ', aboutBio: 'x' }, adminCookie)).res.status, 400);
  assert.equal((await call(app, 'PUT', '/api/admin/general', { baseUrl: '', aboutCreator: 'Sam', aboutBio: 'x'.repeat(1001) }, adminCookie)).res.status, 400);
  // Saving the public address alone leaves the About text as it was.
  await call(app, 'PUT', '/api/admin/general', { baseUrl: 'https://flights.example.com' }, adminCookie);
  assert.equal((await call(app, 'GET', '/api/about', undefined, pat.cookie)).json.creator, 'Sam Hill');
});

test('API answers, including CSV exports, tell browsers and proxies not to cache them', async () => {
  const { app } = setup();
  const cookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  for (const path of ['/api/admin/export.csv', '/api/admin/reports/users.csv', '/api/state', '/api/admin/users']) {
    const r = await call(app, 'GET', path, undefined, cookie);
    assert.equal(r.res.status, 200, path);
    assert.equal(r.res.headers.get('cache-control'), 'no-store', path);
  }
  assert.equal((await call(app, 'GET', '/api/state')).res.headers.get('cache-control'), 'no-store'); // signed out too
});

test('audit log: sign in and out, bookings, flights, and admin-only access', async () => {
  const { app, store } = setup();
  const bad = await call(app, 'POST', '/api/login', { email: 'boss@club.test', password: 'wrong-password-here' });
  assert.equal(bad.res.status, 401);
  const unknown = await call(app, 'POST', '/api/login', { email: 'nobody@club.test', password: 'whatever-it-is' });
  assert.equal(unknown.res.status, 401);
  const admin = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, admin);
  const plane = store.listPlanes()[0]!;
  const b = await call(app, 'POST', '/api/bookings', { planeId: plane.id, start: '2026-08-05T10:00', end: '2026-08-05T12:00' }, pat.cookie);
  assert.equal(b.res.status, 201, b.text);
  const del = await call(app, 'DELETE', `/api/bookings/${b.json.booking.id}`, undefined, pat.cookie);
  assert.equal(del.res.status, 200);
  // A request that fails is not recorded as a change.
  const none = await call(app, 'DELETE', '/api/bookings/nope', undefined, pat.cookie);
  assert.equal(none.res.status, 404);
  await call(app, 'POST', '/api/logout', {}, pat.cookie);

  const r = await call(app, 'GET', '/api/admin/audit?limit=200', undefined, admin);
  assert.equal(r.res.status, 200, r.text);
  const actions = r.json.entries.map((e: any) => e.action) as string[];
  for (const a of ['auth.login-failed', 'auth.login', 'user.create', 'user.invite', 'auth.register', 'calendar.booking-create', 'calendar.booking-delete', 'auth.logout']) assert.ok(actions.includes(a), `missing ${a}: ${actions}`);
  assert.equal(actions.filter((a) => a === 'calendar.booking-delete').length, 1);
  assert.ok(r.json.entries.find((e: any) => e.action === 'auth.login-failed' && /No account/.test(e.detail)));
  const made = r.json.entries.find((e: any) => e.action === 'calendar.booking-create');
  assert.equal(made.userName, 'Pat Pilot');
  assert.match(made.detail, new RegExp(plane.registration));
  // No password or token ever lands in the log.
  assert.ok(!/another-long-password|correct-horse|invite=/.test(JSON.stringify(r.json.entries)));

  const cal = await call(app, 'GET', '/api/admin/audit?category=calendar', undefined, admin);
  assert.ok(cal.json.entries.length === 2 && cal.json.entries.every((e: any) => e.action.startsWith('calendar.')));
  const search = await call(app, 'GET', '/api/admin/audit?q=Pat', undefined, admin);
  assert.ok(search.json.entries.length > 0 && search.json.total === search.json.entries.length);
  const csv = await call(app, 'GET', '/api/admin/audit.csv', undefined, admin);
  assert.match(csv.text, /calendar\.booking-create/);

  // Only administrators may read it, and the export is itself recorded.
  const pat2 = await login(app, 'pat@club.test', 'another-long-password');
  assert.equal((await call(app, 'GET', '/api/admin/audit', undefined, pat2)).res.status, 403);
});

test('audit log keeps entries for people who no longer exist, and old entries can be pruned', () => {
  const store = new Store(':memory:');
  store.audit({ userId: 'gone', userName: 'Old Pilot', action: 'flight.create', detail: 'x' });
  assert.equal(store.listAudit({}).total, 1);
  assert.equal(store.listAudit({ userId: 'gone' }).total, 1);
  store.pruneAudit(-1);
  assert.equal(store.listAudit({ category: 'flight' }).total, 0);
});

test('notes on tacho gaps: admin only, saved, cleared, and kept with the flight', async () => {
  const { app, store } = setup();
  const admin = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, admin);
  const plane = store.listPlanes()[0]!;
  const fl = (n: number, s: number, e: number) => ({ planeId: plane.id, date: '2026-07-0' + n, from: 'EGLK', to: 'EGLK', off: '10:00', on: '11:00', takeoff: '10:05', land: '10:55', tachoStart: s, tachoEnd: e, landings: 1 });
  const a = await call(app, 'POST', '/api/flights', fl(1, 100, 101), admin);
  const b = await call(app, 'POST', '/api/flights', fl(2, 105, 106), admin);
  assert.equal(b.res.status, 201, b.text);
  const id = b.json.flight.id;
  assert.equal((await call(app, 'PUT', `/api/admin/gap-notes/${id}`, { note: '  Club trip, ask Iain  ' }, admin)).res.status, 200);
  assert.deepEqual((await call(app, 'GET', '/api/admin/gap-notes', undefined, admin)).json.notes, { [id]: 'Club trip, ask Iain' });
  assert.equal((await call(app, 'PUT', `/api/admin/gap-notes/${id}`, { note: 'x'.repeat(1001) }, admin)).res.status, 400);
  assert.equal((await call(app, 'PUT', '/api/admin/gap-notes/nope', { note: 'x' }, admin)).res.status, 404);
  assert.equal((await call(app, 'PUT', `/api/admin/gap-notes/${id}`, { note: 'no' }, pat.cookie)).res.status, 403);
  assert.equal((await call(app, 'PUT', `/api/admin/gap-notes/${id}`, { note: '' }, admin)).res.status, 200);
  assert.deepEqual((await call(app, 'GET', '/api/admin/gap-notes', undefined, admin)).json.notes, {});
  void a;
});

test('LogTen: a pilot prepares and marks their own flights; edits show as changed; others are refused', async () => {
  const { app, store } = setup();
  const admin = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, admin);
  const plane = store.listPlanes()[0]!;
  const body = { planeId: plane.id, date: '2026-06-20', from: 'EGLK', to: 'EGHO', off: '11:06', on: '11:37', takeoff: '11:13', land: '11:35', tachoStart: 12981, tachoEnd: 12986, landings: 0 };
  const mine = await call(app, 'POST', '/api/flights', { ...body, nightLandings: 1 }, pat.cookie);
  assert.equal(mine.res.status, 201, mine.text);
  assert.equal(mine.json.flight.dayLandings, 1, 'defaults to one day landing');
  assert.equal(mine.json.flight.nightLandings, 1);
  const bad = await call(app, 'POST', '/api/flights', { ...body, dayLandings: 99 }, pat.cookie);
  assert.equal(bad.res.status, 400);
  const theirs = await call(app, 'POST', '/api/flights', { ...body, userId: admin && store.listUsers().find((u) => u.role === 'admin')!.id }, admin);
  const id = mine.json.flight.id;

  const prep = await call(app, 'POST', '/api/logten/links', { ids: [id, theirs.json.flight.id] }, pat.cookie);
  assert.equal(prep.res.status, 200, prep.text);
  assert.equal(prep.json.count, 1);
  assert.equal(prep.json.skipped.length, 1);
  assert.match(prep.json.warnings[0], /no ICAO type code/);
  const pkg = JSON.parse(decodeURIComponent(prep.json.links[0].url.split('package=')[1]));
  assert.equal(pkg.entities[0].flight_key, 'flightlog:' + id);
  assert.equal(pkg.entities[0].flight_nightLandings, 1);
  assert.equal(pkg.entities[0].flight_remarks, 'Imported from Flight Log');

  assert.deepEqual((await call(app, 'GET', '/api/logten/status', undefined, pat.cookie)).json.status, {});
  assert.equal((await call(app, 'POST', '/api/logten/sent', { ids: [id] }, pat.cookie)).res.status, 200);
  assert.deepEqual((await call(app, 'GET', '/api/logten/status', undefined, pat.cookie)).json.status, { [id]: 'sent' });
  // Changing something LogTen holds flags it; changing something it does not hold does not.
  await call(app, 'PUT', `/api/flights/${id}`, { ...body, nightLandings: 1, land: '11:36' }, pat.cookie);
  assert.deepEqual((await call(app, 'GET', '/api/logten/status', undefined, pat.cookie)).json.status, { [id]: 'changed' });
  await call(app, 'POST', '/api/logten/sent', { ids: [id] }, pat.cookie);
  assert.deepEqual((await call(app, 'GET', '/api/logten/status', undefined, pat.cookie)).json.status, { [id]: 'sent' });

  // Editing a flight from a form that does not send the counts keeps them.
  const keep = await call(app, 'PUT', `/api/flights/${id}`, { ...body, land: '11:36' }, pat.cookie);
  assert.equal(keep.json.flight.nightLandings, 1);
  const audit = await call(app, 'GET', '/api/admin/audit?category=logten', undefined, admin);
  assert.deepEqual(audit.json.entries.map((e: any) => e.action).sort(), ['logten.prepare', 'logten.sent', 'logten.sent']);
});

test('passenger names: kept for the pilot and admins, hidden from other pilots, raise the passenger count, and go to LogTen', async () => {
  const { app, store } = setup();
  const admin = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, admin);
  const sam = await makeUser(app, admin, 'sam@club.test', 'Sam Spare');
  const plane = store.listPlanes()[0]!;
  const body = { planeId: plane.id, date: '2026-06-20', from: 'EGLK', to: 'EGHO', off: '10:06', on: '10:37', takeoff: '10:13', land: '10:35', tachoStart: 12981, tachoEnd: 12986, landings: 0 };
  const r = await call(app, 'POST', '/api/flights', { ...body, passengers: 0, crew: [' Alex A ', '', 'Chris C'] }, pat.cookie);
  assert.equal(r.res.status, 201, r.text);
  assert.deepEqual(r.json.flight.crew, ['Alex A', '', 'Chris C']);
  assert.equal(r.json.flight.passengers, 2, 'two named passengers');
  const id = r.json.flight.id;
  const seenBySam = (await call(app, 'GET', '/api/state', undefined, sam.cookie)).json.flights.find((f: any) => f.id === id);
  assert.ok(seenBySam && !('crew' in seenBySam), 'another pilot does not see the names');
  assert.deepEqual((await call(app, 'GET', '/api/state', undefined, pat.cookie)).json.flights.find((f: any) => f.id === id).crew, ['Alex A', '', 'Chris C']);
  assert.deepEqual((await call(app, 'GET', '/api/state', undefined, admin)).json.flights.find((f: any) => f.id === id).crew, ['Alex A', '', 'Chris C']);
  // A form that does not send the names keeps them.
  assert.deepEqual((await call(app, 'PUT', `/api/flights/${id}`, { ...body, passengers: 2 }, pat.cookie)).json.flight.crew, ['Alex A', '', 'Chris C']);
  const prep = await call(app, 'POST', '/api/logten/links', { ids: [id] }, pat.cookie);
  const e = JSON.parse(decodeURIComponent(prep.json.links[0].url.split('package=')[1])).entities[0];
  assert.equal(e.flight_selectedCrewPIC, 'Pat Pilot');
  assert.equal(e.flight_selectedCrewCustom1, 'Alex A');
  assert.ok(!('flight_selectedCrewCustom2' in e));
  assert.equal(e.flight_selectedCrewCustom3, 'Chris C');
  assert.equal(e.flight_paxCount, 2);
});

test('LogTen field mappings: administrators only, validated, saved, applied to what is sent, and reset', async () => {
  const { app, store } = setup();
  const admin = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, admin);
  assert.equal((await call(app, 'GET', '/api/admin/logten/fields', undefined, pat.cookie)).res.status, 403);
  assert.equal((await call(app, 'PUT', '/api/admin/logten/mapping', { reset: true }, pat.cookie)).res.status, 403);
  const got = await call(app, 'GET', '/api/admin/logten/fields', undefined, admin);
  assert.equal(got.json.custom, false);
  assert.ok(got.json.fields.length > 50 && got.json.sources.length > 20);
  assert.equal(got.json.mapping.flight_pic, 'picTime');
  const bad = await call(app, 'PUT', '/api/admin/logten/mapping', { mapping: { ...got.json.mapping, flight_tachStart: 'offBlocks' } }, admin);
  assert.equal(bad.res.status, 400);
  const nodate = await call(app, 'PUT', '/api/admin/logten/mapping', { mapping: { ...got.json.mapping, flight_flightDate: '' } }, admin);
  assert.equal(nodate.res.status, 400);
  const plane = store.listPlanes()[0]!;
  const f = await call(app, 'POST', '/api/flights', { planeId: plane.id, date: '2026-06-20', from: 'EGLK', to: 'EGHO', off: '11:06', on: '11:37', takeoff: '11:13', land: '11:35', tachoStart: 12981, tachoEnd: 12986, landings: 0, notes: 'circuits' }, pat.cookie);
  const link = async () => decodeURIComponent((await call(app, 'POST', '/api/logten/links', { ids: [f.json.flight.id] }, pat.cookie)).json.links[0].url);
  assert.ok((await link()).includes('Imported from Flight Log'));
  const saved = await call(app, 'PUT', '/api/admin/logten/mapping', { mapping: { ...got.json.mapping, flight_remarks: 'route' } }, admin);
  assert.equal(saved.res.status, 200);
  const after = await link();
  assert.ok(after.includes('EGLK \u2013 EGHO') || after.includes('EGLK – EGHO'), after);
  assert.ok(!after.includes('Imported from Flight Log'), after);
  assert.equal((await call(app, 'GET', '/api/admin/logten/fields', undefined, admin)).json.custom, true);
  // the administrator's own LogTen fields: validated, listed, and sent
  const dup = await call(app, 'PUT', '/api/admin/logten/mapping', { mapping: got.json.mapping, ownFields: [{ key: 'flight_remarks', label: 'x' }] }, admin);
  assert.equal(dup.res.status, 400);
  const odd = await call(app, 'PUT', '/api/admin/logten/mapping', { mapping: got.json.mapping, ownFields: [{ key: 'notAField', label: 'x' }] }, admin);
  assert.equal(odd.res.status, 400);
  const own = await call(app, 'PUT', '/api/admin/logten/mapping', { mapping: { ...got.json.mapping, flight_clubNumber: 'registration' }, ownFields: [{ key: 'flight_clubNumber', label: 'Club number', type: 'text' }] }, admin);
  assert.equal(own.res.status, 200, own.text);
  assert.ok((await link()).includes('"flight_clubNumber":"G-'));
  const listed = (await call(app, 'GET', '/api/admin/logten/fields', undefined, admin)).json;
  assert.equal(listed.fields.find((x: any) => x.key === 'flight_clubNumber').category, 'My own fields');
  assert.equal(listed.mapping.flight_clubNumber, 'registration');
  await call(app, 'PUT', '/api/admin/logten/mapping', { reset: true }, admin);
  assert.ok((await link()).includes('Imported from Flight Log'));
  assert.ok(!(await call(app, 'GET', '/api/admin/logten/fields', undefined, admin)).json.fields.some((x: any) => x.key === 'flight_clubNumber'));
  const audit = await call(app, 'GET', '/api/admin/audit?category=settings', undefined, admin);
  assert.ok(audit.json.entries.some((e: any) => e.action === 'settings.logten-mapping'));
});

test('saved passengers: remembered from flights, private to each pilot, and removable', async () => {
  const { app, store } = setup();
  const admin = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, admin);
  const sam = await makeUser(app, admin, 'sam@club.test', 'Sam Spare');
  const plane = store.listPlanes()[0]!;
  const body = { planeId: plane.id, date: '2026-06-20', from: 'EGLK', to: 'EGHO', off: '10:06', on: '10:37', takeoff: '10:13', land: '10:35', tachoStart: 12981, tachoEnd: 12986, landings: 0 };
  assert.equal((await call(app, 'POST', '/api/flights', { ...body, passengers: 0, crew: ['Alex A', '', 'Chris C', 'Not A Passenger'] }, pat.cookie)).res.status, 201);
  assert.deepEqual((await call(app, 'GET', '/api/passengers', undefined, pat.cookie)).json.passengers, ['Alex A', 'Chris C']);
  assert.deepEqual((await call(app, 'GET', '/api/passengers', undefined, sam.cookie)).json.passengers, []);
  const del = await call(app, 'DELETE', '/api/passengers', { name: 'alex a' }, pat.cookie);
  assert.deepEqual(del.json.passengers, ['Chris C']);
  // a removed name stays removed until it is entered again
  assert.deepEqual((await call(app, 'GET', '/api/passengers', undefined, pat.cookie)).json.passengers, ['Chris C']);
  assert.equal((await call(app, 'POST', '/api/flights', { ...body, passengers: 0, crew: ['Alex A'] }, pat.cookie)).res.status, 201);
  assert.deepEqual((await call(app, 'GET', '/api/passengers', undefined, pat.cookie)).json.passengers, ['Alex A', 'Chris C']);
});
test('a flight keeps its flight type, and an unknown one falls back to PIC', async () => {
  const { app, store } = setup();
  const plane = store.listPlanes()[0]!;
  const cookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const a = await call(app, 'POST', '/api/flights', flightBody(plane.id, { capacity: 'dualReceived' }), cookie);
  assert.equal(a.res.status, 201, a.text);
  assert.equal(a.json.flight.capacity, 'dualReceived');
  const b = await call(app, 'POST', '/api/flights', flightBody(plane.id, { capacity: 'nonsense', date: '2026-09-04' }), cookie);
  assert.equal(b.json.flight.capacity, 'pic');
});

test('notice board: everyone reads what is showing today, pinned first; only admins manage it, and the text is cleaned', async () => {
  const { app } = setup('2026-08-01');
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const add = (b: object) => call(app, 'POST', '/api/admin/notices', b, adminCookie);
  const old = await add({ title: 'Old news', body: '<p>gone</p>', activeFrom: '2026-07-01', activeTo: '2026-07-31' });
  assert.equal(old.res.status, 201, old.text);
  const now = await add({ title: 'Fuel price', body: '<p>Avgas is <b>£2.80</b><script>alert(1)</script><img src=x onerror=alert(1)></p>', activeFrom: '2026-07-20' });
  const pinned = await add({ title: 'Runway works', body: '<p onclick="x">Use <a href="javascript:alert(1)">26</a> <a href="https://club.test/notam">NOTAM</a></p>', activeFrom: '2026-07-01', activeTo: '2026-08-10', pinned: true });
  await add({ title: 'Christmas party', activeFrom: '2026-12-01' });
  assert.equal(now.json.notice.body, '<p>Avgas is <strong>£2.80</strong></p>');
  assert.equal(pinned.json.notice.body, '<p>Use 26 <a href="https://club.test/notam" target="_blank" rel="noopener noreferrer nofollow">NOTAM</a></p>');

  const seen = await call(app, 'GET', '/api/notices', undefined, pat.cookie);
  assert.equal(seen.res.status, 200);
  assert.deepEqual(seen.json.notices.map((n: any) => n.title), ['Runway works', 'Fuel price']); // pinned first; expired and future ones hidden
  assert.equal(seen.json.notices[0].author, 'Administrator');

  for (const [m, p, b] of [['GET', '/api/admin/notices'], ['POST', '/api/admin/notices', { title: 'x' }], ['PUT', '/api/admin/notices/' + now.json.notice.id, { title: 'x' }], ['DELETE', '/api/admin/notices/' + now.json.notice.id]] as const)
    assert.equal((await call(app, m, p, b, pat.cookie)).res.status, 403, `${m} ${p}`);

  const all = (await call(app, 'GET', '/api/admin/notices', undefined, adminCookie)).json.notices;
  assert.deepEqual(all.map((n: any) => [n.title, n.state]), [['Runway works', 'active'], ['Christmas party', 'scheduled'], ['Fuel price', 'active'], ['Old news', 'expired']]);
  assert.equal((await add({ title: '' })).res.status, 400);
  assert.equal((await add({ title: 'Backwards', activeFrom: '2026-08-05', activeTo: '2026-08-01' })).res.status, 400);
  const ed = await call(app, 'PUT', '/api/admin/notices/' + now.json.notice.id, { title: 'Fuel price (updated)', body: '<p>£2.85</p>', activeFrom: '2026-07-20', pinned: true }, adminCookie);
  assert.equal(ed.res.status, 200);
  assert.equal(ed.json.notice.createdAt, now.json.notice.createdAt);
  assert.equal((await call(app, 'DELETE', '/api/admin/notices/' + old.json.notice.id, undefined, adminCookie)).res.status, 200);
  const audit = (await call(app, 'GET', '/api/admin/audit', undefined, adminCookie)).json.entries.map((e: any) => e.action);
  assert.ok(audit.includes('notice.create') && audit.includes('notice.update') && audit.includes('notice.delete'));
});

test('defects: pilots report and edit their own but cannot delete or set the status; admins manage, comment and rectify', async () => {
  const { app, store, mailer } = setup('2026-08-01');
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const sam = await makeUser(app, adminCookie, 'sam@club.test', 'Sam');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f20000000049454e44ae426082', 'hex').toString('base64');
  const report = { planeId: plane.id, reportedAt: '2026-07-30T10:15', title: 'Left landing light inoperative', description: '<p>Found on <b>pre-flight</b>.<script>x</script></p>', category: 'electrical', severity: 'restricted', phase: 'preflight', tacho: '1216.4', techlogRef: 'TL-042' };
  mailer.sent.length = 0;
  const r = await call(app, 'POST', '/api/defects', { ...report, status: 'rectified', images: [{ name: 'light.png', data: png }] }, pat.cookie);
  assert.equal(r.res.status, 201, r.text);
  const id = r.json.defect.id;
  assert.equal(r.json.defect.status, 'reported', 'a pilot cannot set the status');
  assert.equal(r.json.defect.reporterName, 'Pat Pilot');
  assert.equal(r.json.defect.description, '<p>Found on <strong>pre-flight</strong>.</p>');
  assert.equal(r.json.defect.tachoT10, 12164);
  assert.equal(r.json.defect.location, plane.home, 'where it is defaults to its home airfield');
  assert.equal(r.json.images.length, 1);
  assert.equal(mailer.sent.length, 1, 'the administrators are told');
  assert.match(mailer.sent[0]!.subject, /Defect on .*Left landing light inoperative/);
  assert.match(mailer.sent[0]!.text, /Flyable with restrictions/);
  assert.match(mailer.sent[0]!.html ?? '', /New defect on/);
  assert.match(mailer.sent[0]!.html ?? '', /<strong>pre-flight<\/strong>/, 'the sanitised description is kept as HTML');
  assert.doesNotMatch(mailer.sent[0]!.html ?? '', /<script>/);

  // Everyone who can book the aircraft sees it, and its photo; the warning reaches the calendar.
  const list = (await call(app, 'GET', '/api/defects', undefined, sam.cookie)).json.defects;
  assert.deepEqual(list.map((d: any) => [d.title, d.status, d.reporterName, d.mine]), [['Left landing light inoperative', 'reported', 'Pat Pilot', false]]);
  assert.equal((await call(app, 'GET', '/api/defects/images/' + r.json.images[0].id, undefined, sam.cookie)).res.status, 200);
  assert.deepEqual((await call(app, 'GET', '/api/state', undefined, sam.cookie)).json.defectWarnings.map((w: any) => w.severity), ['restricted']);
  assert.equal((await call(app, 'GET', '/api/state', undefined, adminCookie)).json.newDefects, 1);

  // Sam cannot change Pat's report; nobody but an admin deletes or comments.
  assert.equal((await call(app, 'PUT', '/api/defects/' + id, { ...report, title: 'Hijack' }, sam.cookie)).res.status, 403);
  assert.equal((await call(app, 'DELETE', '/api/defects/' + id, undefined, pat.cookie)).res.status, 403);
  assert.equal((await call(app, 'POST', `/api/defects/${id}/comments`, { body: 'me too' }, pat.cookie)).res.status, 403);
  assert.equal((await call(app, 'POST', '/api/defects', { ...report, severity: 'catastrophic' }, pat.cookie)).res.status, 400);
  assert.equal((await call(app, 'POST', '/api/defects', { ...report, title: '' }, pat.cookie)).res.status, 400);
  assert.equal((await call(app, 'POST', '/api/defects', { ...report, reportedAt: '2099-01-01T10:00' }, pat.cookie)).res.status, 400);

  // Pat corrects the report; the status stays.
  const ed = await call(app, 'PUT', '/api/defects/' + id, { ...report, severity: 'unserviceable', status: 'rectified' }, pat.cookie);
  assert.equal(ed.res.status, 200, ed.text);
  assert.equal(ed.json.defect.severity, 'unserviceable');
  assert.equal(ed.json.defect.status, 'reported');

  // The admin works it: acknowledged, a comment, scheduled, then rectified with when, by whom and the CRS.
  const admin = (extra: object) => call(app, 'PUT', '/api/defects/' + id, { ...report, severity: 'unserviceable', ...extra }, adminCookie);
  assert.equal((await admin({ status: 'acknowledged' })).res.status, 200);
  const cm = await call(app, 'POST', `/api/defects/${id}/comments`, { body: 'Bulb ordered.' }, adminCookie);
  assert.equal(cm.res.status, 201);
  assert.equal((await admin({ status: 'scheduled', scheduledFor: '2026-08-05' })).json.defect.scheduledFor, '2026-08-05');
  assert.equal((await admin({ status: 'rectified' })).res.status, 200); // when and by whom default to now and the admin
  const done = await admin({ status: 'rectified', rectifiedAt: '2026-08-05T14:30', rectifiedBy: 'Blackbushe Aero Engineering', rectification: 'Replaced bulb, tested OK.', crsRef: 'CRS 1234' });
  assert.equal(done.res.status, 200, done.text);
  assert.deepEqual([done.json.defect.status, done.json.defect.rectifiedAt, done.json.defect.rectifiedBy, done.json.defect.crsRef], ['rectified', '2026-08-05T14:30', 'Blackbushe Aero Engineering', 'CRS 1234']);
  assert.deepEqual(done.json.comments.map((c: any) => [c.kind, c.body]), [
    ['status', 'Status changed from Reported to Acknowledged.'],
    ['comment', 'Bulb ordered.'],
    ['status', 'Status changed from Acknowledged to Scheduled for repair, for 05/08/2026.'],
    ['status', `Status changed from Scheduled for repair to Rectified: ${done.json.comments[3].body.match(/: (.*) by/)[1]} by Administrator.`],
  ]);
  assert.equal(done.json.defect.closed, true);
  // Comments are read-only for pilots, who can see them.
  assert.equal((await call(app, 'GET', '/api/defects/' + id, undefined, pat.cookie)).json.comments.length, 4);

  // Closed: Pat can no longer change it; the warning is gone.
  const late = await call(app, 'PUT', '/api/defects/' + id, report, pat.cookie);
  assert.equal(late.res.status, 403);
  assert.match(late.json.error, /closed/);
  assert.deepEqual((await call(app, 'GET', '/api/state', undefined, sam.cookie)).json.defectWarnings, []);

  // An aircraft with defects keeps its history: it cannot be deleted.
  assert.equal((await call(app, 'DELETE', '/api/admin/planes/' + plane.id, undefined, adminCookie)).res.status, 409);
  // The admin can delete a comment and the defect.
  assert.equal((await call(app, 'DELETE', '/api/defects/comments/' + cm.json.comments.find((c: any) => c.kind === 'comment').id, undefined, adminCookie)).res.status, 200);
  assert.equal((await call(app, 'DELETE', '/api/defects/' + id, undefined, adminCookie)).res.status, 200);
  assert.equal(store.listDefects().length, 0);
  const audit = (await call(app, 'GET', '/api/admin/audit', undefined, adminCookie)).json.entries.map((e: any) => e.action);
  for (const a of ['defect.create', 'defect.update', 'defect.comment', 'defect.comment-delete', 'defect.delete']) assert.ok(audit.includes(a), a);
});

test('defects on an aircraft pilots cannot book are hidden from them, except their own; photos are limited and checked', async () => {
  const { app, store } = setup('2026-08-01');
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const tracked = (await call(app, 'POST', '/api/admin/planes', { registration: 'G-ABCF', description: '', ratePence: 100, landingPence: 10, home: 'EGLK', active: true, bookable: false }, adminCookie)).json.plane;
  const base = { reportedAt: '2026-07-30T10:15', title: 'Scratch', severity: 'minor', category: 'airframe' };
  assert.equal((await call(app, 'POST', '/api/defects', { ...base, planeId: tracked.id }, pat.cookie)).res.status, 400);
  const a = await call(app, 'POST', '/api/defects', { ...base, planeId: tracked.id }, adminCookie);
  assert.equal(a.res.status, 201);
  assert.equal((await call(app, 'GET', '/api/defects', undefined, pat.cookie)).json.defects.length, 0);
  assert.equal((await call(app, 'GET', '/api/defects/' + a.json.defect.id, undefined, pat.cookie)).res.status, 404);
  const plane = store.listPlanes().find((p) => p.bookable)!;
  assert.equal((await call(app, 'POST', '/api/defects', { ...base, planeId: plane.id, images: [{ name: 'x.png', data: Buffer.from('not an image').toString('base64') }] }, pat.cookie)).res.status, 400);
  assert.equal(store.listDefects().length, 1, 'a bad photo saves nothing');
});

test('notice photos and videos: admins upload them, everyone sees them while the notice shows, videos play in parts, unused ones go', async () => {
  const { app, store } = setup('2026-08-01');
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const upload = (bytes: Uint8Array, type: string, cookie: string, name = 'clip.mp4') =>
    app.request('/api/admin/notices/media', { method: 'POST', headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent(name), cookie }, body: bytes });
  const png = new Uint8Array(Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f20000000049454e44ae426082', 'hex'));
  const mp4 = new Uint8Array(4000); mp4.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); for (let i = 12; i < mp4.length; i++) mp4[i] = i % 251;

  assert.equal((await upload(png, 'image/png', pat.cookie)).status, 403);
  assert.equal((await upload(new Uint8Array(Buffer.from('<script>alert(1)</script>')), 'image/png', adminCookie)).status, 400);
  const pic = await (await upload(png, 'image/png', adminCookie, 'hangar.png')).json() as any;
  const vid = await (await upload(mp4, 'video/mp4', adminCookie)).json() as any;
  assert.deepEqual([pic.media.kind, pic.media.mime, vid.media.kind, vid.media.mime], ['image', 'image/png', 'video', 'video/mp4']);

  // Before it is in a notice, only admins can see an upload.
  assert.equal((await call(app, 'GET', pic.media.url, undefined, pat.cookie)).res.status, 404);
  assert.equal((await call(app, 'GET', pic.media.url, undefined, adminCookie)).res.status, 200);

  const body = `<p>The hangar:</p><p><img src="${pic.media.url}" alt="Hangar" data-size="l"></p><p><video src="${vid.media.url}" data-size="full"></video></p>`;
  const n = await call(app, 'POST', '/api/admin/notices', { title: 'Open day', body, activeFrom: '2026-07-30' }, adminCookie);
  assert.equal(n.res.status, 201, n.text);
  assert.match(n.json.notice.body, /<img src="\/api\/notices\/media\/[0-9a-f-]+" alt="Hangar" data-size="l">/);
  assert.match(n.json.notice.body, /<video src="\/api\/notices\/media\/[0-9a-f-]+" data-size="full" controls preload="metadata" playsinline><\/video>/);
  const got = await app.request(pic.media.url, { headers: { cookie: pat.cookie } });
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');

  // A video is fetched in parts.
  const part = await app.request(vid.media.url, { headers: { cookie: pat.cookie, range: 'bytes=100-199' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 100-199/4000');
  assert.deepEqual(new Uint8Array(await part.arrayBuffer()), mp4.subarray(100, 200));
  assert.equal((await app.request(vid.media.url, { headers: { cookie: pat.cookie, range: 'bytes=3990-' } })).headers.get('content-range'), 'bytes 3990-3999/4000');
  assert.equal((await app.request(vid.media.url, { headers: { cookie: pat.cookie, range: 'bytes=5000-' } })).status, 416);

  // Once the notice is scheduled for later, pilots no longer see its media.
  await call(app, 'PUT', '/api/admin/notices/' + n.json.notice.id, { title: 'Open day', body, activeFrom: '2026-09-01' }, adminCookie);
  assert.equal((await call(app, 'GET', pic.media.url, undefined, pat.cookie)).res.status, 404);

  // Taking the video out of the text deletes it; deleting the notice deletes the rest.
  await call(app, 'PUT', '/api/admin/notices/' + n.json.notice.id, { title: 'Open day', body: `<p><img src="${pic.media.url}"></p>`, activeFrom: '2026-07-30' }, adminCookie);
  assert.equal(store.noticeMediaInfo(vid.media.id), null);
  assert.ok(store.noticeMediaInfo(pic.media.id));
  // A notice with only a photo is not empty.
  assert.match((await call(app, 'GET', '/api/notices', undefined, pat.cookie)).json.notices[0].body, /<img /);
  await call(app, 'DELETE', '/api/admin/notices/' + n.json.notice.id, undefined, adminCookie);
  assert.equal(store.noticeMediaInfo(pic.media.id), null);
});

test('notice board pages', async () => {
  const { app } = setup('2026-08-01');
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  for (let i = 1; i <= 12; i++) await call(app, 'POST', '/api/admin/notices', { title: 'Notice ' + i, activeFrom: `2026-07-${String(i).padStart(2, '0')}`, pinned: i === 1 }, adminCookie);
  const p1 = (await call(app, 'GET', '/api/notices?per=5', undefined, pat.cookie)).json;
  assert.deepEqual([p1.total, p1.page, p1.pages, p1.per], [12, 1, 3, 5]);
  assert.deepEqual(p1.notices.map((n: any) => n.title), ['Notice 1', 'Notice 12', 'Notice 11', 'Notice 10', 'Notice 9']); // pinned first, then newest
  const p3 = (await call(app, 'GET', '/api/notices?per=5&page=3', undefined, pat.cookie)).json;
  assert.deepEqual(p3.notices.map((n: any) => n.title), ['Notice 3', 'Notice 2']);
  assert.equal((await call(app, 'GET', '/api/notices?per=5&page=99', undefined, pat.cookie)).json.page, 3);
  assert.equal((await call(app, 'GET', '/api/notices?per=7', undefined, pat.cookie)).json.per, 10, 'only the offered page sizes');
  assert.equal((await call(app, 'GET', '/api/admin/notices', undefined, adminCookie)).json.per, 20);
});

test('an aircraft with an open unserviceable defect cannot be booked by anyone, administrators and maintenance slots included', async () => {
  const { app, store } = setup('2026-08-01');
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const slot = { planeId: plane.id, start: '2026-08-10T09:00', end: '2026-08-10T11:00', notes: 'local' };
  const before = await call(app, 'POST', '/api/bookings', slot, pat.cookie);
  assert.equal(before.res.status, 201);
  const report = { planeId: plane.id, reportedAt: '2026-08-01T10:00', title: 'Oil leak', description: '<p>Under the cowling.</p>', category: 'engine', severity: 'minor' };
  const d = await call(app, 'POST', '/api/defects', report, pat.cookie);
  const id = d.json.defect.id;
  const state = async (cookie: string) => (await call(app, 'GET', '/api/state', undefined, cookie)).json.planes.find((p: any) => p.id === plane.id).unserviceable;
  // Minor: still bookable.
  assert.equal(await state(pat.cookie), false);
  assert.equal((await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-08-11T09:00', end: '2026-08-11T10:00' }, pat.cookie)).res.status, 201);
  // Unserviceable: grounded for pilots and admins alike.
  await call(app, 'PUT', '/api/defects/' + id, { ...report, severity: 'unserviceable' }, pat.cookie);
  assert.equal(await state(pat.cookie), true);
  assert.equal(await state(adminCookie), true);
  const refused = await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-08-12T09:00', end: '2026-08-12T10:00' }, pat.cookie);
  assert.equal(refused.res.status, 409);
  assert.match(refused.json.error, /unserviceable \(Oil leak\)/);
  assert.equal((await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-08-12T09:00', end: '2026-08-12T10:00' }, adminCookie)).res.status, 409);
  assert.equal((await call(app, 'POST', '/api/bookings', { ...slot, kind: 'maintenance', start: '2026-08-12T09:00', end: '2026-08-12T17:00' }, adminCookie)).res.status, 409, 'not even a maintenance slot');
  assert.equal((await call(app, 'POST', '/api/bookings', { ...slot, kind: 'maintenance', start: '2026-08-13T09:00', end: '2026-08-13T10:00' }, pat.cookie)).res.status, 409);
  // An administrator's existing booking is treated the same: it cannot be moved either.
  const mine = (await call(app, 'GET', '/api/bookings/list', undefined, adminCookie)).json.bookings.find((x: any) => x.start === '2026-08-11T09:00');
  assert.equal((await call(app, 'PUT', '/api/bookings/' + mine.id, { ...slot, start: '2026-08-11T10:00', end: '2026-08-11T11:00' }, adminCookie)).res.status, 409);
  // An earlier booking keeps its slot: notes can change, it can be cancelled, but it cannot move.
  const bid = before.json.booking.id;
  assert.equal((await call(app, 'PUT', '/api/bookings/' + bid, { ...slot, notes: 'waiting for the fix' }, pat.cookie)).res.status, 200);
  assert.equal((await call(app, 'PUT', '/api/bookings/' + bid, { ...slot, start: '2026-08-10T10:00' }, pat.cookie)).res.status, 409);
  // Rectified: bookable again.
  assert.equal((await call(app, 'PUT', '/api/defects/' + id, { ...report, severity: 'unserviceable', status: 'rectified' }, adminCookie)).res.status, 200);
  assert.equal(await state(pat.cookie), false);
  assert.equal((await call(app, 'POST', '/api/bookings', { ...slot, start: '2026-08-12T18:00', end: '2026-08-12T19:00' }, pat.cookie)).res.status, 201);
  assert.equal((await call(app, 'DELETE', '/api/bookings/' + bid, undefined, pat.cookie)).res.status, 200);
});

test('an unserviceable aircraft scheduled for repair is unavailable up to the repair day and bookable after it', async () => {
  const { app, store } = setup('2026-08-01');
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const report = { planeId: plane.id, reportedAt: '2026-08-01T10:00', title: 'Flat tyre', description: '<p>Nose wheel.</p>', category: 'engine', severity: 'unserviceable' };
  const id = (await call(app, 'POST', '/api/defects', report, pat.cookie)).json.defect.id;
  const st = async () => (await call(app, 'GET', '/api/state', undefined, pat.cookie)).json.planes.find((p: any) => p.id === plane.id);
  const book = (day: string) => call(app, 'POST', '/api/bookings', { planeId: plane.id, start: day + 'T09:00', end: day + 'T10:00', notes: '' }, pat.cookie);
  // No repair date: grounded with no end, no unavailable period on the calendar.
  assert.deepEqual([(await st()).unserviceable, (await st()).groundedUntil], [true, '']);
  assert.equal((await book('2026-09-20')).res.status, 409);
  // Scheduled for 5 August: out to the end of that day, bookable from the 6th.
  assert.equal((await call(app, 'POST', `/api/defects/${id}/status`, { status: 'scheduled', scheduledFor: '2026-08-05' }, adminCookie)).res.status, 200);
  assert.deepEqual([(await st()).unserviceable, (await st()).groundedUntil], [false, '2026-08-05']);
  const refused = await book('2026-08-05');
  assert.equal(refused.res.status, 409);
  assert.match(refused.json.error, /until its repair on 05\/08\/2026\. It can be booked from 06\/08\/2026/);
  assert.equal((await book('2026-08-06')).res.status, 201);
  const cal = (await call(app, 'GET', `/api/bookings?month=2026-08&plane=${plane.id}`, undefined, pat.cookie)).json.blocks;
  const blk = cal.find((b: any) => b.defectId === id);
  assert.deepEqual([blk.start, blk.end], ['2026-08-01T00:00', '2026-08-06T00:00']);
  assert.match(blk.reason, /Flat tyre \(repair 05\/08\/2026\)/);
  // A second unserviceable defect with no date grounds it again with no end.
  const id2 = (await call(app, 'POST', '/api/defects', { ...report, title: 'Cracked prop' }, pat.cookie)).json.defect.id;
  assert.deepEqual([(await st()).unserviceable, (await st()).groundedUntil], [true, '']);
  assert.equal((await call(app, 'GET', `/api/bookings?month=2026-08&plane=${plane.id}`, undefined, pat.cookie)).json.blocks.filter((b: any) => b.defectId).length, 0);
  assert.equal((await call(app, 'POST', `/api/defects/${id2}/status`, { status: 'withdrawn' }, adminCookie)).res.status, 200);
  // Minor and restricted defects never block, scheduled or not.
  await call(app, 'POST', `/api/defects/${id}/status`, { status: 'rectified', rectifiedAt: '2026-08-01T12:00', rectifiedBy: 'Engineer', rectification: 'Replaced' }, adminCookie);
  const m = (await call(app, 'POST', '/api/defects', { ...report, severity: 'minor', title: 'Scuffed seat' }, pat.cookie)).json.defect.id;
  await call(app, 'POST', `/api/defects/${m}/status`, { status: 'scheduled', scheduledFor: '2026-08-04' }, adminCookie);
  assert.deepEqual([(await st()).unserviceable, (await st()).groundedUntil], [false, '']);
  assert.equal((await book('2026-08-03')).res.status, 201);
});

test('administrators change a defect status from the defect itself, with an optional comment, without re-sending the report', async () => {
  const { app, store } = setup('2026-08-01');
  const plane = store.listPlanes()[0]!;
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const pat = await makeUser(app, adminCookie);
  const report = { planeId: plane.id, reportedAt: '2026-08-01T10:00', title: 'Door seal torn', description: '<p>Passenger side.</p>', category: 'doors', severity: 'minor' };
  const id = (await call(app, 'POST', '/api/defects', report, pat.cookie)).json.defect.id;
  const status = (b: object, cookie = adminCookie) => call(app, 'POST', `/api/defects/${id}/status`, b, cookie);

  assert.equal((await status({ status: 'acknowledged' }, pat.cookie)).res.status, 403, 'pilots cannot');
  assert.equal((await status({ status: 'reported' })).res.status, 400, 'nothing changed and no comment');
  const ack = await status({ status: 'scheduled', scheduledFor: '2026-08-05', comment: 'Seal ordered.' });
  assert.equal(ack.res.status, 200, ack.text);
  assert.deepEqual([ack.json.defect.status, ack.json.defect.scheduledFor, ack.json.defect.title, ack.json.defect.description], ['scheduled', '2026-08-05', 'Door seal torn', '<p>Passenger side.</p>'], 'the report is untouched');
  assert.deepEqual(ack.json.comments.map((c: any) => [c.kind, c.body]), [['status', 'Status changed from Reported to Scheduled for repair, for 05/08/2026.'], ['comment', 'Seal ordered.']]);
  // Same status, new date: recorded as new details.
  const moved = await status({ status: 'scheduled', scheduledFor: '2026-08-07' });
  assert.match(moved.json.comments.at(-1).body, /^Scheduled for repair: details updated, for 07\/08\/2026\.$/);
  // A comment on its own is fine too.
  assert.equal((await status({ status: 'scheduled', scheduledFor: '2026-08-07', comment: 'Engineer booked.' })).json.comments.at(-1).body, 'Engineer booked.');
  const done = await status({ status: 'rectified', rectification: 'Seal replaced.', crsRef: 'CRS 77' });
  assert.equal(done.json.defect.status, 'rectified');
  assert.equal(done.json.defect.rectifiedBy, 'Administrator', 'by whom defaults to the administrator');
  assert.ok(done.json.defect.rectifiedAt);
  assert.equal(done.json.defect.closed, true);
});

test('missing flights: an administrator dismisses a tracked flight (it stays dismissed through a resync, is audited) and restores it', async () => {
  const { app, store } = setup();
  const adminCookie = await login(app, 'boss@club.test', 'correct-horse-battery');
  const plane = store.listPlanes()[0]!;
  const first = Date.parse('2026-07-20T10:00:00Z') / 1000;
  const seen = { planeId: plane.id, icao24: 'abc123', callsign: 'GABCD', firstSeen: first, lastSeen: first + 3600, from: 'EGLK', to: 'EGTF', day: '2026-07-20', raw: {} };
  store.upsertSkyFlight(seen);
  const id = store.listSkyFlights()[0]!.id;
  const pilot = await makeUser(app, adminCookie);
  assert.equal((await call(app, 'POST', `/api/admin/missing-flights/${id}/dismiss`, {}, pilot.cookie)).res.status, 403);
  assert.equal((await call(app, 'POST', '/api/admin/missing-flights/nope/dismiss', {}, adminCookie)).res.status, 404);

  const r = await call(app, 'POST', `/api/admin/missing-flights/${id}/dismiss`, { note: 'Not a club flight' }, adminCookie);
  assert.equal(r.res.status, 200, r.text);
  let f = (await call(app, 'GET', '/api/admin/missing-flights', undefined, adminCookie)).json.flights.find((x: any) => x.id === id);
  assert.ok(f.dismissedAt);
  assert.equal(f.dismissNote, 'Not a club flight');
  assert.equal(f.dismissedBy, store.getUserByEmail('boss@club.test')!.name);
  // A sync that sees the flight again keeps it dismissed.
  store.upsertSkyFlight({ ...seen, lastSeen: seen.lastSeen + 30 });
  assert.ok(store.getSkyFlight(id)!.dismissedAt);
  assert.match(store.listAudit({ q: 'Dismissed' }).entries[0]!.detail, /EGLK → EGTF on Missing flights: Not a club flight/);

  assert.equal((await call(app, 'DELETE', `/api/admin/missing-flights/${id}/dismiss`, undefined, adminCookie)).res.status, 200);
  f = (await call(app, 'GET', '/api/admin/missing-flights', undefined, adminCookie)).json.flights.find((x: any) => x.id === id);
  assert.equal(f.dismissedAt, null);
  assert.equal(f.dismissNote, '');
  assert.ok(store.listAudit({ q: 'Restored' }).entries.length);
});
