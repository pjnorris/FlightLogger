import type { Context, MiddlewareHandler } from 'hono';
import { clientKey, type Ctx, type Env } from './ctx.ts';

/** What the audit log page offers to filter on: the part of an action before the first dot. */
export const AUDIT_CATEGORIES: Record<string, string> = {
  auth: 'Sign in and out', flight: 'Flights', calendar: 'Calendar', user: 'People', aircraft: 'Aircraft',
  settings: 'Settings', logten: 'LogTen', data: 'Exports, imports, backups', feedback: 'Feedback', account: 'Own account', notice: 'Notice board', defect: 'Defects',
};

/** Record one event. Never throws: a problem with the log must not break what the person was doing. */
export function recordAudit(ctx: Ctx, c: Context, action: string, who: { id?: string | null; name: string }, detail = '', target = '') {
  try { ctx.store.audit({ userId: who.id ?? null, userName: who.name, action, target, detail, ip: clientKey(c) }); } catch (e) { console.error('Audit log failed:', e); }
}

const nice = (iso: string) => iso.replace('T', ' ').slice(0, 16);

/**
 * Records every change made through the API (and every export or download) by someone signed in.
 * Only requests that succeeded are recorded. Request bodies are never stored whole: the detail is a short
 * sentence built from named fields, so passwords, tokens and uploaded files can never end up in the log.
 */
export function auditMiddleware(ctx: Ctx): MiddlewareHandler<Env> {
  const { store } = ctx;
  const reg = (id?: string | null) => (id ? store.getPlane(id)?.registration ?? '' : '');
  const person = (id?: string | null) => (id ? store.getUser(id)?.name ?? '' : '');
  const flightText = (f: any) => f ? `${f.date} ${f.from}→${f.to}${reg(f.planeId) ? ' in ' + reg(f.planeId) : ''}${person(f.userId) ? ', pilot ' + person(f.userId) : ''}${f.kind === 'maintenance' ? ' (maintenance)' : ''}` : '';
  const bookingText = (b: any) => b ? `${reg(b.planeId)} ${nice(b.start)} to ${nice(b.end).slice(b.start.slice(0, 10) === b.end.slice(0, 10) ? 11 : 0)}${b.kind === 'maintenance' ? ' (maintenance)' : ''}${person(b.userId) ? ' for ' + person(b.userId) : ''}${b.instructorId ? ', instructor ' + person(b.instructorId) : ''}` : '';
  const userText = (u: any) => u ? `${u.name} <${u.email}>` : '';

  /** A description of the thing a request is about, read before the request changes it. */
  const before = (path: string, id: string): string => {
    if (!id) return '';
    if (path.includes('/flights/')) return flightText(store.getFlight(id));
    if (path.includes('/bookings/')) return bookingText(store.getBooking(id));
    if (path.includes('/admin/users/')) return userText(store.getUser(id));
    if (path.includes('/admin/planes/')) return reg(id);
    if (path.includes('/admin/maintenance/')) return store.getMaintenance(id)?.title ?? '';
    if (path.includes('/admin/blocks/')) { const b = store.getBlock(id); return b ? `${reg(b.planeId)} ${nice(b.start)} to ${nice(b.end)}` : ''; }
    if (path.includes('/admin/notices/')) return store.getNotice(id)?.title ?? '';
    if (path.includes('/defects/comments/')) { const cm = store.getDefectComment(id); const d = cm && store.getDefect(cm.defectId); return d ? `${reg(d.planeId)}: ${d.title}` : ''; }
    if (path.includes('/defects/')) { const d = store.getDefect(id); return d ? `${reg(d.planeId)}: ${d.title}` : ''; }
    if (path.includes('/admin/feedback/')) { const f = store.getFeedback(id); return f ? `from ${f.userName}` : ''; }
    return '';
  };

  const fields = (body: any, names: string[]) => names.filter((n) => body && body[n] !== undefined && body[n] !== '').join(', ');

  return async (c, next) => {
    const method = c.req.method;
    const isWrite = method === 'POST' || method === 'PUT' || method === 'DELETE';
    const isRead = method === 'GET' && /\.csv$|^\/api\/admin\/backups\/[^/]+$/.test(c.req.path);
    if (!isWrite && !isRead) return next();
    const me = c.get('user');
    const path0 = c.req.path;
    const id0 = c.req.path.split('/').pop() ?? '';
    // For paths like /api/admin/users/:id/invite the id is the second-to-last segment.
    const idGuess = /\/(invite|acknowledge|services|maintenance|blocks|comments|status|dismiss)$/.test(path0) ? path0.split('/').slice(-2)[0]! : id0;
    const was = isWrite && method !== 'POST' || /\/(invite|acknowledge|comments|status)$/.test(path0) ? before(path0, idGuess) : '';
    await next();
    if (c.res.status >= 400) return;

    let body: any = null, res: any = null;
    if ((c.req.header('content-type') ?? '').includes('application/json')) { try { body = await c.req.json(); } catch { /* none */ } }
    try { if ((c.res.headers.get('content-type') ?? '').includes('application/json')) res = await c.res.clone().json(); } catch { /* none */ }

    const key = `${method} ${c.req.routePath}`;
    let action = '', detail = '', target = id0;
    switch (key) {
      case 'POST /api/flights': action = 'flight.create'; detail = flightText(res?.flight); target = res?.flight?.id ?? ''; break;
      case 'PUT /api/flights/:id': action = 'flight.update'; detail = flightText(res?.flight); break;
      case 'DELETE /api/flights/:id': action = 'flight.delete'; detail = was; break;
      case 'POST /api/bookings': action = 'calendar.booking-create'; detail = bookingText(res?.booking); target = res?.booking?.id ?? ''; break;
      case 'PUT /api/bookings/:id': action = 'calendar.booking-update'; detail = bookingText(res?.booking); break;
      case 'DELETE /api/bookings/:id': action = 'calendar.booking-delete'; detail = was; break;
      case 'POST /api/admin/planes/:id/blocks': action = 'calendar.block-create'; detail = `${reg(idGuess)} ${nice(String(body?.start ?? ''))} to ${nice(String(body?.end ?? ''))}${body?.reason ? ': ' + body.reason : ''}`; target = res?.block?.id ?? idGuess; break;
      case 'PUT /api/admin/blocks/:id': action = 'calendar.block-update'; detail = was; break;
      case 'DELETE /api/admin/blocks/:id': action = 'calendar.block-delete'; detail = was; break;
      case 'POST /api/admin/users': action = 'user.create'; detail = userText(res?.user) + (res?.user?.role === 'admin' ? ' as administrator' : ''); target = res?.user?.id ?? ''; break;
      case 'POST /api/admin/users/:id/invite': action = 'user.invite'; detail = was; break;
      case 'PUT /api/admin/users/:id': action = 'user.update'; detail = `${was}: changed ${fields(body, ['name', 'email', 'role', 'instructor', 'status', 'password']) || 'nothing'}${body?.status ? ' (now ' + body.status + ')' : ''}${body?.role ? ' (role ' + body.role + ')' : ''}`; break;
      case 'DELETE /api/admin/users/:id': action = 'user.delete'; detail = was; break;
      case 'PUT /api/me': action = 'account.profile'; detail = 'Updated own details'; target = me.id; break;
      case 'POST /api/me/password': action = 'account.password'; detail = 'Changed own password'; target = me.id; break;
      case 'POST /api/me/reset-request': action = 'account.reset-request'; detail = 'Asked for a password reset link'; target = me.id; break;
      case 'POST /api/logten/links': action = 'logten.prepare'; detail = `Prepared ${res?.count ?? 0} flight${res?.count === 1 ? '' : 's'} for LogTen`; target = ''; break;
      case 'POST /api/logbook/csv': action = 'data.logbook'; detail = `Exported ${res?.count ?? 0} flight${res?.count === 1 ? '' : 's'} as a logbook CSV`; target = ''; break;
      case 'PUT /api/admin/logten/mapping': action = 'settings.logten-mapping'; detail = body?.reset ? 'Reset the LogTen field mappings to the defaults' : `Saved the LogTen field mappings (${res?.fields ?? 0} fields sent)`; target = ''; break;
      case 'POST /api/logten/sent': action = 'logten.sent'; detail = `Marked ${res?.count ?? 0} flight${res?.count === 1 ? '' : 's'} as sent to LogTen`; target = ''; break;
      case 'POST /api/feedback': action = 'feedback.create'; detail = String(res?.feedback?.category ?? ''); target = res?.feedback?.id ?? ''; break;
      case 'PUT /api/admin/feedback/:id': action = 'feedback.update'; detail = was; break;
      case 'POST /api/admin/feedback/:id/acknowledge': action = 'feedback.acknowledge'; detail = `${was}${body?.acknowledged === false ? ' (marked new again)' : ''}`; break;
      case 'DELETE /api/admin/feedback/:id': action = 'feedback.delete'; detail = was; break;
      case 'POST /api/admin/notices': action = 'notice.create'; detail = String(res?.notice?.title ?? ''); target = res?.notice?.id ?? ''; break;
      case 'PUT /api/admin/notices/:id': action = 'notice.update'; detail = String(res?.notice?.title ?? was); break;
      case 'POST /api/admin/notices/media': action = 'notice.media'; detail = `Uploaded ${String(res?.media?.kind ?? 'a file')} ${String(res?.media?.name ?? '')} (${Math.round((res?.media?.size ?? 0) / 1024)} KB)`; target = res?.media?.id ?? ''; break;
      case 'DELETE /api/admin/notices/:id': action = 'notice.delete'; detail = was; break;
      case 'POST /api/defects': action = 'defect.create'; detail = `${reg(res?.defect?.planeId)}: ${String(res?.defect?.title ?? '')} (${String(res?.defect?.severity ?? '')})`; target = res?.defect?.id ?? ''; break;
      case 'PUT /api/defects/:id': action = 'defect.update'; detail = `${reg(res?.defect?.planeId)}: ${String(res?.defect?.title ?? '')}, status ${String(res?.defect?.status ?? '')}`; break;
      case 'DELETE /api/defects/:id': action = 'defect.delete'; detail = was; break;
      case 'POST /api/defects/:id/comments': action = 'defect.comment'; detail = was; target = idGuess; break;
      case 'POST /api/defects/:id/status': action = 'defect.status'; detail = `${was}, status ${String(res?.defect?.status ?? '')}`; target = idGuess; break;
      case 'DELETE /api/defects/comments/:id': action = 'defect.comment-delete'; detail = was; break;
      case 'POST /api/admin/planes': action = 'aircraft.create'; detail = String(res?.plane?.registration ?? body?.registration ?? ''); target = res?.plane?.id ?? ''; break;
      case 'PUT /api/admin/planes/:id': action = 'aircraft.update'; detail = was; break;
      case 'DELETE /api/admin/planes/:id': action = 'aircraft.delete'; detail = was; break;
      case 'POST /api/admin/planes/:id/services': action = 'aircraft.service-create'; detail = reg(idGuess); target = idGuess; break;
      case 'PUT /api/admin/services/:id': action = 'aircraft.service-update'; break;
      case 'DELETE /api/admin/services/:id': action = 'aircraft.service-delete'; break;
      case 'POST /api/admin/planes/:id/maintenance': action = 'aircraft.maintenance-create'; detail = `${reg(idGuess)}: ${String(body?.title ?? '')}`; target = idGuess; break;
      case 'PUT /api/admin/maintenance/:id': action = 'aircraft.maintenance-update'; detail = was; break;
      case 'DELETE /api/admin/maintenance/:id': action = 'aircraft.maintenance-delete'; detail = was; break;
      case 'PUT /api/admin/general': action = 'settings.general'; detail = 'Changed general settings'; target = ''; break;
      case 'PUT /api/admin/smtp': action = 'settings.smtp'; detail = 'Changed the email server settings'; target = ''; break;
      case 'POST /api/admin/smtp/test': action = 'settings.smtp-test'; detail = 'Sent a test email'; target = ''; break;
      case 'POST /api/admin/missing-flights/sync': action = 'settings.opensky-sync'; detail = `Started a ${res?.sourceName ?? 'flight data'} sync${body?.from ? ' from ' + String(body.from) : ''}`; target = ''; break;
      case 'POST /api/admin/missing-flights/cancel': action = 'settings.opensky-cancel'; detail = `Cancelled the running ${res?.sourceName ?? 'flight data'} sync`; target = ''; break;
      case 'POST /api/admin/missing-flights/:id/dismiss': case 'DELETE /api/admin/missing-flights/:id/dismiss': {
        const f = store.getSkyFlight(idGuess);
        const what = f ? `${reg(f.planeId)} ${f.day.split('-').reverse().join('/')} ${f.from || '?'} → ${f.to || '?'}` : idGuess;
        action = method === 'POST' ? 'flight.missing-dismiss' : 'flight.missing-restore';
        detail = method === 'POST' ? `Dismissed ${what} on Missing flights${body?.note ? ': ' + String(body.note).slice(0, 120) : ''}` : `Restored ${what} on Missing flights`;
        target = idGuess; break;
      }
      case 'PUT /api/admin/missing-flights/nightly': action = 'settings.opensky-nightly'; detail = body?.on === false ? 'Switched the nightly flight data sync off' : 'Switched the nightly flight data sync on'; target = ''; break;
      case 'PUT /api/admin/flight-data/source': action = 'settings.flight-source'; detail = `Chose ${body?.source === 'fr24' ? 'Flightradar24' : 'OpenSky'} as the flight data source`; target = ''; break;
      case 'PUT /api/admin/fr24': action = 'settings.fr24'; detail = body?.remove === true ? 'Removed the Flightradar24 API key' : 'Changed the Flightradar24 API key'; target = ''; break; // never the key itself
      case 'PUT /api/admin/opensky': action = 'settings.opensky'; detail = body?.clientId ? 'Changed the OpenSky API settings' : 'Removed the OpenSky API settings'; target = ''; break;
      case 'POST /api/admin/import':
        if (body?.commit !== true) return; // a preview changes nothing
        action = 'data.import'; detail = 'Imported flights from a CSV file'; target = ''; break;
      case 'POST /api/admin/backups': action = 'data.backup'; detail = 'Made a backup'; target = ''; break;
      case 'POST /api/admin/backups/upload': action = 'data.backup-upload'; detail = 'Uploaded a backup file'; target = ''; break;
      case 'POST /api/admin/backups/restore': action = 'data.restore'; detail = `Restored ${body?.name ? String(body.name) : 'an uploaded backup'}`; target = ''; break;
      case 'GET /api/admin/backups/:name': action = 'data.backup-download'; detail = id0; break;
      default:
        if (method === 'GET' && /^\/api\/admin\/(export|reports).*\.csv$/.test(c.req.path)) { action = 'data.export'; detail = c.req.path.replace('/api/admin/', ''); target = ''; }
    }
    if (action) recordAudit(ctx, c, action, { id: me.id, name: me.name }, detail.trim(), target);
  };
}
