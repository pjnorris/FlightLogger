import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './db.ts';
import { runBackup } from './backup.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const store = new Store(process.env.DB_PATH ?? join(ROOT, 'data', 'flightlogger.db'));
console.log('Backup written to', runBackup(store, process.env.BACKUP_DIR ?? join(ROOT, 'backups'), Number(process.env.BACKUP_KEEP ?? 14)));
store.close();
