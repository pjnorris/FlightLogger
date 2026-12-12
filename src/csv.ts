import type { Booking, Plane, Service } from './db.ts';
import { CAPACITIES, buildLedger, derive, fmtTenths, fmtDate, hhmm, isMaintenance, type Flight, type LedgerRow, type Settings } from './calc.ts';

export const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const pounds = (p: number) => (p / 100).toFixed(2);

export interface Names { plane: (id?: string) => string; user: (id?: string) => string }

/** Same columns as the sheet, plus aircraft, pilot and the rates each flight was charged at. */
export function exportCsv(flights: Flight[], fallback: Settings, names: Names): string {
  const head = ['Date', 'From', 'To', 'Off Blocks', 'On Blocks', 'LogBook', 'Take Off', 'Landing', 'Airborne', 'Start', 'End', 'Tacho', 'Cost', 'Landings', 'Total', 'Paid', 'Transferred', 'Difference', 'Aircraft', 'Pilot', 'Hourly rate', 'Landing fee rate', 'Type', 'Notes', 'On board', 'Passengers', 'Day take-offs', 'Day landings', 'Night take-offs', 'Night landings', 'Times', 'Flight type'];
  const lines = [head.join(',')];
  // Each pilot has their own running balance.
  const byPilot = new Map<string, Flight[]>();
  for (const f of flights) byPilot.set(f.userId ?? '', [...(byPilot.get(f.userId ?? '') ?? []), f]);
  const free = (f: Flight): LedgerRow => ({ f, d: derive(f, fallback), bfPence: 0, paidPence: 0, totalPence: 0, balPence: 0, carried: false, status: 'settled' });
  const rows = [...byPilot.values()].flatMap((list) => [...buildLedger(list, fallback).rows, ...list.filter(isMaintenance).map(free)])
    .sort((a, b) => a.f.date.localeCompare(b.f.date) || a.f.off.localeCompare(b.f.off));
  for (const r of rows) {
    const f = r.f;
    lines.push([
      fmtDate(f.date), f.from, f.to, f.off, f.on, r.d.block == null ? '' : hhmm(r.d.block), f.takeoff, f.land,
      r.d.air == null ? '' : hhmm(r.d.air), fmtTenths(f.tachoStart), fmtTenths(f.tachoEnd), fmtTenths(r.d.t10),
      pounds(r.d.costPence), f.landings, pounds(r.totalPence), f.paidOn ? fmtDate(f.paidOn) : '',
      f.paidPence == null ? '' : pounds(f.paidPence), pounds(r.balPence),
      names.plane(f.planeId), names.user(f.userId), pounds(f.ratePence ?? fallback.ratePence), pounds(f.landingPence ?? fallback.landingPence),
      isMaintenance(f) ? 'Maintenance' : 'Flight', f.notes ?? '', 1 + (f.passengers ?? 0), f.passengers ?? 0,
      f.dayTakeoffs ?? 1, f.dayLandings ?? 1, f.nightTakeoffs ?? 0, f.nightLandings ?? 0, 'UTC', CAPACITIES[f.capacity ?? 'pic'] ?? 'PIC', // flight times are UTC
    ].map(cell).join(','));
  }
  return lines.join('\n') + '\n';
}

/** Every calendar booking and maintenance slot, past and future. Dates are dd/mm/yyyy and times are 24-hour. */
export function exportBookingsCsv(bookings: Booking[], names: Names): string {
  const head = ['Start date', 'Start time', 'End date', 'End time', 'Aircraft', 'Pilot', 'Type', 'Instructor', 'Notes'];
  const lines = [head.join(',')];
  for (const b of bookings) {
    lines.push([
      fmtDate(b.start.slice(0, 10)), b.start.slice(11, 16), fmtDate(b.end.slice(0, 10)), b.end.slice(11, 16),
      names.plane(b.planeId), names.user(b.userId), b.kind === 'maintenance' ? 'Maintenance' : 'Booking', b.instructorId ? names.user(b.instructorId) : '', b.notes ?? '',
    ].map(cell).join(','));
  }
  return lines.join('\n') + '\n';
}

export const DETAIL_COLUMNS: [string, string][] = [
  ['manufacturer', 'Manufacturer / model'], ['typeCode', 'ICAO type code'], ['aircraftClass', 'Aircraft class'], ['aircraftMake', 'Aircraft make'], ['aircraftModel', 'Aircraft model'], ['engineType', 'Engine type'], ['serial', 'Serial number'], ['year', 'Year built'], ['seats', 'Seats'],
  ['engine', 'Engine'], ['propeller', 'Propeller'], ['fuel', 'Fuel grade'], ['fuelLitres', 'Usable fuel (litres)'],
  ['cruiseKt', 'Cruise (knots)'], ['emptyKg', 'Empty weight (kg)'], ['mtowKg', 'Max take-off weight (kg)'],
  ['insuranceExpiry', 'Insurance expires'], ['arcExpiry', 'ARC expires'], ['notes', 'Notes'],
];

/** The app's settings as Setting,Value rows. Passwords are never included. */
export function exportSettingsCsv(rows: { setting: string; value: string }[]): string {
  return ['Setting,Value', ...rows.map((r) => [r.setting, r.value].map(cell).join(','))].join('\n') + '\n';
}

/** One row per aircraft: its settings, the recorded details and the latest service. */
export function exportPlanesCsv(planes: Plane[], services: Service[]): string {
  const head = ['Registration', 'Description', 'Home airfield', 'Active', 'Default', 'Hourly rate', 'Landing fee', 'Service interval (h)', 'Bookable',
    ...DETAIL_COLUMNS.map(([, l]) => l), 'Last service date', 'Last service tacho', 'Next service due at', 'Services recorded'];
  const lines = [head.join(',')];
  for (const p of planes) {
    const mine = services.filter((s) => s.planeId === p.id);
    const last = mine.reduce<Service | null>((a, s) => (!a || s.tachoT10 > a.tachoT10 ? s : a), null);
    lines.push([
      p.registration, p.description, p.home, p.active ? 'Yes' : 'No', p.isDefault ? 'Yes' : 'No', pounds(p.ratePence), pounds(p.landingPence), fmtTenths(p.serviceIntervalT10), p.bookable ? 'Yes' : 'No',
      ...DETAIL_COLUMNS.map(([k]) => (/Expiry$/.test(k) && p.details[k] ? fmtDate(p.details[k]!) : p.details[k] ?? '')),
      last ? fmtDate(last.doneOn) : '', last ? fmtTenths(last.tachoT10) : '', last ? fmtTenths(last.tachoT10 + p.serviceIntervalT10) : '', mine.length,
    ].map(cell).join(','));
  }
  return lines.join('\n') + '\n';
}
