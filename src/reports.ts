import type { Booking, Feedback, UserRec } from './db.ts';
import { derive, isMaintenance, type Flight, type Settings } from './calc.ts';

/** Periods an administrator can report on. `days` counts back from today; null means all time. */
export const PERIODS: Record<string, { label: string; days: number | null }> = {
  '30': { label: 'Last 30 days', days: 30 },
  '90': { label: 'Last 90 days', days: 90 },
  '365': { label: 'Last 12 months', days: 365 },
  all: { label: 'All time', days: null },
};

export interface UserReportRow {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  instructor: boolean;
  createdAt: string;
  lastLogin: string | null;
  flights: number;
  t10: number;
  block: number;
  air: number;
  landings: number;
  passengers: number;
  chargePence: number;
  paidPence: number;
  outstandingPence: number;
  firstFlight: string;
  lastFlight: string;
  bookings: number;
  upcomingBookings: number;
  instructed: number;
  feedback: number;
}

export interface MonthRow { month: string; flights: number; t10: number; pilots: number }

export interface Report {
  period: string;
  periodLabel: string;
  from: string;
  to: string;
  people: { total: number; active: number; invited: number; disabled: number; admins: number; instructors: number; neverSignedIn: number; signedInRecently: number };
  activity: { flights: number; t10: number; block: number; air: number; landings: number; passengers: number; flyingPilots: number; avgT10PerPilot: number; chargePence: number; paidPence: number; outstandingPence: number; bookings: number; upcomingBookings: number };
  users: UserReportRow[];
  months: MonthRow[];
  /** Active people with no flight in the last 90 days (all time, not tied to the chosen period). */
  dormant: { id: string; name: string; lastFlight: string }[];
  /** People owing money, largest first. */
  owing: { id: string; name: string; pence: number }[];
}

export interface ReportInput {
  users: UserRec[];
  flights: Flight[];
  bookings: Booking[];
  feedback: Pick<Feedback, 'userId'>[];
  rates: (planeId?: string) => Settings;
  today: string; // YYYY-MM-DD
  period: string;
}

const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Pure: everything the Reports page shows, from plain data. Money is pence, tacho tenths, times minutes. */
export function buildReport(inp: ReportInput): Report {
  const key = inp.period in PERIODS ? inp.period : '365';
  const { label, days } = PERIODS[key]!;
  const from = days == null ? '0000-01-01' : addDays(inp.today, -days);
  const to = inp.today;

  const real = inp.flights.filter((f) => !isMaintenance(f));
  const inPeriod = real.filter((f) => f.date >= from && f.date <= to);
  const bookingsAll = inp.bookings.filter((b) => b.kind === 'booking');
  const bookingsIn = bookingsAll.filter((b) => b.start.slice(0, 10) >= from && b.start.slice(0, 10) <= to);
  const nowIso = inp.today + 'T00:00';

  const rows = new Map<string, UserReportRow>();
  for (const u of inp.users) {
    rows.set(u.id, {
      id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, instructor: u.instructor,
      createdAt: u.createdAt, lastLogin: u.lastLogin ?? null,
      flights: 0, t10: 0, block: 0, air: 0, landings: 0, passengers: 0, chargePence: 0, paidPence: 0, outstandingPence: 0,
      firstFlight: '', lastFlight: '', bookings: 0, upcomingBookings: 0, instructed: 0, feedback: 0,
    });
  }

  // Who flew when, over all time, for first/last flight and the dormant list.
  const lastEver = new Map<string, string>();
  for (const f of real) if (f.userId && f.date > (lastEver.get(f.userId) ?? '')) lastEver.set(f.userId, f.date);

  for (const f of inPeriod) {
    const r = f.userId ? rows.get(f.userId) : undefined;
    if (!r) continue;
    const d = derive(f, inp.rates(f.planeId));
    r.flights++;
    r.t10 += d.t10;
    r.block += d.block ?? 0;
    r.air += d.air ?? 0;
    r.landings += f.landings;
    r.passengers += f.passengers ?? 0;
    r.chargePence += d.chargePence;
    r.paidPence += f.paidPence ?? 0;
    if (!r.firstFlight || f.date < r.firstFlight) r.firstFlight = f.date;
    if (f.date > r.lastFlight) r.lastFlight = f.date;
  }
  for (const r of rows.values()) r.outstandingPence = r.chargePence - r.paidPence;
  // Money owed is a running balance, so it covers everything the person has flown, whatever the period.
  const owedAll = new Map<string, number>();
  for (const f of real) {
    if (!f.userId) continue;
    const d = derive(f, inp.rates(f.planeId));
    owedAll.set(f.userId, (owedAll.get(f.userId) ?? 0) + d.chargePence - (f.paidPence ?? 0));
  }

  for (const b of bookingsIn) {
    const r = rows.get(b.userId);
    if (r) r.bookings++;
    const i = b.instructorId ? rows.get(b.instructorId) : undefined;
    if (i) i.instructed++;
  }
  for (const b of bookingsAll) {
    if (b.end >= nowIso) { const r = rows.get(b.userId); if (r) r.upcomingBookings++; }
  }
  for (const fb of inp.feedback) { const r = fb.userId ? rows.get(fb.userId) : undefined; if (r) r.feedback++; }

  const users = [...rows.values()].sort((a, b) => b.t10 - a.t10 || b.flights - a.flights || a.name.localeCompare(b.name));
  const sum = (pick: (r: UserReportRow) => number) => users.reduce((n, r) => n + pick(r), 0);
  const flyingPilots = users.filter((r) => r.flights > 0).length;

  const monthMap = new Map<string, { flights: number; t10: number; pilots: Set<string> }>();
  for (const f of inPeriod) {
    const m = f.date.slice(0, 7);
    const e = monthMap.get(m) ?? { flights: 0, t10: 0, pilots: new Set<string>() };
    e.flights++;
    e.t10 += derive(f, inp.rates(f.planeId)).t10;
    if (f.userId) e.pilots.add(f.userId);
    monthMap.set(m, e);
  }
  const months = [...monthMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, e]) => ({ month, flights: e.flights, t10: e.t10, pilots: e.pilots.size }));

  const cutoff = addDays(inp.today, -90);
  const recentLogin = addDays(inp.today, -30);
  const active = inp.users.filter((u) => u.status === 'active');
  const dormant = active
    .filter((u) => (lastEver.get(u.id) ?? '') < cutoff)
    .map((u) => ({ id: u.id, name: u.name, lastFlight: lastEver.get(u.id) ?? '' }))
    .sort((a, b) => a.lastFlight.localeCompare(b.lastFlight) || a.name.localeCompare(b.name));
  const owing = [...owedAll.entries()]
    .filter(([id, p]) => p > 0 && rows.has(id))
    .map(([id, pence]) => ({ id, name: rows.get(id)!.name, pence }))
    .sort((a, b) => b.pence - a.pence);

  return {
    period: key, periodLabel: label, from: days == null ? '' : from, to,
    people: {
      total: inp.users.length, active: active.length,
      invited: inp.users.filter((u) => u.status === 'invited').length,
      disabled: inp.users.filter((u) => u.status === 'disabled').length,
      admins: inp.users.filter((u) => u.role === 'admin' && u.status !== 'disabled').length,
      instructors: inp.users.filter((u) => u.instructor && u.status !== 'disabled').length,
      neverSignedIn: inp.users.filter((u) => u.status === 'active' && !u.lastLogin).length,
      signedInRecently: inp.users.filter((u) => u.lastLogin && u.lastLogin.slice(0, 10) >= recentLogin).length,
    },
    activity: {
      flights: sum((r) => r.flights), t10: sum((r) => r.t10), block: sum((r) => r.block), air: sum((r) => r.air),
      landings: sum((r) => r.landings), passengers: sum((r) => r.passengers), flyingPilots,
      avgT10PerPilot: flyingPilots ? Math.round(sum((r) => r.t10) / flyingPilots) : 0,
      chargePence: sum((r) => r.chargePence), paidPence: sum((r) => r.paidPence), outstandingPence: sum((r) => r.outstandingPence),
      bookings: bookingsIn.length, upcomingBookings: bookingsAll.filter((b) => b.end >= nowIso).length,
    },
    users, months, dormant, owing,
  };
}

const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

/** One line per person, for a spreadsheet. */
export function reportCsv(r: Report): string {
  const p = (n: number) => (n / 100).toFixed(2);
  const t = (n: number) => (n / 10).toFixed(1);
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const head = ['Name', 'Email', 'Role', 'Status', 'Instructor', 'Registered', 'Last sign in', 'Flights', 'Tacho hours', 'Block time', 'Airborne', 'Landings', 'Passengers', 'Charges', 'Paid', 'Outstanding (period)', 'First flight', 'Last flight', 'Bookings', 'Upcoming bookings', 'Sessions instructed', 'Feedback sent'];
  const lines = [head.join(',')];
  for (const u of r.users) {
    lines.push([u.name, u.email, u.role, u.status, u.instructor ? 'Yes' : '', u.createdAt.slice(0, 10), u.lastLogin?.slice(0, 16).replace('T', ' ') ?? '', u.flights, t(u.t10), hm(u.block), hm(u.air), u.landings, u.passengers,
      p(u.chargePence), p(u.paidPence), p(u.outstandingPence), u.firstFlight, u.lastFlight, u.bookings, u.upcomingBookings, u.instructed, u.feedback].map(cell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
