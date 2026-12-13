import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { devReload } from './devReload.ts';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, relative, sep } from 'node:path';
import { HttpError, type Ctx, type Env } from './ctx.ts';
import { MailError } from './mail.ts';
import { FlightDataError } from './flightData.ts';
import { SyncBusy } from './flightSync.ts';
import { ValidationError } from './validate.ts';
import { authRoutes } from './routes/auth.ts';
import { dataRoutes } from './routes/data.ts';
import { adminRoutes } from './routes/admin.ts';
import { auditMiddleware } from './audit.ts';
import { logtenRoutes } from './routes/logten.ts';
import { noticeRoutes } from './routes/notices.ts';
import { defectRoutes } from './routes/defects.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

export function createApp(ctx: Ctx): Hono<Env> {
  const { store, sessions } = ctx;
  const app = new Hono<Env>();

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    // Cross-site requests carry the origin only (no path); OpenStreetMap's tile servers refuse map tiles without it.
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://tile.openstreetmap.org https://server.arcgisonline.com; frame-ancestors 'none'");
  });

  app.get('/healthz', (c) => {
    try { store.count(); return c.json({ ok: true }); } catch { return c.json({ ok: false }, 500); }
  });

  // Development only: live reload of the browser when public/ changes.
  const inject = ctx.devReload ? devReload(app, ctx.publicDir) : (h: string) => h;

  // Static assets are public (they hold no data). The app shell itself needs a session, below.
  const files = new Map<string, string>();
  for (const f of walk(ctx.publicDir)) files.set('/' + relative(ctx.publicDir, f).split(sep).join('/'), f);
  const calcJs = () => {
    const built = join(ctx.srcDir, '..', 'dist', 'calc.js');
    const source = join(ctx.srcDir, 'calc.ts');
    // Use the build only if it is not older than the source, so a stale dist/ never hides a change in development.
    const fresh = existsSync(built) && (!existsSync(source) || statSync(built).mtimeMs >= statSync(source).mtimeMs);
    return fresh ? readFileSync(built, 'utf8') : stripTypeScriptTypes(readFileSync(source, 'utf8'));
  };
  app.get('/calc.js', (c) => { c.header('Content-Type', TYPES['.js']!); c.header('Cache-Control', 'no-store'); return c.body(calcJs()); });
  app.get('/login', (c) => { c.header('Content-Type', TYPES['.html']!); return c.body(inject(readFileSync(files.get('/login.html')!, 'utf8'))); });

  authRoutes(app, ctx);

  const serveStatic = (path: string, c: any) => {
    const file = files.get(path);
    if (!file) return null;
    const ext = file.slice(file.lastIndexOf('.'));
    c.header('Content-Type', TYPES[ext] ?? 'application/octet-stream');
    // Pages, styles and scripts change with every release: no-store so a proxy such as Cloudflare (which caches by file
    // extension) never serves an old copy next to a new page. The rest (images, data lists) may be revalidated.
    // Third-party libraries live in folders named with their version (public/vendor/leaflet-1.9.4), so they never change: cache them.
    c.header('Cache-Control', path.startsWith('/vendor/') ? 'public, max-age=31536000, immutable' : ['.html', '.css', '.js'].includes(ext) ? 'no-store' : 'no-cache');
    if (ext === '.html') return c.body(inject(readFileSync(file, 'utf8')));
    const data = readFileSync(file);
    // Videos (the Help pages' clips) are fetched in parts: Safari on iPhone will not play one any other way.
    if (ext === '.mp4' || ext === '.webm') {
      c.header('Accept-Ranges', 'bytes');
      const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '');
      if (range && (range[1] || range[2])) {
        const total = data.byteLength;
        const start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
        if (start >= total || start > end) { c.header('Content-Range', `bytes */${total}`); return c.body(null, 416); }
        c.header('Content-Range', `bytes ${start}-${end}/${total}`);
        return c.body(data.subarray(start, end + 1), 206);
      }
    }
    return c.body(data);
  };

  // API answers are private and change as people edit, so no cache (a browser, or a proxy such as Cloudflare, which
  // caches by file extension, e.g. .csv) may keep a copy. A route that sets its own Cache-Control keeps it.
  app.use('/api/*', async (c, next) => {
    await next();
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  // Everything else needs a signed-in, active user whose session is still current.
  app.use('*', async (c, next) => {
    const s = sessions.parse(getCookie(c, 'fl_session'));
    const u = s ? store.getUser(s.userId) : null;
    if (u && u.status === 'active' && u.sessionVersion === s!.version) { c.set('user', u); return next(); }
    const path = c.req.path;
    if (path.startsWith('/api/')) return c.json({ error: 'Not signed in.' }, 401);
    if (path !== '/' && path !== '/index.html') { const r = serveStatic(path, c); if (r) return r; }
    return c.redirect('/login');
  });

  // Writes must be JSON, which a cross-site form cannot send. Cross-origin DELETE needs a CORS preflight, which is never granted.
  // The backup upload is the one exception: it sends a raw file as octet-stream, which a cross-site page cannot send either (it needs a preflight).
  app.use('/api/*', async (c, next) => {
    const type = c.req.header('content-type') ?? '';
    const rawUpload = (c.req.path === '/api/admin/backups/upload' && type.startsWith('application/octet-stream'))
      || (c.req.path === '/api/admin/notices/media' && /^(application\/octet-stream|image\/|video\/)/.test(type)); // notice photos and videos
    if ((c.req.method === 'POST' || c.req.method === 'PUT') && !rawUpload && !type.includes('application/json')) return c.json({ error: 'JSON required.' }, 415);
    return next();
  });

  app.onError((e, c) => {
    if (e instanceof ValidationError) return c.json({ error: e.message }, 400);
    if (e instanceof HttpError) return c.json({ error: e.message }, e.status as 409);
    if (e instanceof MailError) return c.json({ error: e.message }, 422);
    if (e instanceof FlightDataError) {
      if (e.status >= 424) console.warn(`Flight data: ${c.req.method} ${c.req.path}: ${e.message}`); // outside trouble, for the app log
      return c.json({ error: e.message }, e.status as 422);
    }
    if (e instanceof SyncBusy) return c.json({ error: e.message }, 409);
    console.error(e);
    return c.json({ error: 'Something went wrong.' }, 500);
  });

  app.use('/api/*', auditMiddleware(ctx));

  dataRoutes(app, ctx);
  logtenRoutes(app, ctx);
  adminRoutes(app, ctx);
  // After adminRoutes: its administrators-only guard on /api/admin/* must run before the notice admin routes.
  noticeRoutes(app, ctx);
  defectRoutes(app, ctx);

  app.get('*', (c) => {
    const path = c.req.path === '/' ? '/index.html' : c.req.path;
    return serveStatic(path, c) ?? c.text('Not found', 404);
  });
  return app;
}
