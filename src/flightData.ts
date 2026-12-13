import type { Store } from './db.ts';

/**
 * Flight data sources: where Missing flights and the Settings test box get the flights an aircraft made.
 * The administrator chooses one under Settings, Flight data. There is no fallback: a run uses the chosen source only.
 */
export type SourceId = 'opensky' | 'fr24';
export const SOURCES: Record<SourceId, string> = { opensky: 'OpenSky Network', fr24: 'Flightradar24' };
const KEY = 'flightdata.source';

export function selectedSource(store: Store): SourceId {
  return store.kv(KEY) === 'fr24' ? 'fr24' : 'opensky';
}
export function setSelectedSource(store: Store, id: SourceId) { store.setKv(KEY, id); }
export const isSourceId = (v: unknown): v is SourceId => v === 'opensky' || v === 'fr24';

/**
 * An error from a flight data source or from hexdb.io, with the HTTP status to answer with.
 * Defaults to 424 (Failed Dependency) when the outside service failed. Not 502: reverse proxies such as Cloudflare
 * or Nginx Proxy Manager swap a 502 for their own error page, and the message saying what went wrong is lost.
 */
export class FlightDataError extends Error {
  status: number;
  constructor(message: string, status = 424) { super(message); this.status = status; }
}

/** A fetch with a 15 second limit that says why it failed (Node itself says only "fetch failed"). */
export async function fetchWithReason(fetchFn: typeof fetch, url: string, init: RequestInit, what: string): Promise<Response> {
  try {
    return await fetchFn(url, { ...init, signal: AbortSignal.timeout(15000) });
  } catch (e: any) {
    const cause = e?.cause ? [e.cause.code, e.cause.message].filter(Boolean).join(' ') : '';
    const why = e?.name === 'TimeoutError' ? 'no answer within 15 seconds' : [e?.message ?? 'network error', cause && `(${cause})`].filter(Boolean).join(' ');
    throw new FlightDataError(`Could not reach ${what}: ${why}.`);
  }
}
