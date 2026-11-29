import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from './db.ts';

/** Write a timestamped copy of the database and keep only the newest `keep` copies. */
export function runBackup(store: Store, dir: string, keep: number, label = ''): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  const base = `flightlogger-${stamp}${label ? '-' + label : ''}`;
  let file = join(dir, `${base}.db`);
  for (let n = 2; existsSync(file); n++) file = join(dir, `${base}-${n}.db`); // two in the same second
  store.backupTo(file);
  const all = readdirSync(dir).filter((f) => /^flightlogger-.*\.db$/.test(f)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - keep))) rmSync(join(dir, old));
  return file;
}
