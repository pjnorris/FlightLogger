import { DatabaseSync } from 'node:sqlite';
import { accessSync, constants, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Flight, Settings } from './calc.ts';
import { randomUUID } from 'node:crypto';

export const MIGRATIONS: string[] = [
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
     SELECT 'p' || lower(hex(randomblob(8))), 'G-ABCD', '', rate_pence, landing_pence, home_icao, 1, datetime('now') FROM settings WHERE id = 1;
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
];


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
        this.db.exec(MIGRATIONS[v]!);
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
    return { id: r.id, registration: r.registration, description: r.description, ratePence: r.rate_pence, landingPence: r.landing_pence, home: r.home_icao, active: !!r.active, details: parseDetails(r.details), serviceIntervalT10: r.service_interval_t10 ?? 500, isDefault: !!r.is_default };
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
    this.db.prepare('INSERT INTO planes (id, registration, description, rate_pence, landing_pence, home_icao, active, created_at, details, service_interval_t10) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, p.registration, p.description, p.ratePence, p.landingPence, p.home, p.active ? 1 : 0, nowIso(), JSON.stringify(p.details ?? {}), p.serviceIntervalT10 ?? 500);
    return { ...p, id };
  }
  updatePlane(p: Plane) {
    this.db.prepare('UPDATE planes SET registration=?, description=?, rate_pence=?, landing_pence=?, home_icao=?, active=?, details=?, service_interval_t10=? WHERE id=?')
      .run(p.registration, p.description, p.ratePence, p.landingPence, p.home, p.active ? 1 : 0, JSON.stringify(p.details ?? {}), p.serviceIntervalT10 ?? 500, p.id);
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
    return a.n + b.n > 0;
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
        landing_fee_applies, paid_on, paid_pence, created_at, updated_at, rate_pence, landing_pence, plane_id, user_id, kind, notes, passengers)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(f.id, f.date, f.from, f.to, f.off, f.on, f.takeoff, f.land, f.tachoStart, f.tachoEnd, f.landings, f.paidOn, f.paidPence, now, now,
      f.ratePence ?? cur.ratePence, f.landingPence ?? cur.landingPence, f.planeId ?? null, f.userId ?? null, f.kind ?? 'flight', f.notes ?? '', f.passengers ?? 0);
  }

  updateFlight(f: Flight) {
    this.db.prepare(
      `UPDATE flights SET date=?, from_icao=?, to_icao=?, off_blocks=?, on_blocks=?, take_off=?, landing=?, tacho_start_t10=?, tacho_end_t10=?,
        landing_fee_applies=?, paid_on=?, paid_pence=?, updated_at=?,
        rate_pence=COALESCE(?, rate_pence), landing_pence=COALESCE(?, landing_pence),
        plane_id=COALESCE(?, plane_id), user_id=COALESCE(?, user_id), kind=?, notes=?, passengers=? WHERE id=? AND deleted_at IS NULL`,
    ).run(f.date, f.from, f.to, f.off, f.on, f.takeoff, f.land, f.tachoStart, f.tachoEnd, f.landings, f.paidOn, f.paidPence, nowIso(),
      f.ratePence ?? null, f.landingPence ?? null, f.planeId ?? null, f.userId ?? null, f.kind ?? 'flight', f.notes ?? '', f.passengers ?? 0, f.id);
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
        const tables = (this.db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations'").all() as { name: string }[]).map((r) => r.name);
        for (const t of tables) {
          const keep = t === 'app_settings' ? " WHERE key <> 'secret_key'" : '';
          this.db.exec(`DELETE FROM main.${q(t)}${keep}`);
          const theirs = new Set(cols('bk', t));
          const shared = cols('main', t).filter((c) => theirs.has(c));
          if (!shared.length) continue;
          const list = shared.map(q).join(', ');
          // Backups from before invite-only accounts used other statuses for people who had not finished registering.
          const pick = shared.map((c) => (t === 'users' && c === 'status' ? "CASE WHEN status IN ('pending_email','pending_approval') THEN 'invited' ELSE status END" : q(c))).join(', ');
          this.db.exec(`INSERT INTO main.${q(t)} (${list}) SELECT ${pick} FROM bk.${q(t)}${keep}`);
        }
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

  close() { this.db.close(); }
}

export interface BackupInfo { version: number; flights: number; bookings: number; users: number; planes: number; lastFlight: string | null }
