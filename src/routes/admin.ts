import type { Hono } from 'hono';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashPassword, passwordProblem } from '../auth.ts';
import { Store } from '../db.ts';
import { sendInvite } from '../accountMail.ts';
import { runBackup } from '../backup.ts';
import { exportBookingsCsv, exportCsv, exportPlanesCsv, exportSettingsCsv } from '../csv.ts';
import { HttpError, baseUrl, publicUser, requireAdmin, type Ctx, type Env } from '../ctx.ts';
import { renderEmail } from '../emailTemplate.ts';
import { ImportBlocked, currentSettings, runImport } from '../importAll.ts';
import { MailError } from '../mail.ts';
import { FlightSync, FR24_TRACK_MAX_DAYS, MAX_BACKFILL_DAYS, matchLogged } from '../flightSync.ts';
import { SOURCES, isSourceId, selectedSource, setSelectedSource } from '../flightData.ts';
import { fr24Sec } from '../fr24.ts';
import { aboutText } from './data.ts';
import { buildReport, reportCsv } from '../reports.ts';
import { AUDIT_CATEGORIES } from '../audit.ts';
import { cell } from '../csv.ts';
import {
  ValidationError, parseEmail, parseMaintenance, parseName, parsePlane, parseRange, parseService,
  parseFeedback,
} from '../validate.ts';

/** Everything under /api/admin. Every route here requires an administrator. */
export function adminRoutes(app: Hono<Env>, ctx: Ctx) {
  const { store, mailer } = ctx;
  app.use('/api/admin/*', requireAdmin);

  /* ---------- feedback ---------- */
  const localNow = () => {
    const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  app.get('/api/admin/feedback', (c) => c.json({ feedback: store.listFeedback() }));
  app.get('/api/admin/feedback/images/:id', (c) => {
    const im = store.getFeedbackImage(c.req.param('id'));
    if (!im) return c.json({ error: 'Image not found.' }, 404);
    // The type was checked from the bytes when it was uploaded. nosniff and a sandbox stop it being run as anything else.
    c.header('Content-Type', im.mime);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Content-Security-Policy', "default-src 'none'; sandbox");
    c.header('Cache-Control', 'private, max-age=86400');
    return c.body(im.data as unknown as ArrayBuffer);
  });
  app.put('/api/admin/feedback/:id', async (c) => {
    if (!store.getFeedback(c.req.param('id'))) return c.json({ error: 'Feedback not found.' }, 404);
    store.updateFeedback(c.req.param('id'), { ...parseFeedback(await c.req.json()), editedAt: localNow() });
    return c.json({ feedback: store.getFeedback(c.req.param('id')) });
  });
  app.post('/api/admin/feedback/:id/acknowledge', async (c) => {
    if (!store.getFeedback(c.req.param('id'))) return c.json({ error: 'Feedback not found.' }, 404);
    const on = (await c.req.json()).acknowledged !== false;
    store.setFeedbackAcknowledged(c.req.param('id'), on ? c.get('user').name : null, on ? localNow() : null);
    return c.json({ feedback: store.getFeedback(c.req.param('id')) });
  });
  app.delete('/api/admin/feedback/:id', (c) => {
    if (!store.getFeedback(c.req.param('id'))) return c.json({ error: 'Feedback not found.' }, 404);
    store.deleteFeedback(c.req.param('id'));
    return c.json({ ok: true });
  });

  /* ---------- reports ---------- */
  const reportFor = (period: string) => {
    const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
    return buildReport({
      users: store.listUsers(), flights: store.listFlights(),
      bookings: store.listBookings('0000-01-01T00:00', '9999-12-31T23:59'), feedback: store.listFeedback(),
      rates: (id) => store.planeRates(id),
      today: ctx.today?.() ?? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, period,
    });
  };
  app.get('/api/admin/reports/users', (c) => c.json({ report: reportFor(c.req.query('period') ?? '365') }));
  app.get('/api/admin/reports/users.csv', (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="users-report.csv"');
    c.header('Cache-Control', 'no-store');
    return c.body(reportCsv(reportFor(c.req.query('period') ?? '365')));
  });

  /* ---------- notes on tacho gaps (Missing tacho page) ---------- */
  app.get('/api/admin/gap-notes', (c) => c.json({ notes: store.gapNotes() }));
  app.put('/api/admin/gap-notes/:flightId', async (c) => {
    const id = c.req.param('flightId');
    if (!store.getFlight(id)) return c.json({ error: 'Flight not found.' }, 404);
    const body = await c.req.json();
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length > 1000) throw new ValidationError('Keep a note under 1,000 characters.');
    store.setGapNote(id, note);
    return c.json({ ok: true });
  });

  /* ---------- audit log ---------- */
  const auditFilter = (c: any) => {
    const q = (k: string) => (c.req.query(k) ?? '').trim();
    const day = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
    const cat = q('category');
    // Dates are the server's local days; entries are stored in UTC, so compare against the UTC time of local midnight.
    const start = (d: string) => (d ? new Date(d + 'T00:00:00').toISOString() : '');
    const nextDay = (d: string) => (d ? new Date(new Date(d + 'T00:00:00').getTime() + 90000000).toISOString().slice(0, 10) : '');
    return {
      category: cat in AUDIT_CATEGORIES ? cat : '', userId: q('user'), q: q('q').slice(0, 100),
      from: start(day(q('from'))), to: start(nextDay(day(q('to')))),
    };
  };
  app.get('/api/admin/audit', (c) => {
    const limit = Math.min(Math.max(Number(c.req.query('limit')) || 100, 1), 500);
    const offset = Math.max(Number(c.req.query('offset')) || 0, 0);
    return c.json({ ...store.listAudit({ ...auditFilter(c), limit, offset }), categories: AUDIT_CATEGORIES });
  });
  app.get('/api/admin/audit.csv', (c) => {
    const { entries } = store.listAudit({ ...auditFilter(c), limit: 100000 });
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="audit-log.csv"');
    c.header('Cache-Control', 'no-store');
    return c.body([['time (UTC)', 'person', 'action', 'details', 'target', 'ip address'], ...entries.map((e) => [e.at, e.userName, e.action, e.detail, e.target, e.ip])].map((r) => r.map(cell).join(',')).join('\n') + '\n');
  });

  /* ---------- users ---------- */
  app.get('/api/admin/users', (c) =>
    c.json({ users: store.listUsers().map((u) => ({ ...publicUser(u), inUse: store.userInUse(u.id) })) }));

  // Only an administrator can add someone. They start as invited (shown as Pending) until they register from the emailed link.
  app.post('/api/admin/users', async (c) => {
    const body = await c.req.json();
    const email = parseEmail(body.email);
    const name = typeof body.name === 'string' && body.name.trim() ? parseName(body.name) : email;
    if (store.getUserByEmail(email)) return c.json({ error: 'That email address already has an account.' }, 409);
    // Nobody can sign in with this: the person chooses their own password when they register.
    const u = store.insertUser({ email, name, passwordHash: hashPassword(randomBytes(24).toString('base64url')), role: body.role === 'admin' ? 'admin' : 'user', status: 'invited', instructor: !!body.instructor });
    return c.json({ user: publicUser(u) }, 201);
  });

  app.post('/api/admin/users/:id/invite', async (c) => {
    const u = store.getUser(c.req.param('id'));
    if (!u) return c.json({ error: 'User not found.' }, 404);
    if (u.status !== 'invited') return c.json({ error: 'That person has already registered.' }, 409);
    await sendInvite(ctx, c, u, c.get('user').name);
    return c.json({ user: publicUser(store.getUser(u.id)!) });
  });

  app.put('/api/admin/users/:id', async (c) => {
    const me = c.get('user');
    const u = store.getUser(c.req.param('id'));
    if (!u) return c.json({ error: 'User not found.' }, 404);
    const body = await c.req.json();
    const patch: Parameters<typeof store.updateUser>[1] = {};
    if (body.name !== undefined) patch.name = parseName(body.name);
    if (body.email !== undefined) {
      const email = parseEmail(body.email);
      const other = store.getUserByEmail(email);
      if (other && other.id !== u.id) return c.json({ error: 'That email address already has an account.' }, 409);
      patch.email = email;
      // An invitation was sent to the old address: it stops working, and a new one has to be sent.
      if (u.status === 'invited' && email !== u.email) { patch.inviteTokenHash = null; patch.inviteTokenExpires = null; patch.invitedAt = null; }
    }
    if (body.role !== undefined) {
      if (body.role !== 'admin' && body.role !== 'user') throw new ValidationError('Role must be admin or user.');
      patch.role = body.role;
    }
    if (body.instructor !== undefined) patch.instructor = !!body.instructor;
    if (body.status !== undefined) {
      if (u.status === 'invited') throw new ValidationError('They have not registered yet. Send the invitation instead.');
      if (!['active', 'disabled'].includes(body.status)) throw new ValidationError('Status must be active or disabled.');
      patch.status = body.status;
      if (body.status === 'disabled') { patch.bumpSession = true; patch.resetTokenHash = null; patch.resetTokenExpires = null; } // revoked: signed out everywhere
    }
    if (body.password) {
      if (u.status === 'invited') throw new ValidationError('They choose their own password when they register.');
      const problem = passwordProblem(body.password);
      if (problem) throw new ValidationError(problem);
      patch.passwordHash = hashPassword(body.password);
      patch.bumpSession = true;
    }
    const losingAdmin = u.role === 'admin' && u.status === 'active' && ((patch.role && patch.role !== 'admin') || (patch.status && patch.status !== 'active'));
    if (losingAdmin && u.id === me.id) return c.json({ error: 'You cannot remove your own admin access or disable yourself.' }, 400);
    if (losingAdmin && store.countActiveAdmins() <= 1) return c.json({ error: 'There must be at least one active administrator.' }, 400);
    store.updateUser(u.id, patch);
    return c.json({ user: publicUser(store.getUser(u.id)!) });
  });

  app.delete('/api/admin/users/:id', (c) => {
    const me = c.get('user');
    const u = store.getUser(c.req.param('id'));
    if (!u) return c.json({ error: 'User not found.' }, 404);
    if (u.id === me.id) return c.json({ error: 'You cannot delete yourself.' }, 400);
    if (store.userInUse(u.id)) return c.json({ error: 'This user has flights or bookings. Disable the account instead.' }, 409);
    if (u.role === 'admin' && u.status === 'active' && store.countActiveAdmins() <= 1) return c.json({ error: 'There must be at least one active administrator.' }, 400);
    store.deleteUser(u.id);
    return c.json({ ok: true });
  });

  /* ---------- aircraft, maintenance, unavailable periods ---------- */
  app.post('/api/admin/planes', async (c) => {
    const p = parsePlane(await c.req.json());
    if (store.listPlanes().some((x) => x.registration.toLowerCase() === p.registration.toLowerCase())) return c.json({ error: 'That registration already exists.' }, 409);
    const plane = store.insertPlane(p);
    if (p.isDefault) store.setDefaultPlane(plane.id);
    return c.json({ plane: store.getPlane(plane.id) }, 201);
  });

  app.put('/api/admin/planes/:id', async (c) => {
    const old = store.getPlane(c.req.param('id'));
    if (!old) return c.json({ error: 'Aircraft not found.' }, 404);
    const p = parsePlane(await c.req.json());
    if (store.listPlanes().some((x) => x.id !== old.id && x.registration.toLowerCase() === p.registration.toLowerCase())) return c.json({ error: 'That registration already exists.' }, 409);
    store.updatePlane({ ...p, id: old.id });
    // Ticking the box makes this the only default; unticking it (or deactivating the aircraft) clears it.
    if (p.isDefault) store.setDefaultPlane(old.id);
    else if (old.isDefault) store.setDefaultPlane(null);
    return c.json({ plane: store.getPlane(old.id) });
  });

  app.delete('/api/admin/planes/:id', (c) => {
    const id = c.req.param('id');
    if (!store.getPlane(id)) return c.json({ error: 'Aircraft not found.' }, 404);
    if (store.planeInUse(id)) return c.json({ error: 'This aircraft has flights, bookings or defects, so it cannot be deleted. Mark it inactive instead.' }, 409);
    store.deletePlane(id);
    return c.json({ ok: true });
  });

  /* A service resets the "next due" tacho. Mistakes can be deleted, which restores the previous one. */
  app.post('/api/admin/planes/:id/services', async (c) => {
    if (!store.getPlane(c.req.param('id'))) return c.json({ error: 'Aircraft not found.' }, 404);
    const s = store.insertService({ planeId: c.req.param('id'), ...parseService(await c.req.json()) });
    return c.json({ service: s }, 201);
  });
  app.put('/api/admin/services/:id', async (c) => {
    const old = store.getService(c.req.param('id'));
    if (!old) return c.json({ error: 'Service record not found.' }, 404);
    const s = { ...old, ...parseService(await c.req.json()) };
    store.updateService(s);
    return c.json({ service: s });
  });
  app.delete('/api/admin/services/:id', (c) => {
    if (!store.getService(c.req.param('id'))) return c.json({ error: 'Service record not found.' }, 404);
    store.deleteService(c.req.param('id'));
    return c.json({ ok: true });
  });

  app.post('/api/admin/planes/:id/maintenance', async (c) => {
    if (!store.getPlane(c.req.param('id'))) return c.json({ error: 'Aircraft not found.' }, 404);
    const m = { id: randomUUID(), planeId: c.req.param('id'), ...parseMaintenance(await c.req.json()), doneAt: null };
    store.saveMaintenance(m);
    return c.json({ item: m }, 201);
  });
  app.put('/api/admin/maintenance/:id', async (c) => {
    const old = store.getMaintenance(c.req.param('id'));
    if (!old) return c.json({ error: 'Maintenance item not found.' }, 404);
    const body = await c.req.json();
    const m = { ...old, ...parseMaintenance(body), doneAt: body.done ? (old.doneAt ?? new Date().toISOString()) : null };
    store.saveMaintenance(m);
    return c.json({ item: m });
  });
  app.delete('/api/admin/maintenance/:id', (c) => { store.deleteMaintenance(c.req.param('id')); return c.json({ ok: true }); });

  app.post('/api/admin/planes/:id/blocks', async (c) => {
    const planeId = c.req.param('id');
    if (!store.getPlane(planeId)) return c.json({ error: 'Aircraft not found.' }, 404);
    const body = await c.req.json();
    const r = parseRange(body, 'unavailable period');
    const block = { id: randomUUID(), planeId, ...r, reason: typeof body.reason === 'string' ? body.reason.trim().slice(0, 120) : '' };
    store.saveBlock(block);
    // Existing bookings are not cancelled automatically; tell the admin how many are affected.
    const affected = store.listBookings(r.start, r.end, planeId).length;
    return c.json({ block, affectedBookings: affected }, 201);
  });
  app.put('/api/admin/blocks/:id', async (c) => {
    const old = store.getBlock(c.req.param('id'));
    if (!old) return c.json({ error: 'Unavailable period not found.' }, 404);
    const body = await c.req.json();
    const block = { ...old, ...parseRange(body, 'unavailable period'), reason: typeof body.reason === 'string' ? body.reason.trim().slice(0, 120) : old.reason };
    store.saveBlock(block);
    return c.json({ block, affectedBookings: store.listBookings(block.start, block.end, block.planeId).length });
  });
  app.get('/api/admin/planes/:id/blocks', (c) =>
    c.json({ blocks: store.listBlocks().filter((b) => b.planeId === c.req.param('id')) })); // all of them, past ones too, so none is stuck on the calendar
  app.delete('/api/admin/blocks/:id', (c) => { store.deleteBlock(c.req.param('id')); return c.json({ ok: true }); });

  /* ---------- general and email ---------- */
  app.get('/api/admin/general', (c) =>
    c.json({ baseUrl: store.kv('base_url') ?? '', detectedBaseUrl: new URL(c.req.url).origin, ...aboutText(store) }));
  app.put('/api/admin/general', async (c) => {
    const body = await c.req.json();
    const url = typeof body.baseUrl === 'string' ? body.baseUrl.trim().replace(/\/+$/, '') : '';
    if (url && !/^https?:\/\/[^\s/]+/.test(url)) throw new ValidationError('The base URL must start with http:// or https://.');
    const creator = typeof body.aboutCreator === 'string' ? body.aboutCreator.trim() : undefined;
    const bio = typeof body.aboutBio === 'string' ? body.aboutBio.trim() : undefined;
    if (creator !== undefined && (!creator || creator.length > 80)) throw new ValidationError('Enter the creator\'s name for the About box (up to 80 characters).');
    if (bio !== undefined && bio.length > 1000) throw new ValidationError('Keep the biography under 1000 characters.');
    store.setKv('base_url', url);
    if (creator !== undefined) store.setKv('about.creator', creator);
    if (bio !== undefined) store.setKv('about.bio', bio);
    return c.json({ ok: true });
  });

  app.get('/api/admin/smtp', (c) => c.json({ config: mailer.config(), configured: mailer.configured() }));
  app.put('/api/admin/smtp', async (c) => {
    const b = await c.req.json();
    const port = Number(b.port);
    if (!String(b.host ?? '').trim()) throw new ValidationError('Enter the SMTP host.');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ValidationError('Enter a valid port.');
    if (!String(b.from ?? '').trim()) throw new ValidationError('Enter the From address, for example "Flight log <log@example.com>".');
    const security = b.security ?? (b.secure ? 'tls' : 'starttls');
    if (security !== 'starttls' && security !== 'tls' && security !== 'none') throw new ValidationError('Choose STARTTLS, SSL/TLS or None for the connection security.');
    mailer.save({ host: String(b.host), port, security, verifyCert: b.verifyCert !== false, user: String(b.user ?? ''), from: String(b.from), pass: typeof b.pass === 'string' ? b.pass : '' });
    return c.json({ config: mailer.config(), configured: mailer.configured() });
  });
  app.post('/api/admin/smtp/test', async (c) => {
    const to = c.get('user').email;
    try {
      const site = baseUrl(ctx, c);
      const m = renderEmail({
        preheader: 'The email settings work.', heading: 'Test email',
        paragraphs: ['If you can read this, the email settings work: invitations, password resets and defect alerts will be delivered.'],
        alert: { tone: 'info', text: 'Email is set up correctly.' },
        reason: 'you pressed Send a test email in Settings, Email', recipient: to, site,
      });
      await mailer.send(to, 'Flight log test email', m.text, m.html);
    } catch (e) {
      if (e instanceof MailError) return c.json({ error: e.message }, 422);
      throw e;
    }
    return c.json({ ok: true, to });
  });

  /* ---------- flight data sources: OpenSky Network and Flightradar24 ---------- */
  const opensky = () => {
    if (!ctx.opensky) throw new HttpError(503, 'OpenSky lookups are not available.');
    return ctx.opensky;
  };
  const fr24 = () => {
    if (!ctx.fr24) throw new HttpError(503, 'Flightradar24 lookups are not available.');
    return ctx.fr24;
  };
  /** Both sources at a glance, and which one is chosen. Never any key or secret. */
  const flightData = () => ({
    source: selectedSource(store),
    opensky: { config: opensky().config(), configured: opensky().configured(), credits: opensky().credits() },
    fr24: ctx.fr24 ? { config: fr24().config(), configured: fr24().configured(), usage: fr24().lastUsage() } : null,
  });
  app.get('/api/admin/flight-data', (c) => c.json(flightData()));
  app.put('/api/admin/flight-data/source', async (c) => {
    const b = await c.req.json();
    if (!isSourceId(b.source)) throw new ValidationError('Choose OpenSky or Flightradar24.');
    if (b.source === 'fr24') fr24();
    if (flightSync().running) throw new HttpError(409, 'A sync is running. Wait for it to finish, or cancel it, before changing the source.');
    setSelectedSource(store, b.source);
    return c.json(flightData());
  });
  app.put('/api/admin/fr24', async (c) => {
    const b = await c.req.json();
    const apiKey = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
    if (apiKey.length > 500) throw new ValidationError('That API key is too long.');
    if (b.remove === true) {
      if (selectedSource(store) === 'fr24') throw new ValidationError('Flightradar24 is the chosen source. Choose OpenSky first, then remove the key.');
      fr24().save({ remove: true });
    } else {
      if (!apiKey && !fr24().configured()) throw new ValidationError('Enter the API key.');
      fr24().save({ apiKey });
      if (apiKey) await fr24().freshUsage(); // a quick check that the key works, and the credits used so far
    }
    return c.json(flightData());
  });
  /** Checks a new Flightradar24 key against the usage report (no flight credits used). */
  app.post('/api/admin/fr24/check', async (c) => c.json({ usage: await fr24().usage(), ...flightData() }));

  app.get('/api/admin/opensky', (c) => c.json({ config: opensky().config(), configured: opensky().configured(), credits: opensky().credits() }));
  app.put('/api/admin/opensky', async (c) => {
    const b = await c.req.json();
    const clientId = typeof b.clientId === 'string' ? b.clientId.trim() : '';
    const clientSecret = typeof b.clientSecret === 'string' ? b.clientSecret : '';
    if (clientId.length > 200 || clientSecret.length > 500) throw new ValidationError('That client id or secret is too long.');
    if (clientId && !clientSecret.trim() && !opensky().config().secretSet) throw new ValidationError('Enter the client secret too.');
    opensky().save({ clientId, clientSecret });
    return c.json({ config: opensky().config(), configured: opensky().configured(), credits: opensky().credits() });
  });
  // The test box: flights one aircraft (registration or hex code) made on a day ({date}) or over a period ({from, to}),
  // from the source named ({source}), else the chosen one.
  app.post('/api/admin/opensky/flights', async (c) => {
    const b = await c.req.json();
    const from = String(b.from ?? b.date ?? '');
    const src = isSourceId(b.source) ? b.source : selectedSource(store);
    const lookup = src === 'fr24' ? fr24() : opensky();
    return c.json(await lookup.flightsBetween(String(b.aircraft ?? ''), from, String(b.to ?? '') || from));
  });

  /* ---------- Missing flights (OpenSky history) ---------- */
  const flightSync = () => {
    if (!ctx.flightSync || !ctx.opensky) throw new HttpError(503, 'Missing flights is not available.');
    return ctx.flightSync;
  };
  const syncState = () => {
    const s = flightSync();
    const source = s.source();
    return {
      source, sourceName: SOURCES[source], configured: s.configured(), nightly: s.nightly(), running: s.running, cancelling: s.cancelling, progress: s.progress,
      credits: { flights: ctx.opensky!.credits('flights'), tracks: ctx.opensky!.credits('tracks') },
      usage: ctx.fr24?.lastUsage() ?? null, fr24TrackMaxDays: FR24_TRACK_MAX_DAYS,
      runs: store.listSkyRuns(10), coverage: store.skyDayStats(source), maxBackfillDays: MAX_BACKFILL_DAYS,
    };
  };
  app.get('/api/admin/missing-flights', (c) => {
    const day = (k: string) => { const v = c.req.query(k) ?? ''; return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''; };
    const source = flightSync().source();
    // Flightradar24 knows the take off and landing times: those are used, else when the aircraft was first and last seen.
    const sky = store.listSkyFlights({ planeId: c.req.query('plane') || undefined, from: day('from'), to: day('to'), source }).map((f) => {
      const off = fr24Sec(f.raw?.datetime_takeoff), on = fr24Sec(f.raw?.datetime_landed);
      return { ...f, takeoff: off, landed: on, airborne: off != null && on != null ? [off, on] as const : null };
    });
    const match = matchLogged(sky.map((f) => (f.airborne ? { ...f, firstSeen: f.airborne[0], lastSeen: f.airborne[1] } : f)), store.listFlights());
    return c.json({
      ...syncState(),
      flights: sky.map((f) => ({
        id: f.id, planeId: f.planeId, icao24: f.icao24, callsign: f.callsign, firstSeen: f.firstSeen, lastSeen: f.lastSeen, takeoff: f.takeoff, landed: f.landed,
        from: f.from, to: f.to, day: f.day, trackStatus: f.trackStatus, source: f.source, loggedFlightId: match.get(f.id) ?? null,
        dismissedAt: f.dismissedAt ?? null, dismissedBy: f.dismissedBy ?? '', dismissNote: f.dismissNote ?? '',
      })),
    });
  });
  // Dismiss a tracked flight that is not one to log (someone else's flight, a ground run, a duplicate), or restore it.
  app.post('/api/admin/missing-flights/:id/dismiss', async (c) => {
    const f = store.getSkyFlight(c.req.param('id'));
    if (!f) throw new HttpError(404, 'Not found.');
    const body = await c.req.json().catch(() => ({}));
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) : '';
    store.setSkyDismissed(f.id, { by: c.get('user').name, note });
    return c.json({ ok: true });
  });
  app.delete('/api/admin/missing-flights/:id/dismiss', (c) => {
    const f = store.getSkyFlight(c.req.param('id'));
    if (!f) throw new HttpError(404, 'Not found.');
    store.setSkyDismissed(f.id, null);
    return c.json({ ok: true });
  });
  app.get('/api/admin/missing-flights/status', (c) => c.json(syncState()));
  app.post('/api/admin/missing-flights/sync', async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const from = typeof b.from === 'string' ? b.from : '';
    if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new ValidationError('Choose a date to sync from.');
    if (from) {
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const span = Math.round((Date.parse(yesterday) - Date.parse(from)) / 86400000) + 1;
      if (span > MAX_BACKFILL_DAYS) throw new ValidationError(`Sync up to ${MAX_BACKFILL_DAYS} days at a time: choose a date from ${new Date(Date.now() - MAX_BACKFILL_DAYS * 86400000).toISOString().slice(0, 10).split('-').reverse().join('/')}.`);
    }
    if (!flightSync().configured()) throw new ValidationError(`${SOURCES[flightSync().source()]} is not set up. Add the API keys under Settings, Flight data.`);
    flightSync().start({ trigger: 'manual', from: from || undefined }).catch(() => { /* recorded in the run log */ });
    return c.json(syncState(), 202);
  });
  app.post('/api/admin/missing-flights/cancel', (c) => {
    if (!flightSync().cancel()) return c.json({ error: 'No sync is running.' }, 409);
    return c.json(syncState());
  });
  app.put('/api/admin/missing-flights/nightly', async (c) => {
    flightSync().setNightly((await c.req.json()).on !== false);
    return c.json(syncState());
  });
  app.get('/api/admin/missing-flights/:id/track', (c) => {
    const f = store.getSkyFlight(c.req.param('id'));
    if (!f) return c.json({ error: 'Flight not found.' }, 404);
    return c.json({ status: f.trackStatus, path: store.skyTrack(f.id) ?? [] });
  });

  /* ---------- import and export ---------- */
  const names = () => {
    const planes = new Map(store.listPlanes().map((p) => [p.id, p.registration]));
    const users = new Map(store.listUsers().map((u) => [u.id, u.name]));
    return { plane: (id?: string) => planes.get(id ?? '') ?? '', user: (id?: string) => users.get(id ?? '') ?? '' };
  };

  app.get('/api/admin/export.csv', (c) => {
    const plane = c.req.query('plane'), user = c.req.query('user');
    const flights = store.listFlights().filter((f) => (!plane || f.planeId === plane) && (!user || f.userId === user));
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="flights.csv"');
    c.header('Cache-Control', 'no-store');
    return c.body(exportCsv(flights, store.planeRates(plane), names()));
  });

  app.get('/api/admin/export-bookings.csv', (c) => {
    const plane = c.req.query('plane'), user = c.req.query('user');
    const all = store.listBookings('0000-01-01T00:00', '9999-12-31T23:59', plane || undefined)
      .filter((b) => !user || b.userId === user);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="bookings.csv"');
    c.header('Cache-Control', 'no-store');
    return c.body(exportBookingsCsv(all, names()));
  });

  app.get('/api/admin/export-aircraft.csv', (c) => {
    const plane = c.req.query('plane');
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="aircraft.csv"');
    c.header('Cache-Control', 'no-store');
    return c.body(exportPlanesCsv(store.listPlanes().filter((p) => !plane || p.id === plane), store.listServices()));
  });

  app.get('/api/admin/export-settings.csv', (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="settings.csv"');
    c.header('Cache-Control', 'no-store');
    return c.body(exportSettingsCsv(currentSettings(store)));
  });

  app.post('/api/admin/import', async (c) => {
    const body = await c.req.json();
    if (typeof body.csv !== 'string' || !body.csv.trim()) throw new ValidationError('Choose a CSV file.');
    if (body.csv.length > 5_000_000) throw new ValidationError('That file is too large.');
    try {
      return c.json(runImport(store, body.csv, { planeId: String(body.planeId ?? ''), userId: String(body.userId ?? '') }, body.commit === true));
    } catch (e) {
      if (e instanceof ImportBlocked) return c.json({ error: e.message, errors: e.errors }, 400);
      throw e;
    }
  });

  /* ---------- backups ---------- */
  const backupFiles = () => {
    if (!existsSync(ctx.backupDir)) return [];
    return readdirSync(ctx.backupDir).filter((f) => /^flightlogger-[\w-]+\.db$/.test(f)).sort().reverse()
      .map((name) => { const s = statSync(join(ctx.backupDir, name)); return { name, size: s.size, modified: s.mtime.toISOString() }; });
  };
  app.get('/api/admin/backups', (c) => c.json({ backups: backupFiles(), keep: ctx.backupKeep }));
  app.post('/api/admin/backups', (c) => {
    runBackup(store, ctx.backupDir, ctx.backupKeep);
    return c.json({ backups: backupFiles() }, 201);
  });
  app.get('/api/admin/backups/:name', (c) => {
    const name = c.req.param('name');
    if (!/^flightlogger-[\w-]+\.db$/.test(name) || !backupFiles().some((f) => f.name === name)) return c.json({ error: 'Backup not found.' }, 404);
    c.header('Content-Type', 'application/octet-stream');
    c.header('Content-Disposition', `attachment; filename="${name}"`);
    return c.body(readFileSync(join(ctx.backupDir, name)));
  });

  /* ---------- restore ---------- */
  const UPLOAD = /^upload-[0-9a-f-]{36}\.tmp$/;
  const MAX_UPLOAD = 500 * 1024 * 1024;
  const clearOldUploads = () => {
    if (!existsSync(ctx.backupDir)) return;
    for (const f of readdirSync(ctx.backupDir).filter((n) => UPLOAD.test(n))) {
      const p = join(ctx.backupDir, f);
      if (Date.now() - statSync(p).mtimeMs > 3600_000) rmSync(p, { force: true });
    }
  };
  const inspect = (path: string) => {
    try { return Store.inspectBackup(path); } catch (e) { throw new HttpError(400, (e as Error).message); }
  };
  app.get('/api/admin/backups/:name/info', (c) => {
    const name = c.req.param('name');
    if (!/^flightlogger-[\w-]+\.db$/.test(name) || !backupFiles().some((f) => f.name === name)) return c.json({ error: 'Backup not found.' }, 404);
    return c.json({ info: inspect(join(ctx.backupDir, name)) });
  });
  // The browser sends the raw file; it is held here (not restored) until the admin confirms.
  app.post('/api/admin/backups/upload', async (c) => {
    const data = Buffer.from(await c.req.arrayBuffer());
    if (!data.length) throw new HttpError(400, 'The file is empty.');
    if (data.length > MAX_UPLOAD) throw new HttpError(400, 'The file is too large.');
    mkdirSync(ctx.backupDir, { recursive: true });
    clearOldUploads();
    const token = `upload-${randomUUID()}.tmp`;
    const path = join(ctx.backupDir, token);
    writeFileSync(path, data);
    try { return c.json({ token, info: inspect(path) }); } catch (e) { rmSync(path, { force: true }); throw e; }
  });
  app.post('/api/admin/backups/restore', async (c) => {
    const body = await c.req.json();
    if (body.confirm !== 'RESTORE') throw new HttpError(400, 'Type RESTORE to confirm.');
    const name = String(body.name ?? ''), token = String(body.token ?? '');
    let source: string;
    if (name) {
      if (!/^flightlogger-[\w-]+\.db$/.test(name) || !backupFiles().some((f) => f.name === name)) return c.json({ error: 'Backup not found.' }, 404);
      source = join(ctx.backupDir, name);
    } else if (UPLOAD.test(token) && existsSync(join(ctx.backupDir, token))) source = join(ctx.backupDir, token);
    else return c.json({ error: 'Choose a backup to restore.' }, 400);
    inspect(source);
    // Keep the current data first, so the restore can itself be undone.
    const safety = runBackup(store, ctx.backupDir, ctx.backupKeep + 1, 'before-restore');
    try {
      const info = store.restoreFrom(source);
      return c.json({ ok: true, info, safety: safety.split('/').pop() });
    } finally {
      if (source.endsWith('.tmp')) rmSync(source, { force: true });
    }
  });
}

export { HttpError };
