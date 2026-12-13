import { serve } from '@hono/node-server';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './db.ts';
import { Sessions, Throttle } from './auth.ts';
import { Mailer } from './mail.ts';
import { OpenSky } from './opensky.ts';
import { FR24 } from './fr24.ts';
import { FlightSync } from './flightSync.ts';
import { runBackup } from './backup.ts';
import { createApp } from './app.ts';
import { ensureAdmin, ensureSecret } from './bootstrap.ts';

const SRC = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SRC, '..');
const env = process.env;
const PORT = Number(env.PORT ?? 3000);
const DB_PATH = env.DB_PATH ?? join(ROOT, 'data', 'flightlogger.db');

const store = new Store(DB_PATH);
store.pruneAudit(730); // keep two years of the audit log
const secret = ensureSecret(store, env.SESSION_SECRET);
const { admin, generatedPassword } = ensureAdmin(store, env);
if (generatedPassword) {
  console.log('==========================================================');
  console.log(` First run: created the administrator account.`);
  console.log(`   Email:    ${admin.email}`);
  console.log(`   Password: ${generatedPassword}`);
  console.log(' Sign in and change the password under Account.');
  console.log('==========================================================');
}

const backupDir = env.BACKUP_DIR ?? join(ROOT, 'backups');
const backupKeep = Number(env.BACKUP_KEEP ?? 14);

const opensky = new OpenSky(store, secret);
const fr24 = new FR24(store, secret);
const flightSync = new FlightSync(store, opensky, { fr24 });
console.log('Nightly flight sync next at', flightSync.scheduleNightly().toString());

const app = createApp({
  store, mailer: new Mailer(store, secret), opensky, fr24, flightSync, sessions: new Sessions(secret), throttle: new Throttle(),
  secureCookie: env.COOKIE_SECURE === '1', backupDir, backupKeep,
  publicDir: join(ROOT, 'public'), srcDir: SRC, devReload: env.DEV_RELOAD === '1',
});

serve({ fetch: app.fetch, port: PORT, hostname: '0.0.0.0' }, (i) => console.log(`FlightLogger listening on :${i.port}`));

if (env.BACKUP_DIR) {
  const hours = Number(env.BACKUP_INTERVAL_HOURS ?? 24);
  const run = () => { try { console.log('Backup written to', runBackup(store, backupDir, backupKeep)); } catch (e) { console.error('Backup failed:', e); } };
  setTimeout(run, 5000).unref();
  setInterval(run, hours * 3600000).unref();
}
const stop = () => { store.close(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
