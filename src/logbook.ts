import { derive, fmtDate, hhmm, nightMinutes, type AirfieldPositions, type Flight } from './calc.ts';
import { cell } from './csv.ts';

/**
 * A pilot's own flights as a CSV in the layout of the UK / EASA Part-FCL logbook (FCL.050 and its AMC sample format):
 * date, departure place and time, arrival place and time, aircraft type and registration, single-pilot time (single and
 * multi engine), multi-pilot time, total time, name of PIC, landings by day and night, operational condition time (night, IFR),
 * pilot function time (PIC, co-pilot, dual, instructor) and remarks. Times are UTC, as logged; durations are HH:MM.
 * The departure time is off blocks and the arrival time is on blocks, as the total time of flight is block time.
 */
export const LOGBOOK_COLUMNS = [
  'Date', 'Departure place', 'Departure time (UTC)', 'Arrival place', 'Arrival time (UTC)',
  'Aircraft type', 'Aircraft registration',
  'Single-pilot time SE', 'Single-pilot time ME', 'Multi-pilot time', 'Total time of flight',
  'Name of PIC', 'Landings day', 'Landings night',
  'Night time', 'IFR time', 'PIC time', 'Co-pilot time', 'Dual time', 'Instructor time', 'Remarks and endorsements',
];

export interface LogbookPlane { registration: string; description: string; typeCode?: string }

export function logbookCsv(flights: Flight[], planeOf: (id?: string) => LogbookPlane | null, pos: AirfieldPositions | null): string {
  const rows = [...flights].sort((a, b) => a.date.localeCompare(b.date) || a.off.localeCompare(b.off)).map((f) => {
    const p = planeOf(f.planeId);
    const block = derive(f, { ratePence: 0, landingPence: 0, home: '' }).block;
    const night = nightMinutes(f, pos);
    const total = block == null ? '' : hhmm(block);
    return [
      fmtDate(f.date), f.from, f.off, f.to, f.on,
      p?.description || p?.typeCode || '', p?.registration ?? '',
      total, '', '', total, // a single-pilot, single-engine light aircraft; the pilot is in command for the whole flight
      f.crew?.[3] || 'SELF', f.dayLandings ?? 1, f.nightLandings ?? 0,
      night == null ? '' : hhmm(night), '', total, '', '', '', f.notes ?? '',
    ];
  });
  return [LOGBOOK_COLUMNS, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
