import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localTimesToUtc, londonToUtc, utcToLocal } from '../src/calc.ts';
import { Store, UTC_TIMES_VERSION, convertFlightTimesToUtc } from '../src/db.ts';
import { importFlights } from '../src/importer.ts';
import { exportCsv } from '../src/csv.ts';

test('UK local time to UTC, summer and winter, across clock changes', () => {
  assert.equal(londonToUtc('2026-06-07', '11:16'), '2026-06-07 10:16'); // BST
  assert.equal(londonToUtc('2026-12-02', '11:16'), '2026-12-02 11:16'); // GMT
  assert.equal(londonToUtc('2026-03-29', '02:30'), '2026-03-29 01:30'); // just after the clocks went forward
  assert.equal(londonToUtc('2026-03-29', '00:30'), '2026-03-29 00:30'); // still GMT
  assert.equal(londonToUtc('2026-10-25', '00:30'), '2026-10-24 23:30'); // still BST, so the day before in UTC
  assert.equal(londonToUtc('2026-10-25', '02:30'), '2026-10-25 02:30'); // GMT again
});

test('UTC to UK local time, with the zone and the day it falls on', () => {
  assert.deepEqual(utcToLocal('2026-06-07', '10:16'), { time: '11:16', zone: 'BST', dayShift: 0 });
  assert.deepEqual(utcToLocal('2026-12-02', '10:16'), { time: '10:16', zone: 'GMT', dayShift: 0 });
  assert.deepEqual(utcToLocal('2026-06-07', '23:30'), { time: '00:30', zone: 'BST', dayShift: 1 }); // next day on UK clocks
  assert.deepEqual(utcToLocal('2026-03-29', '00:59'), { time: '00:59', zone: 'GMT', dayShift: 0 });
  assert.deepEqual(utcToLocal('2026-03-29', '01:00'), { time: '02:00', zone: 'BST', dayShift: 0 }); // the changeover
});

test('a local flight becomes UTC: the date moves back when 00:30 BST is the evening before, and midnight is handled', () => {
  const a = localTimesToUtc({ date: '2026-06-07', off: '11:16', takeoff: '11:23', land: '11:45', on: '11:47' });
  assert.deepEqual(a, { date: '2026-06-07', off: '10:16', takeoff: '10:23', land: '10:45', on: '10:47' });
  const b = localTimesToUtc({ date: '2026-06-07', off: '00:30', takeoff: '00:40', land: '01:20', on: '01:30' });
  assert.deepEqual(b, { date: '2026-06-06', off: '23:30', takeoff: '23:40', land: '00:20', on: '00:30' });
  const c = localTimesToUtc({ date: '2026-06-07', off: '23:30', takeoff: '23:40', land: '00:10', on: '00:20' });
  assert.deepEqual(c, { date: '2026-06-07', off: '22:30', takeoff: '22:40', land: '23:10', on: '23:20' });
  assert.deepEqual(localTimesToUtc({ date: '2026-06-07', off: '', takeoff: '', land: '', on: '' }), { date: '2026-06-07', off: '', takeoff: '', land: '', on: '' });
});

const seedLocal = (db: DatabaseSync) => {
  const ins = db.prepare("INSERT INTO flights (id, date, from_icao, to_icao, off_blocks, on_blocks, take_off, landing, tacho_start_t10, tacho_end_t10, landing_fee_applies, paid_on, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,'','x','x')");
  ins.run('a', '2026-06-07', 'EGLK', 'EGHO', '11:16', '11:47', '11:23', '11:45', 100, 105);
  ins.run('b', '2026-06-07', 'EGLK', 'EGLK', '00:30', '01:30', '00:40', '01:20', 105, 110);
  ins.run('c', '2026-06-08', 'EGLK', 'EGLK', '', '', '', '', 110, 111);
};

test('the migration converts saved local times to UTC', () => {
  const store = new Store(':memory:');
  seedLocal(store.db);
  convertFlightTimesToUtc(store.db);
  const f = Object.fromEntries(store.listFlights().map((x) => [x.id, x]));
  assert.deepEqual([f.a!.date, f.a!.off, f.a!.takeoff, f.a!.land, f.a!.on], ['2026-06-07', '10:16', '10:23', '10:45', '10:47']);
  assert.deepEqual([f.b!.date, f.b!.off, f.b!.land, f.b!.on], ['2026-06-06', '23:30', '00:20', '00:30']);
  assert.deepEqual([f.c!.date, f.c!.off], ['2026-06-08', '']);
});

test('restoring a backup made before UTC converts its flights; a current one is left alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fl-'));
  const old = join(dir, 'old.db'), cur = join(dir, 'cur.db');
  const src = new Store(':memory:');
  seedLocal(src.db);
  src.backupTo(old); src.backupTo(cur);
  const bk = new DatabaseSync(old);
  bk.prepare('DELETE FROM schema_migrations WHERE version >= ?').run(UTC_TIMES_VERSION); // as if made by an older version
  bk.close();
  const a = new Store(':memory:');
  a.restoreFrom(old);
  assert.equal(a.listFlights().find((x) => x.id === 'a')!.off, '10:16');
  const b = new Store(':memory:');
  b.restoreFrom(cur);
  assert.equal(b.listFlights().find((x) => x.id === 'a')!.off, '11:16', 'already UTC, so not converted again');
});

test('CSV import takes the times in the file as UTC, with or without the Times column', () => {
  const plain = 'date,from,to,off,on,takeoff,landing,start,end\n2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,\n';
  const r = importFlights(plain).rows[0]!.flight!;
  assert.deepEqual([r.date, r.off, r.takeoff, r.land, r.on], ['2026-06-07', '11:16', '11:23', '11:45', '11:47']);
  const own = 'date,from,to,off,on,takeoff,landing,start,end,times\n2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,\n';
  const u = importFlights(own).rows[0]!.flight!;
  assert.deepEqual([u.date, u.off, u.takeoff, u.land, u.on], ['2026-06-07', '10:16', '10:23', '10:45', '10:47']);
});

test('the export marks its times as UTC and round-trips through the import', () => {
  const f = { id: 'x', date: '2026-06-07', from: 'EGLK', to: 'EGHO', off: '10:16', on: '10:47', takeoff: '10:23', land: '10:45', tachoStart: 12981, tachoEnd: 12986, landings: 0, paidOn: '', paidPence: null, planeId: 'p', userId: 'u', dayLandings: 2, nightLandings: 1, capacity: 'dualReceived' };
  const csv = exportCsv([f], { ratePence: 18000, landingPence: 2400, home: 'EGLK' }, { plane: () => 'G-ABCD', user: () => 'Pat' });
  const back = importFlights(csv).rows[0]!.flight!;
  assert.deepEqual([back.date, back.off, back.on, back.takeoff, back.land], ['2026-06-07', '10:16', '10:47', '10:23', '10:45']);
  assert.deepEqual([back.dayTakeoffs, back.dayLandings, back.nightTakeoffs, back.nightLandings], [1, 2, 0, 1]);
  assert.match(csv, /Dual received/);
  assert.equal(back.capacity, 'dualReceived');
  const base = 'Date,From,To,Off Blocks,On Blocks,Start,End,Flight type\n2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,';
  for (const [v, k] of [['Dual Rcvd', 'dualReceived'], ['instructing', 'dualGiven'], ['SIC', 'sic'], ['P1US', 'p1us'], ['PIC', 'pic'], ['', 'pic'], ['whatever', 'pic']]) assert.equal(importFlights(base + v).rows[0]!.flight!.capacity, k, v);
  assert.equal('capacity' in importFlights('Date,From,To,Off Blocks,On Blocks,Start,End\n2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,').rows[0]!.flight!, false);
});

import { nightMinutes, sunTimes } from '../src/calc.ts';
test('sunset at Blackbushe on midsummer day is about 20:20 UTC, midwinter about 15:50', () => {
  const s = sunTimes('2026-06-21', 51.324, -0.847) as { rise: number; set: number };
  assert.ok(s.set > 20 * 60 + 12 && s.set < 20 * 60 + 28, String(s.set));
  const w = sunTimes('2026-12-21', 51.324, -0.847) as { rise: number; set: number };
  assert.ok(w.set > 15 * 60 + 45 && w.set < 15 * 60 + 58, String(w.set));
});
test('night minutes: after sunset + 30, before sunrise - 30, and none by day or at an unknown airfield', () => {
  const pos = { EGLK: [51.324, -0.847] as [number, number] };
  // December: sunset ~15:52, so night starts ~16:22
  assert.equal(nightMinutes({ date: '2026-12-21', to: 'EGLK', off: '10:00', on: '11:00' }, pos), 0);
  const n = nightMinutes({ date: '2026-12-21', to: 'EGLK', off: '15:30', on: '17:00' }, pos)!;
  assert.ok(n > 28 && n < 40, String(n));
  assert.equal(nightMinutes({ date: '2026-12-21', to: 'EGLK', off: '20:00', on: '21:00' }, pos), 60);
  assert.equal(nightMinutes({ date: '2026-12-21', to: 'EGLK', off: '23:00', on: '01:00' }, pos), 120); // across midnight
  const early = nightMinutes({ date: '2026-12-21', to: 'EGLK', off: '06:30', on: '08:00' }, pos)!; // sunrise ~08:05, night ends ~07:35
  assert.ok(early > 60 && early < 70, String(early));
  assert.equal(nightMinutes({ date: '2026-12-21', to: 'XXXX', off: '20:00', on: '21:00' }, pos), null);
  assert.equal(nightMinutes({ date: '2026-12-21', to: 'EGLK', off: '', on: '' }, pos), null);
});
