import { DatabaseSync } from 'node:sqlite';
import { accessSync, constants, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { localTimesToUtc, type Flight, type Settings } from './calc.ts';
import { randomUUID } from 'node:crypto';

/** Flight times used to be kept as UK local time. They are now UTC, and the date is the UTC date. Used by the migration and when restoring an older backup. */
export function convertFlightTimesToUtc(db: DatabaseSync) {
  const rows = db.prepare("SELECT id, date, off_blocks, on_blocks, take_off, landing FROM flights WHERE off_blocks <> '' OR on_blocks <> '' OR take_off <> '' OR landing <> ''").all() as any[];
  const update = db.prepare('UPDATE flights SET date = ?, off_blocks = ?, on_blocks = ?, take_off = ?, landing = ? WHERE id = ?');
  for (const r of rows) {
    const u = localTimesToUtc({ date: r.date, off: r.off_blocks, on: r.on_blocks, takeoff: r.take_off, land: r.landing });
    update.run(u.date, u.off, u.on, u.takeoff, u.land, r.id);
  }
}

export const MIGRATIONS: (string | ((db: DatabaseSync) => void))[] = [
  `CREATE TABLE settings (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     rate_pence INTEGER NOT NULL,
     landing_pence INTEGER NOT NULL,
     home_icao TEXT NOT NULL
   );
   INSERT INTO settings (id, rate_pence, landing_pence, home_icao) VALUES (1, 18000, 2400, 'EGLK');
   CREATE TABLE flights (
     id TEXT PRIMARY KEY,
     date TEXT NOT NULL,
     from_icao TEXT NOT NULL,
     to_icao TEXT NOT NULL,
     off_blocks TEXT NOT NULL DEFAULT '',
     on_blocks TEXT NOT NULL DEFAULT '',
     take_off TEXT NOT NULL DEFAULT '',
     landing TEXT NOT NULL DEFAULT '',
     tacho_start_t10 INTEGER,
     tacho_end_t10 INTEGER,
     landing_fee_applies INTEGER NOT NULL DEFAULT 0,
     paid_on TEXT NOT NULL DEFAULT '',
     paid_pence INTEGER,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     deleted_at TEXT,
     synced_key TEXT
   );
   CREATE INDEX flights_date ON flights (date, off_blocks);`,
  // Each flight keeps the rates in force when it was logged; existing flights take the current rates.
  `ALTER TABLE flights ADD COLUMN rate_pence INTEGER;
   ALTER TABLE flights ADD COLUMN landing_pence INTEGER;
   UPDATE flights SET rate_pence = (SELECT rate_pence FROM settings WHERE id = 1),
                      landing_pence = (SELECT landing_pence FROM settings WHERE id = 1);`,
  // Multi-user: accounts, aircraft, bookings, maintenance, blocked periods, key/value app settings.
  `CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE planes (
     id TEXT PRIMARY KEY,
     registration TEXT NOT NULL UNIQUE COLLATE NOCASE,
     description TEXT NOT NULL DEFAULT '',
     rate_pence INTEGER NOT NULL,
     landing_pence INTEGER NOT NULL,
     home_icao TEXT NOT NULL,
     active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL
   );
   INSERT INTO planes (id, registration, description, rate_pence, landing_pence, home_icao, active, created_at)
     SELECT 'p' || lower(hex(randomblob(8))), 'G-AAAA', '', rate_pence, landing_pence, home_icao, 1, datetime('now') FROM settings WHERE id = 1;
   CREATE TABLE users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     password_hash TEXT NOT NULL,
     role TEXT NOT NULL CHECK (role IN ('admin','user')),
     status TEXT NOT NULL CHECK (status IN ('pending_email','pending_approval','active','disabled')),
     session_version INTEGER NOT NULL DEFAULT 1,
     email_token_hash TEXT, email_token_expires TEXT,
     reset_token_hash TEXT, reset_token_expires TEXT,
     created_at TEXT NOT NULL,
     last_login TEXT
   );
   ALTER TABLE flights ADD COLUMN plane_id TEXT REFERENCES planes(id);
   ALTER TABLE flights ADD COLUMN user_id TEXT REFERENCES users(id);
   UPDATE flights SET plane_id = (SELECT id FROM planes LIMIT 1);
   CREATE TABLE maintenance (
     id TEXT PRIMARY KEY,
     plane_id TEXT NOT NULL REFERENCES planes(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     due_date TEXT NOT NULL DEFAULT '',
     due_tacho_t10 INTEGER,
     notes TEXT NOT NULL DEFAULT '',
     done_at TEXT
   );
   CREATE TABLE plane_blocks (
     id TEXT PRIMARY KEY,
     plane_id TEXT NOT NULL REFERENCES planes(id) ON DELETE CASCADE,
     start_at TEXT NOT NULL,
     end_at TEXT NOT NULL,
     reason TEXT NOT NULL DEFAULT ''
   );
   CREATE TABLE bookings (
     id TEXT PRIMARY KEY,
     plane_id TEXT NOT NULL REFERENCES planes(id),
     user_id TEXT NOT NULL REFERENCES users(id),
     start_at TEXT NOT NULL,
     end_at TEXT NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   CREATE INDEX bookings_plane_time ON bookings (plane_id, start_at, end_at);
   CREATE INDEX blocks_plane_time ON plane_blocks (plane_id, start_at, end_at);
   CREATE INDEX flights_user ON flights (user_id);`,
  // Maintenance flights (never charged) and a free-text note on any flight.
  `ALTER TABLE flights ADD COLUMN kind TEXT NOT NULL DEFAULT 'flight';
   ALTER TABLE flights ADD COLUMN notes TEXT NOT NULL DEFAULT '';`,
  // A booking can be a maintenance slot, shown in red on the calendar.
  `ALTER TABLE bookings ADD COLUMN kind TEXT NOT NULL DEFAULT 'booking';`,
  // Instructors are users with a flag; a booking can name one.
  `ALTER TABLE users ADD COLUMN instructor INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE bookings ADD COLUMN instructor_id TEXT REFERENCES users(id) ON DELETE SET NULL;`,
  // Names of everyone on board besides the pilot, as a JSON array.
  `ALTER TABLE flights ADD COLUMN crew TEXT NOT NULL DEFAULT '[]';`,
  `ALTER TABLE flights ADD COLUMN passengers INTEGER NOT NULL DEFAULT 0;`,
  // What the pilot flew as: pic, dualReceived, dualGiven, sic or p1us.
  `ALTER TABLE flights ADD COLUMN capacity TEXT NOT NULL DEFAULT 'pic';`,
  // Aircraft details (a JSON object of named fields), the service interval, and a history of services.
  `ALTER TABLE planes ADD COLUMN details TEXT NOT NULL DEFAULT '{}';
   ALTER TABLE planes ADD COLUMN service_interval_t10 INTEGER NOT NULL DEFAULT 500;
   CREATE TABLE plane_services (
     id TEXT PRIMARY KEY,
     plane_id TEXT NOT NULL REFERENCES planes(id) ON DELETE CASCADE,
     tacho_t10 INTEGER NOT NULL,
     done_on TEXT NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL
   );`,
  // One aircraft can be the default shown to everybody.
  `ALTER TABLE planes ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0;`,
  // Invite-only accounts: an admin adds a person (invited), they finish registering from an emailed link (active),
  // and an admin can revoke them (disabled). The old self-registration states become invited. Rebuilt because the
  // status CHECK cannot be altered; foreign keys are switched off around migrations for this.
  `CREATE TABLE users_new (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     password_hash TEXT NOT NULL,
     role TEXT NOT NULL CHECK (role IN ('admin','user')),
     status TEXT NOT NULL CHECK (status IN ('invited','active','disabled')),
     session_version INTEGER NOT NULL DEFAULT 1,
     invite_token_hash TEXT, invite_token_expires TEXT,
     reset_token_hash TEXT, reset_token_expires TEXT,
     created_at TEXT NOT NULL,
     last_login TEXT,
     instructor INTEGER NOT NULL DEFAULT 0,
     phone TEXT NOT NULL DEFAULT '',
     licence_number TEXT NOT NULL DEFAULT '',
     invited_at TEXT,
     registered_at TEXT
   );
   INSERT INTO users_new (id, email, name, password_hash, role, status, session_version, reset_token_hash, reset_token_expires, created_at, last_login, instructor, registered_at)
     SELECT id, email, name, password_hash, role,
            CASE WHEN status IN ('pending_email','pending_approval') THEN 'invited' ELSE status END,
            session_version, reset_token_hash, reset_token_expires, created_at, last_login, instructor,
            CASE WHEN status IN ('active','disabled') THEN created_at END
     FROM users;
   DROP TABLE users;
   ALTER TABLE users_new RENAME TO users;`,
  // Feedback from users. The name is kept as written so the entry still reads right if the person is deleted.
  `CREATE TABLE feedback (
     id TEXT PRIMARY KEY,
     user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
     user_name TEXT NOT NULL,
     category TEXT NOT NULL,
     message TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE INDEX feedback_created ON feedback (created_at);`,
  // Feedback can be acknowledged and edited by an administrator, and can carry screenshots (kept in the database so a backup holds them).
  `ALTER TABLE feedback ADD COLUMN acknowledged_at TEXT;
   ALTER TABLE feedback ADD COLUMN acknowledged_by TEXT;
   ALTER TABLE feedback ADD COLUMN edited_at TEXT;
   CREATE TABLE feedback_images (
     id TEXT PRIMARY KEY,
     feedback_id TEXT NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     mime TEXT NOT NULL,
     size INTEGER NOT NULL,
     data BLOB NOT NULL
   );
   CREATE INDEX feedback_images_fb ON feedback_images (feedback_id);`,
  // Audit log for administrators. Names and targets are kept as written, with no foreign keys, so entries survive deleting the person or record.
  `CREATE TABLE audit_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     at TEXT NOT NULL,
     user_id TEXT,
     user_name TEXT NOT NULL,
     action TEXT NOT NULL,
     target TEXT NOT NULL DEFAULT '',
     detail TEXT NOT NULL DEFAULT '',
     ip TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX audit_at ON audit_log (at);
   CREATE INDEX audit_action ON audit_log (action);
   CREATE INDEX audit_user ON audit_log (user_id);`,
  // Notes an administrator keeps about a tacho gap on the Missing tacho page. A gap is worked out from the flights, so the note is
  // attached to the flight that comes after the gap (flights are only ever soft-deleted, so the id stays valid).
  `CREATE TABLE gap_notes (
     flight_id TEXT PRIMARY KEY,
     note TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );`,
  // Take-offs and landings by day and night, for each pilot's own logbook. Existing flights are taken to be one day take-off and one day landing.
  // logten_sent records which flights were sent to LogTen and what they looked like then, so a later edit can be flagged.
  `ALTER TABLE flights ADD COLUMN day_takeoffs INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE flights ADD COLUMN day_landings INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE flights ADD COLUMN night_takeoffs INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE flights ADD COLUMN night_landings INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE logten_sent (
     flight_id TEXT PRIMARY KEY,
     hash TEXT NOT NULL,
     sent_at TEXT NOT NULL
   );`,
  // Flight times are recorded in UTC from now on; convert the ones already saved (they were UK local time).
  convertFlightTimesToUtc,
  // OpenSky history (Missing flights): what OpenSky saw each aircraft do, kept so it is fetched only once.
  `CREATE TABLE opensky_flights (
     id TEXT PRIMARY KEY,
     plane_id TEXT NOT NULL REFERENCES planes(id) ON DELETE CASCADE,
     icao24 TEXT NOT NULL,
     callsign TEXT NOT NULL DEFAULT '',
     first_seen INTEGER NOT NULL,
     last_seen INTEGER NOT NULL,
     from_icao TEXT NOT NULL DEFAULT '',
     to_icao TEXT NOT NULL DEFAULT '',
     day TEXT NOT NULL,
     raw TEXT NOT NULL DEFAULT '{}',
     track TEXT,
     track_status TEXT NOT NULL DEFAULT 'pending',
     fetched_at TEXT NOT NULL,
     UNIQUE (icao24, first_seen)
   );
   CREATE INDEX opensky_flights_day ON opensky_flights (day);
   CREATE TABLE opensky_days (
     plane_id TEXT NOT NULL REFERENCES planes(id) ON DELETE CASCADE,
     day TEXT NOT NULL,
     icao24 TEXT NOT NULL,
     synced_at TEXT NOT NULL,
     flights INTEGER NOT NULL,
     settled INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (plane_id, day)
   );
   CREATE TABLE opensky_runs (
     id TEXT PRIMARY KEY,
     trigger TEXT NOT NULL,
     started_at TEXT NOT NULL,
     finished_at TEXT,
     days INTEGER NOT NULL DEFAULT 0,
     requests INTEGER NOT NULL DEFAULT 0,
     new_flights INTEGER NOT NULL DEFAULT 0,
     tracks INTEGER NOT NULL DEFAULT 0,
     error TEXT NOT NULL DEFAULT ''
   );`,
  // Bookable: pilots can see, book and log flights on it. Existing aircraft stay bookable.
  `ALTER TABLE planes ADD COLUMN bookable INTEGER NOT NULL DEFAULT 1;`,
  // The one-off "fetch from" date a run used, and whether an admin cancelled it.
  `ALTER TABLE opensky_runs ADD COLUMN from_day TEXT NOT NULL DEFAULT '';
   ALTER TABLE opensky_runs ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;`,
  // Notice board and aircraft defects. Names are stored next to ids so they survive the person being removed.
  `CREATE TABLE notices (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL,
     body TEXT NOT NULL DEFAULT '',
     active_from TEXT NOT NULL,
     active_to TEXT NOT NULL DEFAULT '',
     pinned INTEGER NOT NULL DEFAULT 0,
     created_by TEXT,
     created_by_name TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     updated_by_name TEXT NOT NULL DEFAULT '',
     updated_at TEXT NOT NULL
   );
   CREATE TABLE defects (
     id TEXT PRIMARY KEY,
     plane_id TEXT NOT NULL REFERENCES planes(id),
     reported_by TEXT,
     reporter_name TEXT NOT NULL DEFAULT '',
     reported_at TEXT NOT NULL,
     title TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     category TEXT NOT NULL DEFAULT 'other',
     severity TEXT NOT NULL DEFAULT 'minor',
     phase TEXT NOT NULL DEFAULT '',
     tacho_t10 INTEGER,
     location TEXT NOT NULL DEFAULT '',
     techlog_ref TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'reported',
     scheduled_for TEXT NOT NULL DEFAULT '',
     deferred_until TEXT NOT NULL DEFAULT '',
     rectified_at TEXT NOT NULL DEFAULT '',
     rectified_by TEXT NOT NULL DEFAULT '',
     rectification TEXT NOT NULL DEFAULT '',
     crs_ref TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     updated_by_name TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX defects_plane ON defects (plane_id, status);
   CREATE TABLE defect_comments (
     id TEXT PRIMARY KEY,
     defect_id TEXT NOT NULL REFERENCES defects(id) ON DELETE CASCADE,
     user_id TEXT,
     user_name TEXT NOT NULL DEFAULT '',
     kind TEXT NOT NULL DEFAULT 'comment',
     body TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE INDEX defect_comments_defect ON defect_comments (defect_id);
   CREATE TABLE defect_images (
     id TEXT PRIMARY KEY,
     defect_id TEXT NOT NULL REFERENCES defects(id) ON DELETE CASCADE,
     user_id TEXT,
     name TEXT NOT NULL,
     mime TEXT NOT NULL,
     size INTEGER NOT NULL,
     data BLOB NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE INDEX defect_images_defect ON defect_images (defect_id);`,
  // Photos and videos in notices. notice_id is empty between the upload and the notice being saved.
  `CREATE TABLE notice_media (
     id TEXT PRIMARY KEY,
     notice_id TEXT REFERENCES notices(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     mime TEXT NOT NULL,
     size INTEGER NOT NULL,
     data BLOB NOT NULL,
     created_by TEXT,
     created_at TEXT NOT NULL
   );
   CREATE INDEX notice_media_notice ON notice_media (notice_id);`,
  // Missing flights from more than one source (OpenSky or Flightradar24): each stored flight, day and run says which.
  // The flight and day tables are rebuilt so the same flight or day can be stored once per source.
  `CREATE TABLE opensky_flights_new (
     id TEXT PRIMARY KEY,
     plane_id TEXT NOT NULL REFERENCES planes(id) ON DELETE CASCADE,
     source TEXT NOT NULL DEFAULT 'opensky',
     ext_id TEXT NOT NULL DEFAULT '',
     icao24 TEXT NOT NULL,
     callsign TEXT NOT NULL DEFAULT '',
     first_seen INTEGER NOT NULL,
     last_seen INTEGER NOT NULL,
     from_icao TEXT NOT NULL DEFAULT '',
     to_icao TEXT NOT NULL DEFAULT '',
     day TEXT NOT NULL,
     raw TEXT NOT NULL DEFAULT '{}',
     track TEXT,
     track_status TEXT NOT NULL DEFAULT 'pending',
     fetched_at TEXT NOT NULL,
     UNIQUE (source, icao24, first_seen)
   );
   INSERT INTO opensky_flights_new (id, plane_id, icao24, callsign, first_seen, last_seen, from_icao, to_icao, day, raw, track, track_status, fetched_at)
     SELECT id, plane_id, icao24, callsign, first_seen, last_seen, from_icao, to_icao, day, raw, track, track_status, fetched_at FROM opensky_flights;
   DROP TABLE opensky_flights;
   ALTER TABLE opensky_flights_new RENAME TO opensky_flights;
   CREATE INDEX opensky_flights_day ON opensky_flights (source, day);
   CREATE TABLE opensky_days_new (
     plane_id TEXT NOT NULL REFERENCES planes(id) ON DELETE CASCADE,
     day TEXT NOT NULL,
     source TEXT NOT NULL DEFAULT 'opensky',
     icao24 TEXT NOT NULL,
     synced_at TEXT NOT NULL,
     flights INTEGER NOT NULL,
     settled INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (plane_id, day, source)
   );
   INSERT INTO opensky_days_new (plane_id, day, icao24, synced_at, flights, settled) SELECT plane_id, day, icao24, synced_at, flights, settled FROM opensky_days;
   DROP TABLE opensky_days;
   ALTER TABLE opensky_days_new RENAME TO opensky_days;
   ALTER TABLE opensky_runs ADD COLUMN source TEXT NOT NULL DEFAULT 'opensky';`,
  // Missing flights: an administrator can dismiss a tracked flight that is not the club's to log (it stays stored, so a
  // sync does not bring it back, and can be restored).
  `ALTER TABLE opensky_flights ADD COLUMN dismissed_at TEXT;
   ALTER TABLE opensky_flights ADD COLUMN dismissed_by TEXT NOT NULL DEFAULT '';
   ALTER TABLE opensky_flights ADD COLUMN dismiss_note TEXT NOT NULL DEFAULT '';`,
];
/** The schema version at which flight times became UTC. A backup older than this holds local times. */
export const UTC_TIMES_VERSION = MIGRATIONS.indexOf(convertFlightTimesToUtc) + 1;


function parseCrew(v: unknown): string[] {
  try { const a = JSON.parse(String(v ?? '[]')); return Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 3) : []; } catch { return []; }
}

function parseDetails(v: unknown): Record<string, string> {
  try { const o = JSON.parse(String(v ?? '{}')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
}

export type Role = 'admin' | 'user';
/** invited: added by an admin, not registered yet. active: registered. disabled: access revoked by an admin. */
export type UserStatus = 'invited' | 'active' | 'disabled';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: UserStatus;
  instructor: boolean;
  phone: string;
  licenceNumber: string;
  sessionVersion: number;
  createdAt: string;
  lastLogin: string | null;
  /** When the invitation email was last sent, and when they completed registration. */
  invitedAt: string | null;
  registeredAt: string | null;
}
export interface UserRec extends User {
  passwordHash: string;
  inviteTokenHash: string | null;
  inviteTokenExpires: string | null;
  resetTokenHash: string | null;
  resetTokenExpires: string | null;
}
export interface Plane {
  id: string;
  registration: string;
  description: string;
  ratePence: number;
  landingPence: number;
  home: string;
  active: boolean;
  /** Pilots can see it, book it and log flights on it. Admins always can, while it is active. */
  bookable: boolean;
  /** Free-form facts about the aircraft: serial number, engine, expiry dates and so on. */
  details: Record<string, string>;
  /** Tacho tenths between services (500 = 50 hours). */
  serviceIntervalT10: number;
  /** The aircraft everyone sees first. At most one aircraft has this. */
  isDefault: boolean;
}
export interface Service { id: string; planeId: string; tachoT10: number; doneOn: string; notes: string }
export interface Maintenance {
  id: string;
  planeId: string;
  title: string;
  dueDate: string;
  dueTachoT10: number | null;
  notes: string;
  doneAt: string | null;
}
export interface FeedbackImage { id: string; name: string; mime: string; size: number }
export interface Feedback { id: string; userId: string | null; userName: string; category: string; message: string; createdAt: string; acknowledgedAt: string | null; acknowledgedBy: string | null; editedAt: string | null; images: FeedbackImage[] }
export interface AuditEntry { id: number; at: string; userId: string | null; userName: string; action: string; target: string; detail: string; ip: string }
export interface AuditQuery { category?: string; userId?: string; q?: string; from?: string; to?: string; limit?: number; offset?: number }
export interface Block { id: string; planeId: string; start: string; end: string; reason: string }
export interface Booking { id: string; planeId: string; userId: string; start: string; end: string; notes: string; kind: 'booking' | 'maintenance'; instructorId: string | null }

const nowIso = () => new Date().toISOString();

export class Store {
  db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') {
      const dir = dirname(path);
      try { mkdirSync(dir, { recursive: true }); accessSync(dir, constants.R_OK | constants.W_OK); } catch {
        const who = typeof process.getuid === 'function' ? `${process.getuid()}:${process.getgid?.()}` : 'this user';
        throw new Error(`Cannot write to the data folder ${dir}. The app runs as ${who}, so that folder on the host must be owned by or writable for that user (set PUID and PGID in .env to match, or chown the folder).`);
      }
    }
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate() {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
    const row = this.db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null };
    const current = row.v ?? 0;
    this.db.exec('PRAGMA foreign_keys = OFF'); // table rebuilds need it; it cannot be changed inside a transaction
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.db.exec('BEGIN');
      try {
        const m = MIGRATIONS[v]!;
        if (typeof m === 'function') m(this.db); else this.db.exec(m);
        this.db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(v + 1);
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        this.db.exec('PRAGMA foreign_keys = ON');
        throw e;
      }
    }
    this.db.exec('PRAGMA foreign_keys = ON');
  }

  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /* ---------- key/value app settings ---------- */
  kv(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
    return r ? r.value : null;
  }
  setKv(key: string, value: string) {
    this.db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }
  delKv(key: string) { this.db.prepare('DELETE FROM app_settings WHERE key = ?').run(key); }
  kvPrefix(prefix: string): Record<string, string> {
    const rows = this.db.prepare("SELECT key, value FROM app_settings WHERE key LIKE ? ESCAPE '\\'").all(prefix.replace(/[%_\\]/g, '\\$&') + '%') as { key: string; value: string }[];
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  /* ---------- planes ---------- */
  private planeFrom(r: any): Plane {
    return { id: r.id, registration: r.registration, description: r.description, ratePence: r.rate_pence, landingPence: r.landing_pence, home: r.home_icao, active: !!r.active, bookable: r.bookable !== 0, details: parseDetails(r.details), serviceIntervalT10: r.service_interval_t10 ?? 500, isDefault: !!r.is_default };
  }
  listPlanes(): Plane[] {
    return this.db.prepare('SELECT * FROM planes ORDER BY active DESC, registration').all().map((r) => this.planeFrom(r));
  }
  getPlane(id: string): Plane | null {
    const r = this.db.prepare('SELECT * FROM planes WHERE id = ?').get(id);
    return r ? this.planeFrom(r) : null;
  }
  insertPlane(p: Omit<Plane, 'id'>): Plane {
    const id = 'p' + randomUUID().replace(/-/g, '').slice(0, 16);
    this.db.prepare('INSERT INTO planes (id, registration, description, rate_pence, landing_pence, home_icao, active, bookable, created_at, details, service_interval_t10) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, p.registration, p.description, p.ratePence, p.landingPence, p.home, p.active ? 1 : 0, p.bookable === false ? 0 : 1, nowIso(), JSON.stringify(p.details ?? {}), p.serviceIntervalT10 ?? 500);
    return { ...p, id };
  }
  updatePlane(p: Plane) {
    this.db.prepare('UPDATE planes SET registration=?, description=?, rate_pence=?, landing_pence=?, home_icao=?, active=?, bookable=?, details=?, service_interval_t10=? WHERE id=?')
      .run(p.registration, p.description, p.ratePence, p.landingPence, p.home, p.active ? 1 : 0, p.bookable === false ? 0 : 1, JSON.stringify(p.details ?? {}), p.serviceIntervalT10 ?? 500, p.id);
  }
  /** Makes this aircraft the only default, or clears the default when id is null. */
  setDefaultPlane(id: string | null) {
    this.db.prepare('UPDATE planes SET is_default = 0').run();
    if (id) this.db.prepare('UPDATE planes SET is_default = 1 WHERE id = ? AND active = 1').run(id);
  }
  /** True when a plane has any flights or bookings, so it can only be archived, not deleted. */
  planeInUse(id: string): boolean {
    const a = this.db.prepare('SELECT COUNT(*) AS n FROM flights WHERE plane_id = ?').get(id) as { n: number };
    const b = this.db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE plane_id = ?').get(id) as { n: number };
    const d = this.db.prepare('SELECT COUNT(*) AS n FROM defects WHERE plane_id = ?').get(id) as { n: number }; // the defect history stays with it
    return a.n + b.n + d.n > 0;
  }
  deletePlane(id: string) { this.db.prepare('DELETE FROM planes WHERE id = ?').run(id); }
  /** The rates a plane charges today, in the shape the calculation module expects. */
  planeRates(planeId: string | null | undefined): Settings {
    const p = (planeId && this.getPlane(planeId)) || this.listPlanes()[0];
    return p ? { ratePence: p.ratePence, landingPence: p.landingPence, home: p.home } : { ratePence: 0, landingPence: 0, home: '' };
  }

  /* ---------- users ---------- */
  private userFrom(r: any): UserRec {
    return {
      id: r.id, email: r.email, name: r.name, role: r.role, status: r.status, instructor: !!r.instructor, sessionVersion: r.session_version,
      phone: r.phone ?? '', licenceNumber: r.licence_number ?? '', invitedAt: r.invited_at ?? null, registeredAt: r.registered_at ?? null,
      createdAt: r.created_at, lastLogin: r.last_login, passwordHash: r.password_hash,
      inviteTokenHash: r.invite_token_hash, inviteTokenExpires: r.invite_token_expires,
      resetTokenHash: r.reset_token_hash, resetTokenExpires: r.reset_token_expires,
    };
  }
  getUser(id: string): UserRec | null {
    const r = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return r ? this.userFrom(r) : null;
  }
  getUserByEmail(email: string): UserRec | null {
    const r = this.db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    return r ? this.userFrom(r) : null;
  }
  getUserByToken(kind: 'invite' | 'reset', hash: string): UserRec | null {
    const col = kind === 'invite' ? 'invite_token_hash' : 'reset_token_hash';
    const r = this.db.prepare(`SELECT * FROM users WHERE ${col} = ?`).get(hash);
    return r ? this.userFrom(r) : null;
  }
  listUsers(): UserRec[] {
    return this.db.prepare("SELECT * FROM users ORDER BY (status = 'invited') DESC, name COLLATE NOCASE").all().map((r) => this.userFrom(r));
  }
  insertUser(u: { email: string; name: string; passwordHash: string; role: Role; status: UserStatus; instructor?: boolean }): UserRec {
    const id = randomUUID();
    const now = nowIso();
    this.db.prepare('INSERT INTO users (id, email, name, password_hash, role, status, instructor, created_at, registered_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, u.email, u.name, u.passwordHash, u.role, u.status, u.instructor ? 1 : 0, now, u.status === 'invited' ? null : now);
    return this.getUser(id)!;
  }
  updateUser(id: string, patch: Partial<{ email: string; name: string; passwordHash: string; role: Role; status: UserStatus; instructor: boolean;
    phone: string; licenceNumber: string; invitedAt: string | null; registeredAt: string | null;
    inviteTokenHash: string | null; inviteTokenExpires: string | null; resetTokenHash: string | null; resetTokenExpires: string | null; lastLogin: string; bumpSession: boolean }>) {
    const cols: Record<string, string> = {
      email: 'email', name: 'name', passwordHash: 'password_hash', role: 'role', status: 'status', instructor: 'instructor',
      phone: 'phone', licenceNumber: 'licence_number', invitedAt: 'invited_at', registeredAt: 'registered_at',
      inviteTokenHash: 'invite_token_hash', inviteTokenExpires: 'invite_token_expires',
      resetTokenHash: 'reset_token_hash', resetTokenExpires: 'reset_token_expires', lastLogin: 'last_login',
    };
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    for (const [k, col] of Object.entries(cols)) {
      if (k in patch) { sets.push(`${col} = ?`); const v = (patch as any)[k]; vals.push(typeof v === 'boolean' ? (v ? 1 : 0) : v ?? null); }
    }
    if (patch.bumpSession) sets.push('session_version = session_version + 1');
    if (!sets.length) return;
    this.db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  }
  countActiveAdmins(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'").get() as { n: number }).n;
  }
  userInUse(id: string): boolean {
    const a = this.db.prepare('SELECT COUNT(*) AS n FROM flights WHERE user_id = ?').get(id) as { n: number };
    const b = this.db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE user_id = ?').get(id) as { n: number };
    return a.n + b.n > 0;
  }
  deleteUser(id: string) { this.db.prepare('DELETE FROM users WHERE id = ?').run(id); }
  /** Flights created before accounts existed belong to the first admin. */
  adoptOrphanFlights(userId: string) {
    this.db.prepare('UPDATE flights SET user_id = ? WHERE user_id IS NULL').run(userId);
  }

  /* ---------- flights ---------- */
  private fromRow(r: any): Flight {
    return {
      id: r.id, date: r.date, from: r.from_icao, to: r.to_icao,
      off: r.off_blocks, on: r.on_blocks, takeoff: r.take_off, land: r.landing,
      tachoStart: r.tacho_start_t10, tachoEnd: r.tacho_end_t10,
      landings: r.landing_fee_applies ?? 0, // column name kept from when this was a yes/no flag; it now holds the landing count
      paidOn: r.paid_on, paidPence: r.paid_pence,
      ratePence: r.rate_pence ?? undefined, landingPence: r.landing_pence ?? undefined,
      planeId: r.plane_id ?? undefined, userId: r.user_id ?? undefined,
      kind: r.kind === 'maintenance' ? 'maintenance' : 'flight', notes: r.notes ?? '',
      passengers: r.passengers ?? 0,
      crew: parseCrew(r.crew), capacity: r.capacity ?? 'pic',
      dayTakeoffs: r.day_takeoffs ?? 1, dayLandings: r.day_landings ?? 1, nightTakeoffs: r.night_takeoffs ?? 0, nightLandings: r.night_landings ?? 0,
    };
  }

  listFlights(): Flight[] {
    const rows = this.db.prepare('SELECT * FROM flights WHERE deleted_at IS NULL ORDER BY date, off_blocks').all();
    return rows.map((r) => this.fromRow(r));
  }

  getFlight(id: string): Flight | null {
    const r = this.db.prepare('SELECT * FROM flights WHERE id = ? AND deleted_at IS NULL').get(id);
    return r ? this.fromRow(r) : null;
  }

  insertFlight(f: Flight) {
    const now = nowIso();
    const cur = this.planeRates(f.planeId); // new flights are stamped with the aircraft's rates today
    this.db.prepare(
      `INSERT INTO flights (id, date, from_icao, to_icao, off_blocks, on_blocks, take_off, landing, tacho_start_t10, tacho_end_t10,
        landing_fee_applies, paid_on, paid_pence, created_at, updated_at, rate_pence, landing_pence, plane_id, user_id, kind, notes, passengers,
        day_takeoffs, day_landings, night_takeoffs, night_landings, crew, capacity)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(f.id, f.date, f.from, f.to, f.off, f.on, f.takeoff, f.land, f.tachoStart, f.tachoEnd, f.landings, f.paidOn, f.paidPence, now, now,
      f.ratePence ?? cur.ratePence, f.landingPence ?? cur.landingPence, f.planeId ?? null, f.userId ?? null, f.kind ?? 'flight', f.notes ?? '', f.passengers ?? 0,
      f.dayTakeoffs ?? 1, f.dayLandings ?? 1, f.nightTakeoffs ?? 0, f.nightLandings ?? 0, JSON.stringify(f.crew ?? []), f.capacity ?? 'pic');
  }

  updateFlight(f: Flight) {
    this.db.prepare(
      `UPDATE flights SET date=?, from_icao=?, to_icao=?, off_blocks=?, on_blocks=?, take_off=?, landing=?, tacho_start_t10=?, tacho_end_t10=?,
        landing_fee_applies=?, paid_on=?, paid_pence=?, updated_at=?,
        rate_pence=COALESCE(?, rate_pence), landing_pence=COALESCE(?, landing_pence),
        plane_id=COALESCE(?, plane_id), user_id=COALESCE(?, user_id), kind=?, notes=?, passengers=?,
        day_takeoffs=?, day_landings=?, night_takeoffs=?, night_landings=?, crew=?, capacity=? WHERE id=? AND deleted_at IS NULL`,
    ).run(f.date, f.from, f.to, f.off, f.on, f.takeoff, f.land, f.tachoStart, f.tachoEnd, f.landings, f.paidOn, f.paidPence, nowIso(),
      f.ratePence ?? null, f.landingPence ?? null, f.planeId ?? null, f.userId ?? null, f.kind ?? 'flight', f.notes ?? '', f.passengers ?? 0,
      f.dayTakeoffs ?? 1, f.dayLandings ?? 1, f.nightTakeoffs ?? 0, f.nightLandings ?? 0, JSON.stringify(f.crew ?? []), f.capacity ?? 'pic', f.id);
  }

  softDelete(id: string) {
    const now = nowIso();
    this.db.prepare('UPDATE flights SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id);
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM flights WHERE deleted_at IS NULL').get() as { n: number }).n;
  }

  /* ---------- maintenance and blocked periods ---------- */
  private maintFrom(r: any): Maintenance {
    return { id: r.id, planeId: r.plane_id, title: r.title, dueDate: r.due_date, dueTachoT10: r.due_tacho_t10, notes: r.notes, doneAt: r.done_at };
  }
  listMaintenance(): Maintenance[] {
    return this.db.prepare('SELECT * FROM maintenance ORDER BY (done_at IS NOT NULL), due_date = \'\', due_date').all().map((r) => this.maintFrom(r));
  }
  getMaintenance(id: string): Maintenance | null {
    const r = this.db.prepare('SELECT * FROM maintenance WHERE id = ?').get(id);
    return r ? this.maintFrom(r) : null;
  }
  saveMaintenance(m: Maintenance) {
    this.db.prepare(`INSERT INTO maintenance (id, plane_id, title, due_date, due_tacho_t10, notes, done_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, due_date=excluded.due_date, due_tacho_t10=excluded.due_tacho_t10, notes=excluded.notes, done_at=excluded.done_at`)
      .run(m.id, m.planeId, m.title, m.dueDate, m.dueTachoT10, m.notes, m.doneAt);
  }
  listServices(): Service[] {
    return this.db.prepare('SELECT * FROM plane_services ORDER BY tacho_t10 DESC, done_on DESC').all()
      .map((r: any) => ({ id: r.id, planeId: r.plane_id, tachoT10: r.tacho_t10, doneOn: r.done_on, notes: r.notes }));
  }
  getService(id: string): Service | null { return this.listServices().find((s) => s.id === id) ?? null; }
  insertService(s: Omit<Service, 'id'>): Service {
    const id = randomUUID();
    this.db.prepare('INSERT INTO plane_services (id, plane_id, tacho_t10, done_on, notes, created_at) VALUES (?,?,?,?,?,?)').run(id, s.planeId, s.tachoT10, s.doneOn, s.notes, nowIso());
    return { ...s, id };
  }
  updateService(s: Service) {
    this.db.prepare('UPDATE plane_services SET tacho_t10=?, done_on=?, notes=? WHERE id=?').run(s.tachoT10, s.doneOn, s.notes, s.id);
  }
  deleteService(id: string) { this.db.prepare('DELETE FROM plane_services WHERE id = ?').run(id); }
  deleteMaintenance(id: string) { this.db.prepare('DELETE FROM maintenance WHERE id = ?').run(id); }

  private blockFrom(r: any): Block { return { id: r.id, planeId: r.plane_id, start: r.start_at, end: r.end_at, reason: r.reason }; }
  listBlocks(fromIso?: string): Block[] {
    const rows = fromIso
      ? this.db.prepare('SELECT * FROM plane_blocks WHERE end_at > ? ORDER BY start_at').all(fromIso)
      : this.db.prepare('SELECT * FROM plane_blocks ORDER BY start_at').all();
    return rows.map((r) => this.blockFrom(r));
  }
  getBlock(id: string): Block | null {
    const r = this.db.prepare('SELECT * FROM plane_blocks WHERE id = ?').get(id);
    return r ? this.blockFrom(r) : null;
  }
  saveBlock(b: Block) {
    this.db.prepare(`INSERT INTO plane_blocks (id, plane_id, start_at, end_at, reason) VALUES (?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET start_at=excluded.start_at, end_at=excluded.end_at, reason=excluded.reason`).run(b.id, b.planeId, b.start, b.end, b.reason);
  }
  insertFeedback(f: { id: string; userId: string | null; userName: string; category: string; message: string; createdAt: string }, images: { id: string; name: string; mime: string; data: Uint8Array }[] = []) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('INSERT INTO feedback (id, user_id, user_name, category, message, created_at) VALUES (?,?,?,?,?,?)').run(f.id, f.userId, f.userName, f.category, f.message, f.createdAt);
      for (const im of images) this.db.prepare('INSERT INTO feedback_images (id, feedback_id, name, mime, size, data) VALUES (?,?,?,?,?,?)').run(im.id, f.id, im.name, im.mime, im.data.byteLength, im.data);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  private feedbackFrom(r: any, images: FeedbackImage[]): Feedback {
    return { id: r.id, userId: r.user_id, userName: r.user_name, category: r.category, message: r.message, createdAt: r.created_at,
      acknowledgedAt: r.acknowledged_at, acknowledgedBy: r.acknowledged_by, editedAt: r.edited_at, images };
  }
  listFeedback(): Feedback[] {
    const imgs = new Map<string, FeedbackImage[]>();
    for (const r of this.db.prepare('SELECT id, feedback_id, name, mime, size FROM feedback_images ORDER BY rowid').all() as any[]) {
      const list = imgs.get(r.feedback_id) ?? [];
      list.push({ id: r.id, name: r.name, mime: r.mime, size: r.size });
      imgs.set(r.feedback_id, list);
    }
    return (this.db.prepare('SELECT * FROM feedback ORDER BY created_at DESC, rowid DESC').all() as any[]).map((r) => this.feedbackFrom(r, imgs.get(r.id) ?? []));
  }
  getFeedback(id: string): Feedback | null {
    const r = this.db.prepare('SELECT * FROM feedback WHERE id = ?').get(id);
    if (!r) return null;
    const imgs = (this.db.prepare('SELECT id, name, mime, size FROM feedback_images WHERE feedback_id = ? ORDER BY rowid').all(id) as any[]).map((x) => ({ id: x.id, name: x.name, mime: x.mime, size: x.size }));
    return this.feedbackFrom(r, imgs);
  }
  updateFeedback(id: string, v: { category: string; message: string; editedAt: string }) {
    this.db.prepare('UPDATE feedback SET category = ?, message = ?, edited_at = ? WHERE id = ?').run(v.category, v.message, v.editedAt, id);
  }
  setFeedbackAcknowledged(id: string, by: string | null, at: string | null) {
    this.db.prepare('UPDATE feedback SET acknowledged_at = ?, acknowledged_by = ? WHERE id = ?').run(at, by, id);
  }
  deleteFeedback(id: string) { this.db.prepare('DELETE FROM feedback WHERE id = ?').run(id); } // its images go with it
  getFeedbackImage(id: string): { mime: string; data: Uint8Array } | null {
    const r = this.db.prepare('SELECT mime, data FROM feedback_images WHERE id = ?').get(id) as any;
    return r ? { mime: r.mime, data: r.data } : null;
  }
  deleteBlock(id: string) { this.db.prepare('DELETE FROM plane_blocks WHERE id = ?').run(id); }

  /* ---------- notice board ---------- */
  private noticeFrom(r: any): Notice {
    return { id: r.id, title: r.title, body: r.body, activeFrom: r.active_from, activeTo: r.active_to, pinned: !!r.pinned,
      createdBy: r.created_by, createdByName: r.created_by_name, createdAt: r.created_at, updatedByName: r.updated_by_name, updatedAt: r.updated_at };
  }
  /** Pinned first, then the newest. With `onDay`, only those showing that day (active from on or before it, to blank or on or after it). */
  listNotices(onDay?: string): Notice[] {
    const rows = onDay
      ? this.db.prepare("SELECT * FROM notices WHERE active_from <= ? AND (active_to = '' OR active_to >= ?) ORDER BY pinned DESC, active_from DESC, created_at DESC").all(onDay, onDay)
      : this.db.prepare('SELECT * FROM notices ORDER BY pinned DESC, active_from DESC, created_at DESC').all();
    return rows.map((r) => this.noticeFrom(r));
  }
  getNotice(id: string): Notice | null { const r = this.db.prepare('SELECT * FROM notices WHERE id = ?').get(id); return r ? this.noticeFrom(r) : null; }
  saveNotice(n: Notice) {
    this.db.prepare(`INSERT INTO notices (id, title, body, active_from, active_to, pinned, created_by, created_by_name, created_at, updated_by_name, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, body=excluded.body, active_from=excluded.active_from, active_to=excluded.active_to,
        pinned=excluded.pinned, updated_by_name=excluded.updated_by_name, updated_at=excluded.updated_at`)
      .run(n.id, n.title, n.body, n.activeFrom, n.activeTo, n.pinned ? 1 : 0, n.createdBy, n.createdByName, n.createdAt, n.updatedByName, n.updatedAt);
  }
  deleteNotice(id: string) { this.db.prepare('DELETE FROM notices WHERE id = ?').run(id); } // its photos and videos go with it
  addNoticeMedia(m: { id: string; name: string; mime: string; data: Uint8Array; createdBy: string | null }) {
    this.db.prepare('INSERT INTO notice_media (id, notice_id, name, mime, size, data, created_by, created_at) VALUES (?,NULL,?,?,?,?,?,?)').run(m.id, m.name, m.mime, m.data.byteLength, m.data, m.createdBy, nowIso());
  }
  noticeMediaInfo(id: string): { id: string; noticeId: string | null; name: string; mime: string; size: number } | null {
    const r = this.db.prepare('SELECT id, notice_id, name, mime, size FROM notice_media WHERE id = ?').get(id) as any;
    return r ? { id: r.id, noticeId: r.notice_id, name: r.name, mime: r.mime, size: r.size } : null;
  }
  noticeMediaData(id: string): Uint8Array | null {
    const r = this.db.prepare('SELECT data FROM notice_media WHERE id = ?').get(id) as any;
    return r ? r.data : null;
  }
  /**
   * After a notice is saved: the uploads its text refers to become its own (only ones not yet used by another notice),
   * the ones it no longer refers to are deleted, and uploads never used for a day are cleared away.
   */
  syncNoticeMedia(noticeId: string, ids: string[]) {
    const link = this.db.prepare('UPDATE notice_media SET notice_id = ? WHERE id = ? AND (notice_id IS NULL OR notice_id = ?)');
    for (const id of ids) link.run(noticeId, id, noticeId);
    const keep = new Set(ids);
    for (const r of this.db.prepare('SELECT id FROM notice_media WHERE notice_id = ?').all(noticeId) as { id: string }[]) {
      if (!keep.has(r.id)) this.db.prepare('DELETE FROM notice_media WHERE id = ?').run(r.id);
    }
    this.db.prepare('DELETE FROM notice_media WHERE notice_id IS NULL AND created_at < ?').run(new Date(Date.now() - 86400_000).toISOString());
  }

  /* ---------- aircraft defects ---------- */
  private defectFrom(r: any): Defect {
    return {
      id: r.id, planeId: r.plane_id, reportedBy: r.reported_by, reporterName: r.reporter_name, reportedAt: r.reported_at,
      title: r.title, description: r.description, category: r.category, severity: r.severity, phase: r.phase,
      tachoT10: r.tacho_t10 ?? null, location: r.location, techlogRef: r.techlog_ref, status: r.status,
      scheduledFor: r.scheduled_for, deferredUntil: r.deferred_until, rectifiedAt: r.rectified_at, rectifiedBy: r.rectified_by,
      rectification: r.rectification, crsRef: r.crs_ref, createdAt: r.created_at, updatedAt: r.updated_at, updatedByName: r.updated_by_name,
    };
  }
  /** Newest report first, with how many comments and photos each has. */
  listDefects(): (Defect & { comments: number; images: number })[] {
    return (this.db.prepare(`SELECT d.*, (SELECT COUNT(*) FROM defect_comments c WHERE c.defect_id = d.id AND c.kind = 'comment') AS n_comments,
      (SELECT COUNT(*) FROM defect_images i WHERE i.defect_id = d.id) AS n_images FROM defects d ORDER BY d.reported_at DESC, d.created_at DESC`).all() as any[])
      .map((r) => ({ ...this.defectFrom(r), comments: r.n_comments, images: r.n_images }));
  }
  getDefect(id: string): Defect | null { const r = this.db.prepare('SELECT * FROM defects WHERE id = ?').get(id); return r ? this.defectFrom(r) : null; }
  saveDefect(d: Defect) {
    this.db.prepare(`INSERT INTO defects (id, plane_id, reported_by, reporter_name, reported_at, title, description, category, severity, phase, tacho_t10,
        location, techlog_ref, status, scheduled_for, deferred_until, rectified_at, rectified_by, rectification, crs_ref, created_at, updated_at, updated_by_name)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET plane_id=excluded.plane_id, reported_at=excluded.reported_at, title=excluded.title, description=excluded.description,
        category=excluded.category, severity=excluded.severity, phase=excluded.phase, tacho_t10=excluded.tacho_t10, location=excluded.location,
        techlog_ref=excluded.techlog_ref, status=excluded.status, scheduled_for=excluded.scheduled_for, deferred_until=excluded.deferred_until,
        rectified_at=excluded.rectified_at, rectified_by=excluded.rectified_by, rectification=excluded.rectification, crs_ref=excluded.crs_ref,
        updated_at=excluded.updated_at, updated_by_name=excluded.updated_by_name`)
      .run(d.id, d.planeId, d.reportedBy, d.reporterName, d.reportedAt, d.title, d.description, d.category, d.severity, d.phase, d.tachoT10,
        d.location, d.techlogRef, d.status, d.scheduledFor, d.deferredUntil, d.rectifiedAt, d.rectifiedBy, d.rectification, d.crsRef, d.createdAt, d.updatedAt, d.updatedByName);
  }
  deleteDefect(id: string) { this.db.prepare('DELETE FROM defects WHERE id = ?').run(id); } // comments and photos go with it
  listDefectComments(defectId: string): DefectComment[] {
    return (this.db.prepare('SELECT * FROM defect_comments WHERE defect_id = ? ORDER BY created_at, rowid').all(defectId) as any[])
      .map((r) => ({ id: r.id, defectId: r.defect_id, userId: r.user_id, userName: r.user_name, kind: r.kind === 'status' ? 'status' : 'comment', body: r.body, createdAt: r.created_at }));
  }
  getDefectComment(id: string): DefectComment | null {
    const r = this.db.prepare('SELECT * FROM defect_comments WHERE id = ?').get(id) as any;
    return r ? { id: r.id, defectId: r.defect_id, userId: r.user_id, userName: r.user_name, kind: r.kind === 'status' ? 'status' : 'comment', body: r.body, createdAt: r.created_at } : null;
  }
  addDefectComment(c: DefectComment) {
    this.db.prepare('INSERT INTO defect_comments (id, defect_id, user_id, user_name, kind, body, created_at) VALUES (?,?,?,?,?,?,?)').run(c.id, c.defectId, c.userId, c.userName, c.kind, c.body, c.createdAt);
  }
  deleteDefectComment(id: string) { this.db.prepare('DELETE FROM defect_comments WHERE id = ?').run(id); }
  listDefectImages(defectId: string): DefectImage[] {
    return (this.db.prepare('SELECT id, defect_id, user_id, name, mime, size, created_at FROM defect_images WHERE defect_id = ? ORDER BY created_at, rowid').all(defectId) as any[])
      .map((r) => ({ id: r.id, defectId: r.defect_id, userId: r.user_id, name: r.name, mime: r.mime, size: r.size, createdAt: r.created_at }));
  }
  addDefectImage(defectId: string, userId: string | null, im: { id: string; name: string; mime: string; data: Uint8Array }) {
    this.db.prepare('INSERT INTO defect_images (id, defect_id, user_id, name, mime, size, data, created_at) VALUES (?,?,?,?,?,?,?,?)').run(im.id, defectId, userId, im.name, im.mime, im.data.byteLength, im.data, nowIso());
  }
  getDefectImage(id: string): { defectId: string; mime: string; data: Uint8Array } | null {
    const r = this.db.prepare('SELECT defect_id, mime, data FROM defect_images WHERE id = ?').get(id) as any;
    return r ? { defectId: r.defect_id, mime: r.mime, data: r.data } : null;
  }
  deleteDefectImage(id: string) { this.db.prepare('DELETE FROM defect_images WHERE id = ?').run(id); }

  /* ---------- bookings ---------- */
  private bookingFrom(r: any): Booking { return { id: r.id, planeId: r.plane_id, userId: r.user_id, start: r.start_at, end: r.end_at, notes: r.notes, kind: r.kind === 'maintenance' ? 'maintenance' : 'booking', instructorId: r.instructor_id ?? null }; }
  /** Bookings that overlap the half-open window [from, to). */
  listBookings(from: string, to: string, planeId?: string): Booking[] {
    const rows = planeId
      ? this.db.prepare('SELECT * FROM bookings WHERE plane_id = ? AND start_at < ? AND end_at > ? ORDER BY start_at').all(planeId, to, from)
      : this.db.prepare('SELECT * FROM bookings WHERE start_at < ? AND end_at > ? ORDER BY start_at').all(to, from);
    return rows.map((r) => this.bookingFrom(r));
  }
  getBooking(id: string): Booking | null {
    const r = this.db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    return r ? this.bookingFrom(r) : null;
  }
  bookingConflict(planeId: string, start: string, end: string, ignoreId?: string): Booking | null {
    const r = this.db.prepare('SELECT * FROM bookings WHERE plane_id = ? AND start_at < ? AND end_at > ? AND id != ? ORDER BY start_at LIMIT 1').get(planeId, end, start, ignoreId ?? '');
    return r ? this.bookingFrom(r) : null;
  }
  /** Another booking in the same window where this person is the instructor, or the pilot. */
  instructorConflict(userId: string, start: string, end: string, ignoreId?: string): Booking | null {
    const r = this.db.prepare("SELECT * FROM bookings WHERE kind = 'booking' AND (instructor_id = ? OR user_id = ?) AND start_at < ? AND end_at > ? AND id != ? ORDER BY start_at LIMIT 1").get(userId, userId, end, start, ignoreId ?? '');
    return r ? this.bookingFrom(r) : null;
  }
  blockConflict(planeId: string, start: string, end: string): Block | null {
    const r = this.db.prepare('SELECT * FROM plane_blocks WHERE plane_id = ? AND start_at < ? AND end_at > ? ORDER BY start_at LIMIT 1').get(planeId, end, start);
    return r ? this.blockFrom(r) : null;
  }
  saveBooking(b: Booking) {
    const now = nowIso();
    this.db.prepare(`INSERT INTO bookings (id, plane_id, user_id, start_at, end_at, notes, kind, instructor_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET plane_id=excluded.plane_id, user_id=excluded.user_id, start_at=excluded.start_at, end_at=excluded.end_at, notes=excluded.notes, kind=excluded.kind, instructor_id=excluded.instructor_id, updated_at=excluded.updated_at`)
      .run(b.id, b.planeId, b.userId, b.start, b.end, b.notes, b.kind ?? 'booking', b.instructorId ?? null, now, now);
  }
  deleteBooking(id: string) { this.db.prepare('DELETE FROM bookings WHERE id = ?').run(id); }

  /* ---------- notes on tacho gaps ---------- */
  gapNotes(): Record<string, string> {
    return Object.fromEntries((this.db.prepare('SELECT flight_id, note FROM gap_notes').all() as { flight_id: string; note: string }[]).map((r) => [r.flight_id, r.note]));
  }
  setGapNote(flightId: string, note: string) {
    if (!note) { this.db.prepare('DELETE FROM gap_notes WHERE flight_id = ?').run(flightId); return; }
    this.db.prepare('INSERT INTO gap_notes (flight_id, note, updated_at) VALUES (?,?,?) ON CONFLICT(flight_id) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at')
      .run(flightId, note, nowIso());
  }

  /* ---------- LogTen: what has been sent ---------- */
  logtenSent(ids?: string[]): Record<string, string> {
    const rows = this.db.prepare('SELECT flight_id, hash FROM logten_sent').all() as { flight_id: string; hash: string }[];
    const want = ids ? new Set(ids) : null;
    return Object.fromEntries(rows.filter((r) => !want || want.has(r.flight_id)).map((r) => [r.flight_id, r.hash]));
  }
  setLogtenSent(flightId: string, hash: string | null) {
    if (hash == null) { this.db.prepare('DELETE FROM logten_sent WHERE flight_id = ?').run(flightId); return; }
    this.db.prepare('INSERT INTO logten_sent (flight_id, hash, sent_at) VALUES (?,?,?) ON CONFLICT(flight_id) DO UPDATE SET hash = excluded.hash, sent_at = excluded.sent_at').run(flightId, hash, nowIso());
  }

  /* ---------- audit log ---------- */
  audit(e: { userId?: string | null; userName: string; action: string; target?: string; detail?: string; ip?: string }) {
    this.db.prepare('INSERT INTO audit_log (at, user_id, user_name, action, target, detail, ip) VALUES (?,?,?,?,?,?,?)')
      .run(nowIso(), e.userId ?? null, e.userName, e.action, e.target ?? '', (e.detail ?? '').slice(0, 500), (e.ip ?? '').slice(0, 64));
  }
  private auditWhere(f: AuditQuery): { sql: string; args: string[] } {
    const w: string[] = [], args: string[] = [];
    if (f.category) { w.push("action LIKE ? ESCAPE '\\'"); args.push(f.category.replace(/[%_\\]/g, '\\$&') + '.%'); }
    if (f.userId) { w.push('user_id = ?'); args.push(f.userId); }
    if (f.from) { w.push('at >= ?'); args.push(f.from); }
    if (f.to) { w.push('at < ?'); args.push(f.to); }
    if (f.q) { w.push("(user_name LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR ip LIKE ? ESCAPE '\\')"); const l = '%' + f.q.replace(/[%_\\]/g, '\\$&') + '%'; args.push(l, l, l, l); }
    return { sql: w.length ? ' WHERE ' + w.join(' AND ') : '', args };
  }
  pruneAudit(days: number) { this.db.prepare('DELETE FROM audit_log WHERE at < ?').run(new Date(Date.now() - days * 86400000).toISOString()); }
  listAudit(f: AuditQuery): { entries: AuditEntry[]; total: number } {
    const { sql, args } = this.auditWhere(f);
    const total = (this.db.prepare('SELECT COUNT(*) AS n FROM audit_log' + sql).get(...args) as { n: number }).n;
    const rows = this.db.prepare('SELECT * FROM audit_log' + sql + ' ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(...args, Math.min(Math.max(f.limit ?? 100, 1), 100000), Math.max(f.offset ?? 0, 0)) as Record<string, any>[];
    return { total, entries: rows.map((r) => ({ id: r.id, at: r.at, userId: r.user_id, userName: r.user_name, action: r.action, target: r.target, detail: r.detail, ip: r.ip })) };
  }

  /** Consistent online copy (safe while the app is running). */
  backupTo(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db.exec(`VACUUM INTO '${path.replace(/'/g, "''")}'`);
  }

  /** Look inside a backup file without touching the live data. Throws a plain-English error if it is not a usable backup. */
  static inspectBackup(path: string): BackupInfo {
    const bad = () => new Error('That is not a FlightLogger database backup.');
    let head: Buffer;
    try { head = readFileSync(path).subarray(0, 16); } catch { throw bad(); }
    if (head.toString('latin1') !== 'SQLite format 3\0') throw bad();
    let bk: DatabaseSync | null = null;
    try {
      bk = new DatabaseSync(path, { readOnly: true });
      const names = new Set((bk.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));
      for (const t of ['flights', 'users', 'planes', 'bookings', 'schema_migrations']) if (!names.has(t)) throw bad();
      const version = ((bk.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null }).v) ?? 0;
      if (version > MIGRATIONS.length) throw new Error('That backup was made by a newer version of the app. Update the app first.');
      const n = (sql: string) => (bk!.prepare(sql).get() as { n: number }).n;
      const last = bk.prepare('SELECT MAX(date) AS d FROM flights WHERE deleted_at IS NULL').get() as { d: string | null };
      return {
        version,
        flights: n('SELECT COUNT(*) AS n FROM flights WHERE deleted_at IS NULL'),
        bookings: n('SELECT COUNT(*) AS n FROM bookings'),
        users: n("SELECT COUNT(*) AS n FROM users WHERE status IN ('active','disabled')"),
        planes: n('SELECT COUNT(*) AS n FROM planes'),
        lastFlight: last.d,
      };
    } catch (e) {
      if (e instanceof Error && /^That /.test(e.message)) throw e;
      throw bad();
    } finally { bk?.close(); }
  }

  /**
   * Replace the live data with the contents of a backup, in one transaction (all or nothing).
   * The signing/encryption key (`secret_key`) is kept, so existing sign-ins stay valid.
   */
  restoreFrom(path: string): BackupInfo {
    const info = Store.inspectBackup(path);
    const q = (id: string) => '"' + id.replace(/"/g, '""') + '"';
    this.db.exec('PRAGMA foreign_keys = OFF');
    this.db.exec(`ATTACH DATABASE '${path.replace(/'/g, "''")}' AS bk`);
    try {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const cols = (schema: string, t: string) => (this.db.prepare(`PRAGMA ${schema}.table_info(${q(t)})`).all() as { name: string }[]).map((r) => r.name);
        const tables = (this.db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('schema_migrations', 'audit_log')").all() as { name: string }[]).map((r) => r.name);
        for (const t of tables) {
          const keep = t === 'app_settings' ? " WHERE key <> 'secret_key'" : '';
          const theirs = new Set(cols('bk', t));
          // A backup from before Missing flights has no OpenSky history: keep ours rather than throw away paid-for data.
          if (t.startsWith('opensky_') && !theirs.size) continue;
          this.db.exec(`DELETE FROM main.${q(t)}${keep}`);
          const shared = cols('main', t).filter((c) => theirs.has(c));
          if (!shared.length) continue;
          const list = shared.map(q).join(', ');
          // Backups from before invite-only accounts used other statuses for people who had not finished registering.
          const pick = shared.map((c) => (t === 'users' && c === 'status' ? "CASE WHEN status IN ('pending_email','pending_approval') THEN 'invited' ELSE status END" : q(c))).join(', ');
          this.db.exec(`INSERT INTO main.${q(t)} (${list}) SELECT ${pick} FROM bk.${q(t)}${keep}`);
        }
        if (info.version < UTC_TIMES_VERSION) convertFlightTimesToUtc(this.db); // an older backup holds UK local times
        // Kept OpenSky history for aircraft the backup does not have goes, so the foreign keys stay consistent.
        for (const t of ['opensky_flights', 'opensky_days']) this.db.exec(`DELETE FROM main.${t} WHERE plane_id NOT IN (SELECT id FROM main.planes)`);
        if ((this.db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length) throw new Error('The backup is inconsistent, so nothing was changed.');
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    } finally {
      this.db.exec('DETACH DATABASE bk');
      this.db.exec('PRAGMA foreign_keys = ON');
    }
    return info;
  }

  /* ---------- OpenSky history (Missing flights) ---------- */
  private skyFrom(r: any): SkyFlight {
    return {
      id: r.id, planeId: r.plane_id, icao24: r.icao24, callsign: r.callsign, firstSeen: r.first_seen, lastSeen: r.last_seen,
      from: r.from_icao, to: r.to_icao, day: r.day, trackStatus: r.track_status, fetchedAt: r.fetched_at, source: r.source ?? 'opensky', extId: r.ext_id ?? '',
      dismissedAt: r.dismissed_at ?? null, dismissedBy: r.dismissed_by ?? '', dismissNote: r.dismiss_note ?? '',
      raw: (() => { try { return JSON.parse(r.raw); } catch { return {}; } })(),
    };
  }

  /**
   * Adds or refreshes a flight OpenSky reported. Returns true when it is new. OpenSky can report the same flight twice
   * (or again after reprocessing) with times a few seconds apart and only one of them knowing an airfield, so a row for
   * the same aircraft starting and ending within SKY_SAME_FLIGHT_SEC of a stored one updates it. Known airfields and
   * any track are kept.
   */
  upsertSkyFlight(f: Omit<SkyFlight, 'id' | 'trackStatus' | 'fetchedAt' | 'source' | 'extId'> & { source?: string; extId?: string }): boolean {
    const source = f.source ?? 'opensky', extId = f.extId ?? '';
    // Flightradar24 gives each flight an id: the same id is the same flight, whatever its times say now.
    const byId = extId ? this.db.prepare('SELECT id, from_icao, to_icao FROM opensky_flights WHERE source = ? AND ext_id = ?').get(source, extId) as { id: string; from_icao: string; to_icao: string } | undefined : undefined;
    const near = byId ?? this.db.prepare('SELECT id, from_icao, to_icao FROM opensky_flights WHERE source = ? AND icao24 = ? AND ABS(first_seen - ?) <= ? AND ABS(last_seen - ?) <= ? ORDER BY ABS(first_seen - ?) LIMIT 1')
      .get(source, f.icao24, f.firstSeen, SKY_SAME_FLIGHT_SEC, f.lastSeen, SKY_SAME_FLIGHT_SEC, f.firstSeen) as { id: string; from_icao: string; to_icao: string } | undefined;
    if (near) {
      this.db.prepare('UPDATE opensky_flights SET plane_id = ?, icao24 = ?, callsign = ?, first_seen = ?, last_seen = ?, from_icao = ?, to_icao = ?, day = ?, raw = ?, ext_id = ?, fetched_at = ? WHERE id = ?')
        .run(f.planeId, f.icao24, f.callsign, f.firstSeen, f.lastSeen, f.from || near.from_icao, f.to || near.to_icao, f.day, JSON.stringify(f.raw ?? {}), extId, nowIso(), near.id);
      return false;
    }
    this.db.prepare(`INSERT INTO opensky_flights (id, plane_id, source, ext_id, icao24, callsign, first_seen, last_seen, from_icao, to_icao, day, raw, fetched_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('s' + randomUUID().replace(/-/g, '').slice(0, 16), f.planeId, source, extId, f.icao24, f.callsign, f.firstSeen, f.lastSeen, f.from, f.to, f.day, JSON.stringify(f.raw ?? {}), nowIso());
    return true;
  }

  /** Merges flights stored twice (see upsertSkyFlight), keeping known airfields and a track. Returns how many went. */
  /** Dismisses a tracked flight (not one to log), or restores it with null. */
  setSkyDismissed(id: string, d: { by: string; note: string } | null) {
    this.db.prepare('UPDATE opensky_flights SET dismissed_at = ?, dismissed_by = ?, dismiss_note = ? WHERE id = ?')
      .run(d ? nowIso() : null, d?.by ?? '', d?.note ?? '', id);
  }

  mergeSkyDuplicates(): number {
    const rows = this.db.prepare('SELECT id, source, icao24, first_seen, last_seen, from_icao, to_icao, track, track_status, dismissed_at, dismissed_by, dismiss_note FROM opensky_flights ORDER BY source, icao24, first_seen').all() as any[];
    const info = (r: any) => (r.from_icao ? 1 : 0) + (r.to_icao ? 1 : 0) + (r.track ? 1 : 0);
    const dead = new Set<string>();
    for (let i = 0; i < rows.length; i++) {
      const a = rows[i];
      if (dead.has(a.id)) continue;
      for (let j = i + 1; j < rows.length; j++) {
        const b = rows[j];
        if (b.source !== a.source || b.icao24 !== a.icao24 || b.first_seen - a.first_seen > SKY_SAME_FLIGHT_SEC) break;
        if (dead.has(b.id) || Math.abs(b.last_seen - a.last_seen) > SKY_SAME_FLIGHT_SEC) continue;
        const [keep, drop] = info(b) > info(a) ? [b, a] : [a, b];
        keep.from_icao ||= drop.from_icao; keep.to_icao ||= drop.to_icao;
        if (!keep.track && drop.track) { keep.track = drop.track; keep.track_status = drop.track_status; }
        if (!keep.dismissed_at && drop.dismissed_at) { keep.dismissed_at = drop.dismissed_at; keep.dismissed_by = drop.dismissed_by; keep.dismiss_note = drop.dismiss_note; }
        this.db.prepare('UPDATE opensky_flights SET from_icao = ?, to_icao = ?, track = ?, track_status = ?, dismissed_at = ?, dismissed_by = ?, dismiss_note = ? WHERE id = ?')
          .run(keep.from_icao, keep.to_icao, keep.track, keep.track_status, keep.dismissed_at ?? null, keep.dismissed_by ?? '', keep.dismiss_note ?? '', keep.id);
        this.db.prepare('DELETE FROM opensky_flights WHERE id = ?').run(drop.id);
        dead.add(drop.id);
        if (drop === a) break; // b carries on as the kept row when the outer loop reaches it
      }
    }
    return dead.size;
  }

  listSkyFlights(o: { planeId?: string; from?: string; to?: string; source?: string } = {}): SkyFlight[] {
    const where: string[] = [], args: string[] = [];
    if (o.source) { where.push('source = ?'); args.push(o.source); }
    if (o.planeId) { where.push('plane_id = ?'); args.push(o.planeId); }
    if (o.from) { where.push('day >= ?'); args.push(o.from); }
    if (o.to) { where.push('day <= ?'); args.push(o.to); }
    return this.db.prepare(`SELECT id, plane_id, source, ext_id, icao24, callsign, first_seen, last_seen, from_icao, to_icao, day, raw, track_status, fetched_at, dismissed_at, dismissed_by, dismiss_note FROM opensky_flights${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY first_seen DESC`)
      .all(...args).map((r) => this.skyFrom(r));
  }

  getSkyFlight(id: string): SkyFlight | null {
    const r = this.db.prepare('SELECT id, plane_id, source, ext_id, icao24, callsign, first_seen, last_seen, from_icao, to_icao, day, raw, track_status, fetched_at, dismissed_at, dismissed_by, dismiss_note FROM opensky_flights WHERE id = ?').get(id);
    return r ? this.skyFrom(r) : null;
  }

  skyTrack(id: string): unknown[] | null {
    const r = this.db.prepare('SELECT track FROM opensky_flights WHERE id = ?').get(id) as { track: string | null } | undefined;
    if (!r?.track) return null;
    try { return JSON.parse(r.track); } catch { return null; }
  }

  /** Track status: pending (not asked yet), ok (stored), none (OpenSky has none), old (too old to fetch cheaply), error. */
  setSkyTrack(id: string, status: 'ok' | 'none' | 'old' | 'error' | 'pending', path: unknown[] | null = null) {
    this.db.prepare('UPDATE opensky_flights SET track_status = ?, track = ? WHERE id = ?').run(status, path ? JSON.stringify(path) : null, id);
  }

  skyFlightsNeedingTracks(source = 'opensky'): SkyFlight[] {
    return this.db.prepare("SELECT id, plane_id, source, ext_id, icao24, callsign, first_seen, last_seen, from_icao, to_icao, day, raw, track_status, fetched_at, dismissed_at, dismissed_by, dismiss_note FROM opensky_flights WHERE track_status = 'pending' AND source = ? ORDER BY first_seen")
      .all(source).map((r) => this.skyFrom(r));
  }

  skyDay(planeId: string, day: string, source = 'opensky'): { syncedAt: string; flights: number; settled: boolean; icao24: string } | null {
    const r = this.db.prepare('SELECT * FROM opensky_days WHERE plane_id = ? AND day = ? AND source = ?').get(planeId, day, source) as any;
    return r ? { syncedAt: r.synced_at, flights: r.flights, settled: !!r.settled, icao24: r.icao24 } : null;
  }

  /** `icao24` is the aircraft the day was asked for under: its hex code for OpenSky, its registration for Flightradar24. */
  setSkyDay(planeId: string, day: string, icao24: string, flights: number, settled: boolean, source = 'opensky') {
    this.db.prepare(`INSERT INTO opensky_days (plane_id, day, source, icao24, synced_at, flights, settled) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT (plane_id, day, source) DO UPDATE SET icao24 = excluded.icao24, synced_at = excluded.synced_at, flights = excluded.flights, settled = excluded.settled`)
      .run(planeId, day, source, icao24, nowIso(), flights, settled ? 1 : 0);
  }

  skyDayStats(source = 'opensky'): { planeId: string; days: number; first: string | null; last: string | null }[] {
    return (this.db.prepare('SELECT plane_id, COUNT(*) AS n, MIN(day) AS first, MAX(day) AS last FROM opensky_days WHERE source = ? GROUP BY plane_id').all(source) as any[])
      .map((r) => ({ planeId: r.plane_id, days: r.n, first: r.first, last: r.last }));
  }

  startSkyRun(trigger: string, fromDay = '', source = 'opensky'): string {
    const id = randomUUID();
    this.db.prepare('INSERT INTO opensky_runs (id, trigger, started_at, from_day, source) VALUES (?,?,?,?,?)').run(id, trigger, nowIso(), fromDay, source);
    // Keep the last 200 runs.
    this.db.prepare('DELETE FROM opensky_runs WHERE id NOT IN (SELECT id FROM opensky_runs ORDER BY started_at DESC LIMIT 200)').run();
    return id;
  }

  finishSkyRun(id: string, r: { days: number; requests: number; newFlights: number; tracks: number; error: string; cancelled?: boolean }) {
    this.db.prepare('UPDATE opensky_runs SET finished_at = ?, days = ?, requests = ?, new_flights = ?, tracks = ?, error = ?, cancelled = ? WHERE id = ?')
      .run(nowIso(), r.days, r.requests, r.newFlights, r.tracks, r.error, r.cancelled ? 1 : 0, id);
  }

  listSkyRuns(limit = 10): SkyRun[] {
    return (this.db.prepare('SELECT * FROM opensky_runs ORDER BY started_at DESC LIMIT ?').all(limit) as any[]).map((r) => ({
      id: r.id, trigger: r.trigger, startedAt: r.started_at, finishedAt: r.finished_at, days: r.days, requests: r.requests, newFlights: r.new_flights, tracks: r.tracks, error: r.error, fromDay: r.from_day ?? '', cancelled: !!r.cancelled, source: r.source ?? 'opensky',
    }));
  }

  /** Saves a plane's Mode S hex code into its details (looked up once from the registration). */
  setPlaneIcao24(planeId: string, icao24: string) {
    const p = this.getPlane(planeId);
    if (!p) return;
    this.db.prepare('UPDATE planes SET details = ? WHERE id = ?').run(JSON.stringify({ ...p.details, icao24 }), planeId);
  }

  close() { this.db.close(); }
}

/** Two OpenSky rows for one aircraft starting and ending within this many seconds are the same flight. */
export const SKY_SAME_FLIGHT_SEC = 300;

export interface SkyFlight {
  id: string; planeId: string; icao24: string; callsign: string;
  /** Unix seconds, UTC. */
  firstSeen: number; lastSeen: number;
  from: string; to: string;
  /** The UTC date of firstSeen, like flight dates. */
  day: string;
  raw: Record<string, unknown>;
  trackStatus: string; fetchedAt: string;
  /** Where it came from ('opensky' or 'fr24'), and that source's own id for it (Flightradar24's fr24_id). */
  source: string; extId: string;
  /** Set when an administrator dismissed it on Missing flights (not a flight to log). */
  dismissedAt?: string | null; dismissedBy?: string; dismissNote?: string;
}
export interface SkyRun { id: string; trigger: string; startedAt: string; finishedAt: string | null; days: number; requests: number; newFlights: number; tracks: number; error: string; fromDay: string; cancelled: boolean; source: string }

export interface Notice {
  id: string; title: string; body: string; activeFrom: string; activeTo: string; pinned: boolean;
  createdBy: string | null; createdByName: string; createdAt: string; updatedByName: string; updatedAt: string;
}
export interface Defect {
  id: string; planeId: string; reportedBy: string | null; reporterName: string;
  /** When it was found, local time, "YYYY-MM-DDTHH:MM". */
  reportedAt: string;
  title: string; description: string; category: string; severity: string; phase: string;
  tachoT10: number | null; location: string; techlogRef: string; status: string;
  scheduledFor: string; deferredUntil: string;
  /** When it was rectified (or checked, for "no fault found"), local time, and by whom (engineer or organisation). */
  rectifiedAt: string; rectifiedBy: string; rectification: string; crsRef: string;
  createdAt: string; updatedAt: string; updatedByName: string;
}
export interface DefectComment { id: string; defectId: string; userId: string | null; userName: string; kind: 'comment' | 'status'; body: string; createdAt: string }
export interface DefectImage { id: string; defectId: string; userId: string | null; name: string; mime: string; size: number; createdAt: string }

export interface BackupInfo { version: number; flights: number; bookings: number; users: number; planes: number; lastFlight: string | null }
