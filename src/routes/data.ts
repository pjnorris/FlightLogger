import type { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import { randomUUID } from 'node:crypto';
import { hashPassword, passwordProblem, verifyPassword } from '../auth.ts';
import { HttpError, flightFor, publicUser, type Ctx, type Env } from '../ctx.ts';
import type { Flight } from '../calc.ts';
import { sendResetLink } from '../accountMail.ts';
import { ValidationError, parseBooking, parseFeedback, parseFeedbackImages, parseFlight, parseLicence, parseName, parsePhone } from '../validate.ts';

/** The "About" box: who made the app and a short biography. The creator and biography can be changed in Settings, General. */
import { readVersion } from '../version.ts';
import { grounding, groundedBlock, groundedMessage, openDefectWarnings } from './defects.ts';
import { localToday } from './notices.ts';

const VERSION = readVersion();
export const APP_CREATED = '2026-11-26';
const DEFAULT_BIO = 'Paul built Flight Log to replace the Google Sheet he used to track what it costs to hire a club aircraft: each flight, the charge from the tacho reading, landing fees, payments and the running balance. The application then expanded and became a complete application, and it is hosted on a cloud server.';
export function aboutText(store: { kv(k: string): string | null }) {
  return { aboutCreator: store.kv('about.creator') || 'Paul Norris', aboutBio: store.kv('about.bio') ?? DEFAULT_BIO };
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: `${month}-01T00:00`, to: `${next}-01T00:00` };
}

/** State the signed-in user may see, account endpoints, flights and bookings. */
const PAX_MAX = 300;
/** A person's remembered passengers: names they have entered on flights, minus any they removed. Seeded from their past flights the first time. */
function savedPassengers(store: Ctx['store'], userId: string): string[] {
  const raw = store.kv('passengers:' + userId);
  if (raw != null) { try { return (JSON.parse(raw) as unknown[]).filter((n): n is string => typeof n === 'string'); } catch { return []; } }
  const seen = new Map<string, string>();
  for (const f of store.listFlights()) if (f.userId === userId) for (const n of (f.crew ?? []).slice(0, 3)) { const t = n.trim(); if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t); }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
function rememberPassengers(store: Ctx['store'], userId: string, crew: string[] | undefined) {
  const names = (crew ?? []).slice(0, 3).map((n) => n.trim()).filter(Boolean);
  if (!names.length) return;
  const list = savedPassengers(store, userId);
  const have = new Set(list.map((n) => n.toLowerCase()));
  for (const n of names) if (!have.has(n.toLowerCase())) { list.push(n); have.add(n.toLowerCase()); }
  list.sort((a, b) => a.localeCompare(b));
  store.setKv('passengers:' + userId, JSON.stringify(list.slice(0, PAX_MAX)));
}

export function dataRoutes(app: Hono<Env>, ctx: Ctx) {
  const { store } = ctx;

  app.get('/api/about', (c) => {
    const t = aboutText(store);
    return c.json({ created: APP_CREATED, creator: t.aboutCreator, bio: t.aboutBio });
  });

  app.get('/api/me', (c) => c.json({ user: publicUser(c.get('user')) }));

  app.put('/api/me', async (c) => {
    const u = c.get('user');
    const body = await c.req.json();
    // Everyone keeps their own details up to date.
    store.updateUser(u.id, { name: parseName(body.name), phone: parsePhone(body.phone), licenceNumber: parseLicence(body.licenceNumber) });
    return c.json({ user: publicUser(store.getUser(u.id)!) });
  });

  // Anyone signed in can send feedback. The name and the time come from the server, not the form.
  app.post('/api/feedback', async (c) => {
    const u = c.get('user');
    const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
    const createdAt = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
    const body = await c.req.json();
    const f = { id: randomUUID(), userId: u.id, userName: u.name, createdAt, ...parseFeedback(body) };
    const images = parseFeedbackImages(body).map((im) => ({ id: randomUUID(), ...im }));
    store.insertFeedback(f, images);
    return c.json({ feedback: { ...f, images: images.map(({ id, name, mime, data }) => ({ id, name, mime, size: data.byteLength })) } }, 201);
  });

  // Ask for a password reset link to be emailed to yourself (the same link as "Forgot password" on the sign-in page).
  app.post('/api/me/reset-request', async (c) => {
    const key = 'rr:' + c.get('user').id;
    const wait = ctx.throttle.locked(key);
    if (wait) return c.json({ error: `Too many requests. Try again in ${wait} seconds.` }, 429);
    ctx.throttle.fail(key);
    await sendResetLink(ctx, c, c.get('user'));
    return c.json({ ok: true, message: `A reset link is on its way to ${c.get('user').email}.` });
  });

  app.post('/api/me/password', async (c) => {
    const u = c.get('user');
    const body = await c.req.json();
    if (typeof body.current !== 'string' || !verifyPassword(body.current, u.passwordHash)) return c.json({ error: 'Your current password is wrong.' }, 400);
    const problem = passwordProblem(body.password);
    if (problem) throw new ValidationError(problem);
    store.updateUser(u.id, { passwordHash: hashPassword(body.password), bumpSession: true });
    // Changing the password signs out other devices; keep this one signed in.
    setCookie(c, 'fl_session', ctx.sessions.issue(store.getUser(u.id)!), { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 30 * 86400, secure: ctx.secureCookie });
    return c.json({ ok: true });
  });

  app.get('/api/state', (c) => {
    const me = c.get('user');
    const admin = me.role === 'admin';
    // Tacho reading at which each aircraft's next service falls due (null until a service is recorded). Not a cost, so everyone gets it.
    const services = store.listServices();
    const dueAt = (p: { id: string; serviceIntervalT10: number }) => {
      const last = Math.max(-1, ...services.filter((s) => s.planeId === p.id).map((s) => s.tachoT10));
      return last < 0 ? null : last + p.serviceIntervalT10;
    };
    const planes = store.listPlanes()
      .filter((p) => admin || (p.active && p.bookable))
      // unserviceable: grounded with no end in sight; groundedUntil: out until a scheduled repair on that day, bookable after it.
      .map((p) => { const g = grounding(store, p.id, localToday(ctx)); return { ...p, serviceDueT10: dueAt(p), unserviceable: !!g && g.until === null, groundedUntil: g?.until ?? '' }; })
      // Rates are costs: standard users do not get them.
      .map((p) => (admin ? p : { id: p.id, registration: p.registration, description: p.description, home: p.home, active: p.active, bookable: p.bookable, isDefault: p.isDefault, serviceDueT10: p.serviceDueT10, unserviceable: p.unserviceable, groundedUntil: p.groundedUntil }));
    const allUsers = store.listUsers();
    const users = allUsers
      .filter((u) => u.status === 'active' || u.status === 'disabled')
      .map((u) => (admin ? { id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, instructor: u.instructor } : { id: u.id, name: u.name, status: u.status, instructor: u.instructor }));
    const flights = store.listFlights();
    return c.json({
      me: publicUser(me),
      planes,
      users,
      flights: flights.map((f) => flightFor(me, f)),
      maintenance: store.listMaintenance(),
      services: admin ? services : [],
      // Open defects that make an aircraft unserviceable or restricted (for warnings), and for admins how many await a look.
      defectWarnings: openDefectWarnings(store, new Set(planes.map((p) => p.id))),
      activeNotices: store.listNotices(localToday(ctx)).map((n) => ({ id: n.id, updatedAt: n.updatedAt })),
      newDefects: admin ? store.listDefects().filter((d) => d.status === 'reported').length : 0,
      version: VERSION,
    });
  });

  /* ---------- flights ---------- */
  const activePlane = (id: string | undefined, admin: boolean) => {
    const p = id ? store.getPlane(id) : null;
    if (!p || !p.active) throw new ValidationError('Choose an active aircraft.');
    // Pilots only fly bookable aircraft; an admin can still log a flight on one that is not.
    if (!admin && !p.bookable) throw new ValidationError('That aircraft is not bookable.');
    return p;
  };

  app.get('/api/passengers', (c) => c.json({ passengers: savedPassengers(store, c.get('user').id) }));
  app.delete('/api/passengers', async (c) => {
    const me = c.get('user');
    const { name } = (await c.req.json().catch(() => ({}))) as { name?: string };
    if (typeof name !== 'string' || !name.trim()) return c.json({ error: 'Name needed.' }, 400);
    const list = savedPassengers(store, me.id).filter((n) => n.toLowerCase() !== name.trim().toLowerCase());
    store.setKv('passengers:' + me.id, JSON.stringify(list));
    return c.json({ passengers: list });
  });

  app.post('/api/flights', async (c) => {
    const me = c.get('user');
    const admin = me.role === 'admin';
    const f = parseFlight(await c.req.json());
    const plane = activePlane(f.planeId, admin);
    f.planeId = plane.id;
    if (admin && f.userId) {
      const pilot = store.getUser(f.userId);
      if (!pilot || pilot.status !== 'active') throw new ValidationError('Choose an active pilot.');
    } else f.userId = me.id;
    if (!admin) {
      // Standard users log the flight itself; the money side is set from the aircraft and handled by an admin.
      f.landings = f.to === plane.home ? 1 : 0;
      f.kind = 'flight'; f.notes = '';
      f.paidOn = ''; f.paidPence = null;
      delete f.ratePence; delete f.landingPence;
    }
    store.insertFlight(f);
    rememberPassengers(store, f.userId || me.id, f.crew);
    const saved = store.getFlight(f.id)!;
    return c.json({ flight: flightFor(me, saved) }, 201);
  });

  app.put('/api/flights/:id', async (c) => {
    const me = c.get('user');
    const admin = me.role === 'admin';
    const id = c.req.param('id');
    const old = store.getFlight(id);
    if (!old) return c.json({ error: 'Flight not found.' }, 404);
    if (!admin && old.userId !== me.id) return c.json({ error: 'You can only change your own flights.' }, 403);
    const f = parseFlight(await c.req.json(), id, old);
    if (admin) {
      if (f.planeId && f.planeId !== old.planeId) activePlane(f.planeId, admin);
      if (f.userId && f.userId !== old.userId) {
        const pilot = store.getUser(f.userId);
        if (!pilot || pilot.status !== 'active') throw new ValidationError('Choose an active pilot.');
      }
    } else {
      // Not theirs to change: aircraft, pilot, rates, payments. The landing count follows the destination.
      const plane = store.getPlane(old.planeId ?? '');
      f.planeId = old.planeId; f.userId = old.userId;
      f.ratePence = old.ratePence; f.landingPence = old.landingPence;
      f.paidOn = old.paidOn; f.paidPence = old.paidPence;
      f.kind = old.kind; f.notes = old.notes;
      f.landings = f.to !== old.to && plane ? (f.to === plane.home ? 1 : 0) : old.landings;
    }
    store.updateFlight(f);
    rememberPassengers(store, f.userId || me.id, f.crew);
    const saved = store.getFlight(id)!;
    return c.json({ flight: flightFor(me, saved) });
  });

  app.delete('/api/flights/:id', (c) => {
    const me = c.get('user');
    const id = c.req.param('id');
    const f = store.getFlight(id);
    if (!f) return c.json({ error: 'Flight not found.' }, 404);
    if (me.role !== 'admin' && f.userId !== me.id) return c.json({ error: 'You can only delete your own flights.' }, 403);
    store.softDelete(id);
    return c.json({ ok: true });
  });

  /* ---------- bookings ---------- */
  app.get('/api/bookings', (c) => {
    const month = c.req.query('month') ?? '';
    if (!MONTH.test(month)) return c.json({ error: 'month must be YYYY-MM.' }, 400);
    const { from, to } = monthBounds(month);
    const planeId = c.req.query('plane') || undefined;
    return c.json({
      bookings: store.listBookings(from, to, planeId),
      blocks: [
        ...store.listBlocks(from).filter((b) => b.start < to && (!planeId || b.planeId === planeId)),
        // An unserviceable aircraft waiting for a scheduled repair shows as unavailable up to the end of the repair day.
        ...store.listPlanes().filter((p) => !planeId || p.id === planeId).map((p) => groundedBlock(store, p.id, localToday(ctx))).filter((b) => b && b.start < to && b.end > from),
      ],
    });
  });

  /** Every booking, for the list view: all of them for an administrator, otherwise only those the person is in (as pilot or instructor). */
  app.get('/api/bookings/list', (c) => {
    const me = c.get('user');
    const all = store.listBookings('0000-01-01T00:00', '9999-12-31T23:59');
    return c.json({ bookings: me.role === 'admin' ? all : all.filter((b) => b.userId === me.id || b.instructorId === me.id) });
  });

  /** No one books a grounded aircraft, administrators and maintenance slots included; `unchanged` lets an existing booking keep its slot while other details change. */
  const checkBooking = (planeId: string, start: string, end: string, ignoreId?: string, admin = false, unchanged = false) => {
    const plane = store.getPlane(planeId);
    if (!plane || !plane.active) throw new ValidationError('Choose an active aircraft.');
    if (!admin && !plane.bookable) throw new ValidationError('That aircraft is not bookable.');
    const grounded = unchanged ? '' : groundedMessage(store, planeId, plane.registration, start, localToday(ctx));
    if (grounded) throw new HttpError(409, grounded);
    const block = store.blockConflict(planeId, start, end);
    if (block) throw new HttpError(409, `${plane.registration} is unavailable then${block.reason ? ` (${block.reason})` : ''}.`);
    const clash = store.bookingConflict(planeId, start, end, ignoreId);
    if (clash) {
      const who = store.getUser(clash.userId)?.name ?? 'someone';
      throw new HttpError(409, `${plane.registration} is already booked by ${who} from ${clash.start.replace('T', ' ')} to ${clash.end.replace('T', ' ')}.`);
    }
  };

  const bookingOwner = (me: { id: string; role: string }, wanted: string) => {
    if (me.role !== 'admin' || !wanted) return me.id;
    const u = store.getUser(wanted);
    if (!u || u.status !== 'active') throw new ValidationError('Choose an active pilot.');
    return u.id;
  };

  // Days before today are history: bookings there can be viewed but not made, moved or cancelled.
  const todayStart = () => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return (ctx.today?.() ?? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`) + 'T00:00';
  };
  const PAST = 'Bookings in the past can only be viewed.';
  /** The named instructor must be an active instructor who is free then; the pilot must be free too. Returns the id to store. */
  const checkPeople = (kind: string, pilotId: string, instructorId: string, start: string, end: string, ignoreId?: string): string | null => {
    if (kind === 'maintenance') return null; // a maintenance slot has no pilot or instructor
    const busy = (id: string) => {
      const clash = store.instructorConflict(id, start, end, ignoreId);
      if (clash) throw new HttpError(409, `${store.getUser(id)?.name ?? 'Someone'} is already booked from ${clash.start.replace('T', ' ')} to ${clash.end.replace('T', ' ')}.`);
    };
    busy(pilotId);
    if (!instructorId) return null;
    const ins = store.getUser(instructorId);
    if (!ins || ins.status !== 'active' || !ins.instructor) throw new ValidationError('Choose an instructor from the list.');
    if (ins.id === pilotId) throw new ValidationError('The instructor cannot be the pilot.');
    busy(ins.id);
    return ins.id;
  };

  app.post('/api/bookings', async (c) => {
    const me = c.get('user');
    const b = parseBooking(await c.req.json());
    if (b.start < todayStart()) throw new ValidationError('A booking cannot start before today.');
    if (me.role !== 'admin') b.kind = 'booking'; // only admins can block the aircraft for maintenance
    checkBooking(b.planeId, b.start, b.end, undefined, me.role === 'admin');
    const owner = bookingOwner(me, b.userId);
    const booking = { id: randomUUID(), ...b, userId: owner, instructorId: checkPeople(b.kind, owner, b.instructorId, b.start, b.end) };
    store.saveBooking(booking);
    return c.json({ booking }, 201);
  });

  app.put('/api/bookings/:id', async (c) => {
    const me = c.get('user');
    const old = store.getBooking(c.req.param('id'));
    if (!old) return c.json({ error: 'Booking not found.' }, 404);
    if (me.role !== 'admin' && old.userId !== me.id) return c.json({ error: 'You can only change your own bookings.' }, 403);
    if (old.end <= todayStart()) throw new ValidationError(PAST);
    const b = parseBooking(await c.req.json());
    if (b.start !== old.start && b.start < todayStart()) throw new ValidationError('A booking cannot start before today.');
    if (me.role !== 'admin') b.kind = old.kind;
    // A booking made before the aircraft was grounded can still be edited (notes, instructor) or cancelled, but not moved.
    checkBooking(b.planeId, b.start, b.end, old.id, me.role === 'admin', b.planeId === old.planeId && b.start === old.start && b.end === old.end);
    const owner = me.role === 'admin' ? bookingOwner(me, b.userId || old.userId) : old.userId;
    const booking = { id: old.id, ...b, userId: owner, instructorId: checkPeople(b.kind, owner, b.instructorId, b.start, b.end, old.id) };
    store.saveBooking(booking);
    return c.json({ booking });
  });

  app.delete('/api/bookings/:id', (c) => {
    const me = c.get('user');
    const old = store.getBooking(c.req.param('id'));
    if (!old) return c.json({ error: 'Booking not found.' }, 404);
    if (me.role !== 'admin' && old.userId !== me.id) return c.json({ error: 'You can only cancel your own bookings.' }, 403);
    if (old.end <= todayStart()) throw new ValidationError(PAST);
    store.deleteBooking(old.id);
    return c.json({ ok: true });
  });
}

export type { Flight };
