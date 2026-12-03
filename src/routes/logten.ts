import type { Hono } from 'hono';
import { logbookCsv } from '../logbook.ts';
import { DEFAULT_MAPPING, LOGTEN_FIELDS, SOURCES, cleanMapping } from '../logtenFields.ts';
import { logtenEntity, logtenHash, logtenLinks, logtenSkip } from '../logten.ts';
import { requireAdmin, type Ctx, type Env } from '../ctx.ts';
import type { AirfieldPositions, Flight } from '../calc.ts';
import { ValidationError } from '../validate.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Sending a pilot's own flights to their LogTen Pro X logbook. The app builds the links; the pilot's device opens them. */
export function logtenRoutes(app: Hono<Env>, ctx: Ctx) {
  const { store } = ctx;
  // Airfield positions, for the night time of each flight. Without the file, night time is simply not sent.
  let positions: AirfieldPositions | null = null;
  try { positions = JSON.parse(readFileSync(join(ctx.publicDir, 'airfield-pos.json'), 'utf8')); } catch { /* no positions */ }

  /** The administrator's field mapping, or the default one until they save it. */
  const mapping = (): Record<string, string> => {
    const raw = store.kv('logten_mapping');
    if (!raw) return DEFAULT_MAPPING;
    try { return cleanMapping(JSON.parse(raw)); } catch { return DEFAULT_MAPPING; }
  };

  /** Settings, LogTen field mappings. LogTen's API cannot report its fields, so these come from its published reference. */
  app.get('/api/admin/logten/fields', requireAdmin, (c) => c.json({ fields: LOGTEN_FIELDS, sources: SOURCES, mapping: mapping(), defaults: DEFAULT_MAPPING, custom: !!store.kv('logten_mapping') }));
  app.put('/api/admin/logten/mapping', requireAdmin, async (c) => {
    const body = await c.req.json();
    if (body?.reset) { store.delKv('logten_mapping'); return c.json({ mapping: DEFAULT_MAPPING, custom: false }); }
    let clean: Record<string, string>;
    try { clean = cleanMapping(body?.mapping); } catch (e: any) { throw new ValidationError(e.message); }
    if (!clean.flight_flightDate) throw new ValidationError('The flight date must be sent, or LogTen cannot place the flight.');
    store.setKv('logten_mapping', JSON.stringify(clean));
    return c.json({ mapping: clean, custom: true, fields: Object.values(clean).filter(Boolean).length });
  });

  const entityFor = (f: Flight) => {
    const p = f.planeId ? store.getPlane(f.planeId) : null;
    return logtenEntity(f, p ? { registration: p.registration, typeCode: p.details.typeCode } : null, (f.userId ? store.getUser(f.userId)?.name : '') ?? '', positions, mapping());
  };

  /** Flights the person asked for that they may send: their own (an administrator may send anyone's). */
  const pick = (c: any, ids: unknown) => {
    if (!Array.isArray(ids) || !ids.length || ids.length > 200 || ids.some((x) => typeof x !== 'string')) throw new ValidationError('Choose some flights.');
    const me = c.get('user');
    const flights: Flight[] = [], skipped: { id: string; reason: string }[] = [];
    for (const id of ids as string[]) {
      const f = store.getFlight(id);
      if (!f) { skipped.push({ id, reason: 'Flight not found.' }); continue; }
      if (f.userId !== me.id && me.role !== 'admin') { skipped.push({ id, reason: 'Not your flight.' }); continue; }
      const why = logtenSkip(f);
      if (why) { skipped.push({ id, reason: why }); continue; }
      flights.push(f);
    }
    return { flights, skipped };
  };

  /** For each of the signed-in person's flights that has been sent: 'sent', or 'changed' if it was edited since. */
  app.get('/api/logten/status', (c) => {
    const me = c.get('user');
    const sent = store.logtenSent();
    const status: Record<string, 'sent' | 'changed'> = {};
    for (const f of store.listFlights()) {
      if (f.userId !== me.id || !(f.id in sent)) continue;
      status[f.id] = sent[f.id] === logtenHash(entityFor(f)) ? 'sent' : 'changed';
    }
    return c.json({ status });
  });

  app.post('/api/logten/links', async (c) => {
    const { flights, skipped } = pick(c, (await c.req.json()).ids);
    const warnings: string[] = [];
    for (const regs of new Set(flights.map((f) => (f.planeId ? store.getPlane(f.planeId) : null)).filter((p) => p && !p.details.typeCode).map((p) => p!.registration))) {
      warnings.push(`${regs} has no ICAO type code, so LogTen will not know its type. An administrator can add one under Settings, Aircraft.`);
    }
    return c.json({ links: logtenLinks(flights.map(entityFor)), count: flights.length, skipped, warnings });
  });

  /** The chosen flights as a CSV in the UK / EASA logbook layout. Returned as JSON so the page can save it as a file. */
  app.post('/api/logbook/csv', async (c) => {
    const { flights, skipped } = pick(c, (await c.req.json()).ids);
    if (!flights.length) throw new ValidationError('There are no flights to export.');
    const planeOf = (id?: string) => { const p = id ? store.getPlane(id) : null; return p ? { registration: p.registration, description: p.description, typeCode: p.details.typeCode } : null; };
    const csv = logbookCsv(flights, planeOf, positions);
    return c.json({ csv, count: flights.length, skipped, filename: `logbook-${new Date().toISOString().slice(0, 10)}.csv` });
  });

  /** The pilot confirms LogTen took them (LogTen sends nothing back), so remember what each flight looked like. */
  app.post('/api/logten/sent', async (c) => {
    const { flights } = pick(c, (await c.req.json()).ids);
    for (const f of flights) store.setLogtenSent(f.id, logtenHash(entityFor(f)));
    return c.json({ ok: true, count: flights.length });
  });
}
