import type { Context, Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import { HttpError, type Ctx, type Env } from '../ctx.ts';
import type { Notice } from '../db.ts';
import { MAX_RICH_INPUT, MAX_RICH_OUTPUT, htmlToText, mediaIds, sanitizeHtml } from '../richtext.ts';
import { ValidationError, imageType } from '../validate.ts';

export const MAX_NOTICE_IMAGE = 10 * 1024 * 1024;
export const MAX_NOTICE_VIDEO = 100 * 1024 * 1024;
const PER_PAGE = [5, 10, 20, 50];

/** The type of an uploaded video, from its bytes: MP4 or MOV (an ISO "ftyp" box), or WebM. */
export function videoType(b: Uint8Array): string | null {
  if (b.length > 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8]!, b[9]!, b[10]!, b[11]!);
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  }
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  return null;
}

/** One page of a list: `page` counts from 1; `per` is one of PER_PAGE. */
function paginate<T>(list: T[], c: Context<Env>, defPer: number) {
  const per = PER_PAGE.includes(Number(c.req.query('per'))) ? Number(c.req.query('per')) : defPer;
  const pages = Math.max(1, Math.ceil(list.length / per));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(c.req.query('page')) || 1)));
  return { items: list.slice((page - 1) * per, page * per), total: list.length, page, pages, per };
}

const p2 = (n: number) => String(n).padStart(2, '0');
/** Today's date where the server is (TZ, normally Europe/London), "YYYY-MM-DD". */
export const localToday = (ctx: Ctx) => {
  if (ctx.today) return ctx.today();
  const d = new Date();
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));

/** Rich text from the editor: cleaned, and refused when far too long. */
export function parseRich(v: unknown, what: string, opts: { media?: boolean } = {}): string {
  if (v == null || v === '') return '';
  if (typeof v !== 'string') throw new ValidationError(`${what} could not be read.`);
  if (v.length > MAX_RICH_INPUT) throw new ValidationError(`${what} is too long.`);
  const html = sanitizeHtml(v, opts);
  if (html.length > MAX_RICH_OUTPUT) throw new ValidationError(`${what} is too long.`);
  return htmlToText(html) || /<(img|video) /.test(html) ? html : ''; // nothing but empty paragraphs counts as empty
}

export function parseNotice(body: any, today: string): { title: string; body: string; activeFrom: string; activeTo: string; pinned: boolean } {
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 150) : '';
  if (!title) throw new ValidationError('Give the notice a title.');
  const activeFrom = body?.activeFrom ? String(body.activeFrom) : today;
  if (!isDate(activeFrom)) throw new ValidationError('Active from must be a date.');
  const activeTo = body?.activeTo ? String(body.activeTo) : '';
  if (activeTo && !isDate(activeTo)) throw new ValidationError('Active to must be a date, or blank for no end.');
  if (activeTo && activeTo < activeFrom) throw new ValidationError('Active to cannot be before active from.');
  return { title, body: parseRich(body?.body, 'The notice', { media: true }), activeFrom, activeTo, pinned: body?.pinned === true };
}

/** Where a notice stands on a day: showing, not yet showing, or finished. */
export const noticeState = (n: Pick<Notice, 'activeFrom' | 'activeTo'>, today: string) =>
  n.activeFrom > today ? 'scheduled' : n.activeTo && n.activeTo < today ? 'expired' : 'active';

/** Everyone reads the notices showing today; administrators manage all of them under /api/admin/notices. */
export function noticeRoutes(app: Hono<Env>, ctx: Ctx) {
  const { store } = ctx;
  const forReader = (n: Notice) => ({ id: n.id, title: n.title, body: n.body, activeFrom: n.activeFrom, activeTo: n.activeTo, pinned: n.pinned, author: n.createdByName, updatedAt: n.updatedAt });

  app.get('/api/notices', (c) => {
    const pg = paginate(store.listNotices(localToday(ctx)), c, 10);
    return c.json({ notices: pg.items.map(forReader), total: pg.total, page: pg.page, pages: pg.pages, per: pg.per, today: localToday(ctx) });
  });

  app.get('/api/admin/notices', (c) => {
    const today = localToday(ctx);
    const pg = paginate(store.listNotices(), c, 20);
    return c.json({ notices: pg.items.map((n) => ({ ...n, state: noticeState(n, today) })), total: pg.total, page: pg.page, pages: pg.pages, per: pg.per, today });
  });

  /* Photos and videos for notices. Uploaded as the file's own bytes (not JSON), so a video is not inflated by base64. */
  app.post('/api/admin/notices/media', async (c) => {
    const data = new Uint8Array(await c.req.arrayBuffer());
    if (!data.byteLength) throw new ValidationError('The file is empty.');
    const image = imageType(data), video = image ? null : videoType(data);
    if (!image && !video) throw new ValidationError('Choose a photo (JPEG, PNG, GIF or WebP) or a video (MP4, MOV or WebM).');
    if (image && data.byteLength > MAX_NOTICE_IMAGE) throw new ValidationError('That photo is larger than 10 MB.');
    if (video && data.byteLength > MAX_NOTICE_VIDEO) throw new ValidationError('That video is larger than 100 MB. Trim it or export it at a lower resolution.');
    let name = 'file';
    try { name = decodeURIComponent(c.req.header('x-file-name') ?? '').replace(/[^\w.\- ]+/g, '').slice(0, 80) || (image ? 'photo' : 'video'); } catch { /* keep the default */ }
    const id = randomUUID();
    store.addNoticeMedia({ id, name, mime: (image ?? video)!, data, createdBy: c.get('user').id });
    return c.json({ media: { id, name, mime: image ?? video, kind: image ? 'image' : 'video', size: data.byteLength, url: '/api/notices/media/' + id } }, 201);
  });

  /** The last few files served, so a video played in parts is not read from the database for every part. */
  const recent = new Map<string, Uint8Array>();
  const dataOf = (id: string) => {
    let d = recent.get(id);
    if (!d) {
      d = store.noticeMediaData(id) ?? undefined;
      if (!d) return null;
      recent.set(id, d);
      while (recent.size > 3) recent.delete(recent.keys().next().value!);
    }
    return d;
  };

  app.get('/api/notices/media/:id', (c) => {
    const me = c.get('user');
    const info = store.noticeMediaInfo(c.req.param('id'));
    // Everyone can see what is in a notice showing today; administrators can also see drafts, scheduled and ended ones.
    const n = info?.noticeId ? store.getNotice(info.noticeId) : null;
    if (!info || (me.role !== 'admin' && (!n || noticeState(n, localToday(ctx)) !== 'active'))) throw new HttpError(404, 'Not found.');
    const data = dataOf(info.id);
    if (!data) throw new HttpError(404, 'Not found.');
    // The type was checked from the bytes when it was uploaded. nosniff and a sandbox stop it being run as anything else.
    c.header('Content-Type', info.mime);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Content-Security-Policy', "default-src 'none'; sandbox");
    c.header('Cache-Control', 'private, max-age=86400');
    c.header('Accept-Ranges', 'bytes');
    // Videos are fetched in parts (Safari on iPhone will not play one any other way).
    const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '');
    if (range && (range[1] || range[2])) {
      const total = data.byteLength;
      let start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
      let end = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
      if (start >= total || start > end) { c.header('Content-Range', `bytes */${total}`); return c.body(null, 416); }
      c.header('Content-Range', `bytes ${start}-${end}/${total}`);
      return c.body(data.subarray(start, end + 1) as unknown as ArrayBuffer, 206);
    }
    return c.body(data as unknown as ArrayBuffer);
  });

  app.post('/api/admin/notices', async (c) => {
    const me = c.get('user');
    const v = parseNotice(await c.req.json(), localToday(ctx));
    const now = new Date().toISOString();
    const n: Notice = { id: randomUUID(), ...v, createdBy: me.id, createdByName: me.name, createdAt: now, updatedByName: me.name, updatedAt: now };
    store.saveNotice(n);
    store.syncNoticeMedia(n.id, mediaIds(n.body));
    return c.json({ notice: n }, 201);
  });

  app.put('/api/admin/notices/:id', async (c) => {
    const old = store.getNotice(c.req.param('id'));
    if (!old) return c.json({ error: 'Notice not found.' }, 404);
    const v = parseNotice(await c.req.json(), localToday(ctx));
    const n: Notice = { ...old, ...v, updatedByName: c.get('user').name, updatedAt: new Date().toISOString() };
    store.saveNotice(n);
    store.syncNoticeMedia(n.id, mediaIds(n.body));
    return c.json({ notice: n });
  });

  app.delete('/api/admin/notices/:id', (c) => {
    if (!store.getNotice(c.req.param('id'))) return c.json({ error: 'Notice not found.' }, 404);
    store.deleteNotice(c.req.param('id'));
    return c.json({ ok: true });
  });
}
