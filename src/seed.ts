import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './db.ts';
import { ensureAdmin } from './bootstrap.ts';
import { loadSeed } from './seedData.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const store = new Store(process.env.DB_PATH ?? join(ROOT, 'data', 'flightlogger.db'));
if (store.count() > 0 && process.argv[2] !== '--force') {
  console.log('Database already has flights. Use --force to add the seed rows anyway.');
} else {
  const { admin } = ensureAdmin(store, process.env);
  const plane = store.listPlanes()[0]!;
  const flights = loadSeed(join(ROOT, 'seed', 'seed.csv')).map((f) => ({ ...f, planeId: plane.id, userId: admin.id }));
  store.tx(() => flights.forEach((f) => store.insertFlight(f)));
  console.log(`Seeded ${flights.length} flights for ${plane.registration}, pilot ${admin.name}.`);
}
store.close();
