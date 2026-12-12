import type { Context, Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import { baseUrl, HttpError, type Ctx, type Env } from '../ctx.ts';
import type { Defect, Store, UserRec } from '../db.ts';
import { htmlToText } from '../richtext.ts';
import { MAX_IMAGE_BYTES, ValidationError, imageType } from '../validate.ts';
import { parseRich } from './notices.ts';

/*
 * Aircraft defects, as a club's tech log records them. Pilots report what they find and can correct their own
 * reports while the defect is open; nobody but an administrator deletes one, so the history stays. Administrators
 * move a defect through its status (acknowledged, awaiting parts, scheduled, deferred) to rectified, recording when,
 * by whom (the engineer or maintenance organisation), the work done and the certificate of release to service.
 * Keep the lists in step with public/js/defects.js.
 */
export const DEFECT_CATEGORIES: [string, string][] = [
  ['airframe', 'Airframe and structure'],
  ['doors', 'Doors, windows and seats'],
  ['controls', 'Flight controls and trim'],
  ['gear', 'Landing gear, brakes and tyres'],
  ['engine', 'Engine, oil and cooling'],
  ['propeller', 'Propeller'],
  ['fuel', 'Fuel system'],
  ['electrical', 'Electrical and lighting'],
  ['avionics', 'Radios, transponder and navigation'],
  ['instruments', 'Flight instruments and pitot-static'],
  ['cabin', 'Heating, ventilation and cabin'],
  ['safety', 'Safety equipment (extinguisher, ELT, first aid)'],
  ['documents', 'Documents, placards and checklists'],
  ['other', 'Other'],
];
export const DEFECT_SEVERITIES: [string, string][] = [
  ['unserviceable', 'Unserviceable: do not fly'],
  ['restricted', 'Flyable with restrictions'],
  ['minor', 'Minor: does not affect airworthiness'],
];
export const DEFECT_PHASES: [string, string][] = [
  ['preflight', 'Pre-flight inspection'],
  ['ground', 'Engine start or taxi'],
  ['flight', 'In flight'],
  ['postflight', 'After flight'],
  ['maintenance', 'During maintenance'],
  ['other', 'Other'],
];
export const DEFECT_STATUSES: [string, string][] = [
  ['reported', 'Reported'],
  ['acknowledged', 'Acknowledged'],
  ['awaiting_parts', 'Awaiting parts'],
  ['scheduled', 'Scheduled for repair'],
  ['deferred', 'Deferred'],
  ['rectified', 'Rectified'],
  ['no_fault', 'No fault found'],
  ['withdrawn', 'Withdrawn'],
];
/** Statuses that end a defect: it no longer counts against the aircraft and its reporter can no longer change it. */
export const CLOSED_STATUSES = new Set(['rectified', 'no_fault', 'withdrawn']);
/** Statuses that need when and by whom it was dealt with. */
const DONE_STATUSES = new Set(['rectified', 'no_fault']);
export const MAX_DEFECT_IMAGES = 6;

const label = (list: [string, string][], key: string) => list.find((x) => x[0] === key)?.[1] ?? key;
const keys = (list: [string, string][]) => new Set(list.map((x) => x[0]));
const CATS = keys(DEFECT_CATEGORIES), SEVS = keys(DEFECT_SEVERITIES), PHASES = keys(DEFECT_PHASES), STATUSES = keys(DEFECT_STATUSES);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const p2 = (n: number) => String(n).padStart(2, '0');
const localNow = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const isLocalDateTime = (v: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + ':00Z'));
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
const fmt = (v: string) => (v ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}${v.length > 10 ? ' ' + v.slice(11, 16) : ''}` : '');

/** What a pilot may set: the report itself. */
export function parseDefectReport(b: any) {
  const title = text(b?.title, 150);
  if (!title) throw new ValidationError('Give the defect a short title, e.g. "Left landing light inoperative".');
  const reportedAt = text(b?.reportedAt, 16) || localNow();
  if (!isLocalDateTime(reportedAt)) throw new ValidationError('When it was found must be a date and time.');
  if (reportedAt > localNow().slice(0, 10) + 'T23:59') throw new ValidationError('When it was found cannot be in the future.');
  const severity = text(b?.severity, 20);
  if (!SEVS.has(severity)) throw new ValidationError('Choose how serious it is.');
  const category = text(b?.category, 20) || 'other';
  if (!CATS.has(category)) throw new ValidationError('Choose the part of the aircraft affected.');
  const phase = text(b?.phase, 20);
  if (phase && !PHASES.has(phase)) throw new ValidationError('Choose when it was found.');
  let tachoT10: number | null = null;
  if (b?.tacho !== undefined && b?.tacho !== null && String(b.tacho).trim() !== '') {
    const t = Number(b.tacho);
    if (!Number.isFinite(t) || t < 0 || t > 99999) throw new ValidationError('The tacho reading must be a number such as 1216.4.');
    tachoT10 = Math.round(t * 10);
  }
  const location = text(b?.location, 8).toUpperCase();
  if (location && !/^[A-Z0-9]{3,8}$/.test(location)) throw new ValidationError('Where the aircraft is should be an airfield code such as EGLK.');
  return { title, reportedAt, severity, category, phase, tachoT10, location, techlogRef: text(b?.techlogRef, 40), description: parseRich(b?.description, 'The description') };
}

/** What only an administrator may set: the status and how the defect was dealt with. */
export function parseDefectStatus(b: any, adminName: string) {
  const status = text(b?.status, 20) || 'reported';
  if (!STATUSES.has(status)) throw new ValidationError('Choose a status.');
  const scheduledFor = text(b?.scheduledFor, 10), deferredUntil = text(b?.deferredUntil, 10);
  if (scheduledFor && !isDate(scheduledFor)) throw new ValidationError('Scheduled for must be a date.');
  if (deferredUntil && !isDate(deferredUntil)) throw new ValidationError('Deferred until must be a date.');
  const out = { status, scheduledFor, deferredUntil, rectifiedAt: '', rectifiedBy: '', rectification: '', crsRef: '' };
  if (DONE_STATUSES.has(status)) {
    const at = text(b?.rectifiedAt, 16) || localNow();
    if (!isLocalDateTime(at)) throw new ValidationError(status === 'rectified' ? 'When it was rectified must be a date and time.' : 'When it was checked must be a date and time.');
    out.rectifiedAt = at;
    out.rectifiedBy = text(b?.rectifiedBy, 120) || adminName;
    out.rectification = text(b?.rectification, 4000);
    out.crsRef = text(b?.crsRef, 60);
  }
  return out;
}

/** New photos: PNG, JPEG, GIF or WebP, checked from their bytes, up to 4 MB each. */
export function parseDefectImages(list: unknown): { id: string; name: string; mime: string; data: Uint8Array }[] {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new ValidationError('The photos could not be read.');
  if (list.length > MAX_DEFECT_IMAGES) throw new ValidationError(`Add up to ${MAX_DEFECT_IMAGES} photos.`);
  return list.map((x: any) => {
    const name = text(x?.name, 80).replace(/[^\w.\- ]+/g, '') || 'photo';
    const data64 = typeof x?.data === 'string' ? x.data : '';
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data64)) throw new ValidationError(`"${name}" could not be read as an image.`);
    const data = new Uint8Array(Buffer.from(data64, 'base64'));
    if (data.byteLength > MAX_IMAGE_BYTES) throw new ValidationError(`"${name}" is larger than 4 MB.`);
    const mime = imageType(data);
    if (!mime) throw new ValidationError(`"${name}" is not a PNG, JPEG, GIF or WebP image.`);
    return { id: randomUUID(), name, mime, data };
  });
}

/** Open defects that make an aircraft unserviceable or restricted, for the calendar and notice board warnings. */
/** The open unserviceable defect that grounds this aircraft, if any. No one can book a grounded aircraft, administrators included. */
export function groundingDefect(store: Store, planeId: string): Defect | undefined {
  return store.listDefects().find((d) => d.planeId === planeId && d.severity === 'unserviceable' && !CLOSED_STATUSES.has(d.status));
}

export function openDefectWarnings(store: Store, planeIds: Set<string>) {
  return store.listDefects()
    .filter((d) => !CLOSED_STATUSES.has(d.status) && d.severity !== 'minor' && planeIds.has(d.planeId))
    .map((d) => ({ id: d.id, planeId: d.planeId, title: d.title, severity: d.severity, status: d.status, reportedAt: d.reportedAt }));
}

export function defectRoutes(app: Hono<Env>, ctx: Ctx) {
  const { store } = ctx;
  const isAdmin = (u: UserRec) => u.role === 'admin';
  /** Pilots see defects on the aircraft they can book, and always their own reports. */
  const canSee = (u: UserRec, d: Defect) => {
    if (isAdmin(u) || d.reportedBy === u.id) return true;
    const p = store.getPlane(d.planeId);
    return !!p && p.active && p.bookable;
  };
  const canEdit = (u: UserRec, d: Defect) => isAdmin(u) || (d.reportedBy === u.id && !CLOSED_STATUSES.has(d.status));
  const visible = (c: Context<Env>, id: string) => {
    const d = store.getDefect(id);
    if (!d || !canSee(c.get('user'), d)) throw new HttpError(404, 'Defect not found.');
    return d;
  };
  const reg = (id: string) => store.getPlane(id)?.registration ?? '';
  const full = (u: UserRec, d: Defect) => ({
    defect: { ...d, planeReg: reg(d.planeId), mine: d.reportedBy === u.id, canEdit: canEdit(u, d), closed: CLOSED_STATUSES.has(d.status) },
    comments: store.listDefectComments(d.id),
    images: store.listDefectImages(d.id).map((im) => ({ ...im, canRemove: canEdit(u, d) && (isAdmin(u) || im.userId === u.id) })),
  });
  const checkPlane = (u: UserRec, planeId: unknown) => {
    const p = typeof planeId === 'string' ? store.getPlane(planeId) : null;
    if (!p || !p.active || (!isAdmin(u) && !p.bookable)) throw new ValidationError('Choose the aircraft.');
    return p;
  };
  /** The photos a request removes: only ones this person may remove (their own, or any for an administrator). */
  const removable = (u: UserRec, d: Defect, ids: unknown) =>
    Array.isArray(ids) ? store.listDefectImages(d.id).filter((im) => ids.includes(im.id) && (isAdmin(u) || im.userId === u.id)) : [];

  /** Emails the administrators about a new defect, when email is set up. Never holds up or fails the report. */
  const tellAdmins = (c: Context<Env>, d: Defect) => {
    if (!ctx.mailer.configured()) return;
    const to = store.listUsers().filter((u) => u.role === 'admin' && u.status === 'active' && u.email && u.id !== d.reportedBy).map((u) => u.email);
    if (!to.length) return;
    const lines = [
      `${d.reporterName} reported a defect on ${reg(d.planeId)}.`, '',
      `Title: ${d.title}`, `Severity: ${label(DEFECT_SEVERITIES, d.severity)}`, `System: ${label(DEFECT_CATEGORIES, d.category)}`,
      `Found: ${fmt(d.reportedAt)}${d.phase ? ' (' + label(DEFECT_PHASES, d.phase).toLowerCase() + ')' : ''}`,
      d.location ? `Aircraft at: ${d.location}` : '', d.tachoT10 != null ? `Tacho: ${(d.tachoT10 / 10).toFixed(1)}` : '',
      '', htmlToText(d.description), '', `Open it: ${baseUrl(ctx, c)}/#/defects/${d.id}`,
    ].filter((l, i, a) => l !== '' || a[i - 1] !== '');
    ctx.mailer.send(to, `Defect on ${reg(d.planeId)}: ${d.title}${d.severity === 'unserviceable' ? ' (UNSERVICEABLE)' : ''}`, lines.join('\n'))
      .catch((e) => console.warn('Defect email not sent:', e?.message ?? e));
  };

  app.get('/api/defects', (c) => {
    const me = c.get('user');
    const list = store.listDefects().filter((d) => canSee(me, d)).map((d) => ({
      id: d.id, planeId: d.planeId, planeReg: reg(d.planeId), title: d.title, status: d.status, severity: d.severity, category: d.category,
      reportedAt: d.reportedAt, reporterName: d.reporterName, mine: d.reportedBy === me.id, closed: CLOSED_STATUSES.has(d.status),
      rectifiedAt: d.rectifiedAt, scheduledFor: d.scheduledFor, updatedAt: d.updatedAt, comments: d.comments, images: d.images,
    }));
    return c.json({ defects: list });
  });

  app.get('/api/defects/images/:id', (c) => {
    const im = store.getDefectImage(c.req.param('id'));
    if (!im) return c.json({ error: 'Photo not found.' }, 404);
    visible(c, im.defectId);
    // The type was checked from the bytes when it was uploaded. nosniff and a sandbox stop it being run as anything else.
    c.header('Content-Type', im.mime);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Content-Security-Policy', "default-src 'none'; sandbox");
    c.header('Cache-Control', 'private, max-age=86400');
    return c.body(im.data as unknown as ArrayBuffer);
  });

  app.get('/api/defects/:id', (c) => c.json(full(c.get('user'), visible(c, c.req.param('id')))));

  app.post('/api/defects', async (c) => {
    const me = c.get('user');
    const b = await c.req.json();
    const plane = checkPlane(me, b?.planeId);
    const report = parseDefectReport(b);
    const now = new Date().toISOString();
    const d: Defect = {
      id: randomUUID(), planeId: plane.id, reportedBy: me.id, reporterName: me.name, ...report,
      location: report.location || plane.home,
      status: 'reported', scheduledFor: '', deferredUntil: '', rectifiedAt: '', rectifiedBy: '', rectification: '', crsRef: '',
      createdAt: now, updatedAt: now, updatedByName: me.name,
    };
    const imgs = parseDefectImages(b?.images); // checked before anything is saved
    store.saveDefect(d);
    for (const im of imgs) store.addDefectImage(d.id, me.id, im);
    tellAdmins(c, d);
    return c.json(full(me, d), 201);
  });

  app.put('/api/defects/:id', async (c) => {
    const me = c.get('user');
    const old = visible(c, c.req.param('id'));
    if (!canEdit(me, old)) {
      return c.json({ error: old.reportedBy === me.id ? 'This defect is closed, so it can no longer be changed. Report a new one if the problem is back.' : 'You can only change defects you reported.' }, 403);
    }
    const b = await c.req.json();
    const plane = b?.planeId && b.planeId !== old.planeId ? checkPlane(me, b.planeId) : null;
    const report = parseDefectReport(b);
    let d: Defect = { ...old, ...report, planeId: plane?.id ?? old.planeId, updatedAt: new Date().toISOString(), updatedByName: me.name };
    let statusNote: Parameters<Store['addDefectComment']>[0] | null = null;
    if (isAdmin(me)) {
      const st = parseDefectStatus(b, me.name);
      d = { ...d, ...st };
      if (st.status !== old.status) {
        let note = `Status changed from ${label(DEFECT_STATUSES, old.status)} to ${label(DEFECT_STATUSES, st.status)}`;
        if (st.status === 'scheduled' && st.scheduledFor) note += `, for ${fmt(st.scheduledFor)}`;
        if (st.status === 'deferred' && st.deferredUntil) note += `, until ${fmt(st.deferredUntil)}`;
        if (DONE_STATUSES.has(st.status)) note += `: ${fmt(st.rectifiedAt)} by ${st.rectifiedBy}`;
        statusNote = { id: randomUUID(), defectId: d.id, userId: me.id, userName: me.name, kind: 'status', body: note + '.', createdAt: new Date().toISOString() };
      }
    }
    // Check everything before changing anything.
    const add = parseDefectImages(b?.images), drop = removable(me, d, b?.removeImages);
    if (store.listDefectImages(d.id).length - drop.length + add.length > MAX_DEFECT_IMAGES) throw new ValidationError(`A defect can have up to ${MAX_DEFECT_IMAGES} photos.`);
    if (isAdmin(me) && d.status !== old.status) store.addDefectComment(statusNote!);
    for (const im of drop) store.deleteDefectImage(im.id);
    for (const im of add) store.addDefectImage(d.id, me.id, im);
    store.saveDefect(d);
    return c.json(full(me, d));
  });

  app.delete('/api/defects/:id', (c) => {
    const me = c.get('user');
    if (!isAdmin(me)) return c.json({ error: 'Only an administrator can delete a defect.' }, 403);
    visible(c, c.req.param('id'));
    store.deleteDefect(c.req.param('id'));
    return c.json({ ok: true });
  });

  app.post('/api/defects/:id/comments', async (c) => {
    const me = c.get('user');
    if (!isAdmin(me)) return c.json({ error: 'Only an administrator can add comments.' }, 403);
    const d = visible(c, c.req.param('id'));
    const body = text((await c.req.json())?.body, 4000);
    if (!body) throw new ValidationError('Write a comment first.');
    store.addDefectComment({ id: randomUUID(), defectId: d.id, userId: me.id, userName: me.name, kind: 'comment', body, createdAt: new Date().toISOString() });
    store.saveDefect({ ...d, updatedAt: new Date().toISOString(), updatedByName: me.name });
    return c.json(full(me, store.getDefect(d.id)!), 201);
  });

  app.delete('/api/defects/comments/:id', (c) => {
    const me = c.get('user');
    if (!isAdmin(me)) return c.json({ error: 'Only an administrator can delete comments.' }, 403);
    const cm = store.getDefectComment(c.req.param('id'));
    if (!cm || cm.kind !== 'comment') return c.json({ error: 'Comment not found.' }, 404);
    store.deleteDefectComment(cm.id);
    return c.json(full(me, store.getDefect(cm.defectId)!));
  });
}
