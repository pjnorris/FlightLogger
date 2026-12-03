import { createHash } from 'node:crypto';
import type { AirfieldPositions, Flight } from './calc.ts';
import { DEFAULT_MAPPING, LOGTEN_REMARKS, sourceValues } from './logtenFields.ts';

/**
 * Builds the links that add flights to a pilot's LogTen Pro X logbook (LogTen Pro API v2, the logten:// URL scheme).
 * LogTen asks the pilot to approve each link. A flight carries a key, so sending it again updates it instead of duplicating it.
 * The field names and behaviour were checked against the Mac app: Out is flight_actualDepartureTime, Off is flight_takeoffTime,
 * On is flight_landingTime and In is flight_actualArrivalTime.
 */
export { LOGTEN_REMARKS };
const META = { application: 'Flight Log', version: '1.0', dateFormat: 'yyyy-MM-dd', dateAndTimeFormat: 'yyyy-MM-dd HH:mm', timesAreZulu: true };
/** Flights per link. Each link is one approval in LogTen, and very long links are best avoided. */
export const FLIGHTS_PER_LINK = 5;

export interface LogtenPlane { registration: string; typeCode?: string; aircraftClass?: string; aircraftMake?: string; aircraftModel?: string; engineType?: string }

/**
 * One flight as a LogTen entity, built from the field mapping (which of our data goes in which LogTen field; the default is
 * what the app has always sent). Fields with no value are left out.
 */
export function logtenEntity(f: Flight, plane: LogtenPlane | null, pilot = '', pos: AirfieldPositions | null = null, mapping: Record<string, string> = DEFAULT_MAPPING): Record<string, unknown> {
  const values = sourceValues(f, plane, pilot, pos);
  const e: Record<string, unknown> = { entity_name: 'Flight', flight_key: 'flightlog:' + f.id };
  for (const [field, source] of Object.entries(mapping)) {
    const v = source ? values[source] : null;
    if (v != null && v !== '') e[field] = v;
  }
  return e;
}

/** A short fingerprint of what would be sent, so a flight edited after sending can be spotted. */
export const logtenHash = (e: Record<string, unknown>) => createHash('sha256').update(JSON.stringify(e)).digest('hex').slice(0, 16);

/** Why a flight is not sent, or '' when it can be. */
export function logtenSkip(f: Flight): string {
  if (f.kind === 'maintenance') return 'Maintenance flights are not pilot time.';
  return '';
}

/** Links of at most `per` flights each. */
export function logtenLinks(entities: Record<string, unknown>[], per = FLIGHTS_PER_LINK): { url: string; count: number }[] {
  const links: { url: string; count: number }[] = [];
  for (let i = 0; i < entities.length; i += per) {
    const chunk = entities.slice(i, i + per);
    links.push({ url: 'logten://v2/addEntities?package=' + encodeURIComponent(JSON.stringify({ metadata: META, entities: chunk })), count: chunk.length });
  }
  return links;
}
