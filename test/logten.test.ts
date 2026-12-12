import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logtenEntity, logtenHash, logtenLinks, logtenSkip } from '../src/logten.ts';
import type { Flight } from '../src/calc.ts';

const flight = (o: Partial<Flight> = {}): Flight => ({
  id: 'abc', date: '2026-06-20', from: 'EGLK', to: 'EGHO', off: '10:06', on: '10:37', takeoff: '10:13', land: '10:35',
  tachoStart: 12981, tachoEnd: 12986, landings: 0, paidOn: '', paidPence: null, ...o,
});

test('a flight maps to LogTen fields: Out/Off/On/In, times, counts, aircraft and remarks', () => {
  const e = logtenEntity(flight({ passengers: 1 }), { registration: 'G-ABCD', typeCode: 'P28A', aircraftClass: 'Single-Engine Land', aircraftMake: 'PIPER AIRCRAFT CORP. (USA)', aircraftModel: 'PA-28RT Arrow 4' });
  assert.equal(e.entity_name, 'Flight');
  assert.equal(e.flight_key, 'flightlog:abc');
  assert.equal(e.flight_flightDate, '2026-06-20');
  assert.equal(e.flight_from, 'EGLK'); assert.equal(e.flight_to, 'EGHO');
  assert.equal(e.flight_actualDepartureTime, '2026-06-20 10:06'); // Out = off blocks
  assert.equal(e.flight_takeoffTime, '2026-06-20 10:13'); // Off = take off
  assert.equal(e.flight_landingTime, '2026-06-20 10:35'); // On = landing
  assert.equal(e.flight_actualArrivalTime, '2026-06-20 10:37'); // In = on blocks
  assert.equal(e.flight_totalTime, '0:31'); assert.equal(e.flight_pic, '0:31'); assert.equal(e.flight_duration, '0:22');
  assert.equal(e.flight_selectedAircraftClass, 'Single-Engine Land');
  assert.equal(e.flight_selectedMake, 'PIPER AIRCRAFT CORP. (USA)'); assert.equal(e.flight_selectedModel, 'PA-28RT Arrow 4');
  assert.equal(e.flight_tachStart, 1298.1); assert.equal(e.flight_tachStop, 1298.6);
  assert.equal(e.flight_selectedAircraftID, 'G-ABCD'); assert.equal(e.flight_selectedAircraftType, 'P28A');
  assert.equal(e.flight_paxCount, 1);
  assert.equal(e.flight_remarks, 'Imported from Flight Log');
  assert.deepEqual([e.flight_dayTakeoffs, e.flight_dayLandings, e.flight_nightTakeoffs, e.flight_nightLandings], [1, 1, 0, 0]);
});

test('day and night counts are sent as recorded, including zeros', () => {
  const e = logtenEntity(flight({ dayTakeoffs: 0, dayLandings: 1, nightTakeoffs: 1, nightLandings: 2 }), null);
  assert.deepEqual([e.flight_dayTakeoffs, e.flight_dayLandings, e.flight_nightTakeoffs, e.flight_nightLandings], [0, 1, 1, 2]);
  assert.ok(!('flight_selectedAircraftID' in e) && !('flight_paxCount' in e));
});

test('a flight that crosses UTC midnight moves later times to the next day; missing times are left out', () => {
  const e = logtenEntity(flight({ off: '22:30', takeoff: '22:40', land: '23:10', on: '23:20' }), null);
  assert.equal(e.flight_actualDepartureTime, '2026-06-20 22:30');
  assert.equal(e.flight_takeoffTime, '2026-06-20 22:40');
  assert.equal(e.flight_landingTime, '2026-06-20 23:10');
  assert.equal(e.flight_actualArrivalTime, '2026-06-20 23:20');
  // Recorded in UTC, so a flight that crosses UTC midnight moves its later times to the next day, and the times are sent as they are.
  const late = logtenEntity(flight({ off: '23:30', takeoff: '23:40', land: '00:10', on: '00:20' }), null);
  assert.equal(late.flight_actualDepartureTime, '2026-06-20 23:30');
  assert.equal(late.flight_landingTime, '2026-06-21 00:10');
  assert.equal(late.flight_actualArrivalTime, '2026-06-21 00:20');
  assert.equal(e.flight_totalTime, '0:50');
  const none = logtenEntity(flight({ off: '', on: '', takeoff: '', land: '' }), null);
  for (const k of ['flight_actualDepartureTime', 'flight_takeoffTime', 'flight_landingTime', 'flight_actualArrivalTime', 'flight_totalTime', 'flight_duration']) assert.ok(!(k in none), k);
});

test('the fingerprint changes when anything sent changes, and not otherwise', () => {
  const a = logtenHash(logtenEntity(flight(), null));
  assert.equal(a, logtenHash(logtenEntity(flight({ notes: 'not sent to LogTen', paidPence: 5 }), null)));
  assert.notEqual(a, logtenHash(logtenEntity(flight({ land: '10:46' }), null)));
  assert.notEqual(a, logtenHash(logtenEntity(flight({ nightLandings: 1 }), null)));
});

test('links hold at most five flights, and the package decodes back to the same flights', () => {
  const es = Array.from({ length: 7 }, (_, i) => logtenEntity(flight({ id: 'f' + i }), { registration: 'G-ABCD' }));
  const links = logtenLinks(es);
  assert.deepEqual(links.map((l) => l.count), [5, 2]);
  for (const l of links) assert.match(l.url, /^logten:\/\/v2\/addEntities\?package=/);
  const pkg = JSON.parse(decodeURIComponent(links[1]!.url.split('package=')[1]!));
  assert.deepEqual(pkg.entities.map((x: any) => x.flight_key), ['flightlog:f5', 'flightlog:f6']);
  assert.equal(pkg.metadata.timesAreZulu, true);
  assert.equal(pkg.metadata.application, 'Flight Log');
});

test('maintenance flights are not sent', () => {
  assert.match(logtenSkip(flight({ kind: 'maintenance' })), /Maintenance/);
  assert.equal(logtenSkip(flight()), '');
});

import { LOGBOOK_COLUMNS, logbookCsv } from '../src/logbook.ts';
test('the logbook CSV has the UK / EASA columns, UTC times, block time as total and PIC time, and SELF as PIC', () => {
  const plane = { registration: 'G-ABCD', description: 'PIPER PA-28RT-201' };
  const csv = logbookCsv([flight({ date: '2026-06-20', off: '10:06', on: '10:37', nightLandings: 1, notes: 'Local, "circuits"' })], () => plane, null);
  const [head, row] = csv.trim().split('\r\n');
  assert.equal(head, LOGBOOK_COLUMNS.join(','));
  const c = row!.split(',');
  assert.equal(c[0], '20/06/2026');
  assert.equal(c[2], '10:06');
  assert.equal(c[4], '10:37');
  assert.equal(c[5], 'PIPER PA-28RT-201');
  assert.equal(c[6], 'G-ABCD');
  assert.equal(c[7], '00:31'); // single-pilot SE
  assert.equal(c[10], '00:31'); // total
  assert.equal(c[11], 'SELF');
  assert.equal(c[13], '1'); // night landings
  assert.equal(c[16], '00:31'); // PIC time
  assert.ok(row!.endsWith('"Local, ""circuits"""'));
});

import { DEFAULT_MAPPING, LOGTEN_FIELDS, SOURCES, cleanMapping } from '../src/logtenFields.ts';
test('the default LogTen mapping is valid, and a changed mapping changes what is sent', () => {
  const clean = cleanMapping(DEFAULT_MAPPING);
  assert.equal(clean.flight_selectedCrewCustom1, 'pax1');
  assert.ok(LOGTEN_FIELDS.every((f) => f.key in clean));
  const f = flight({ crew: ['Ann', '', '', 'Bob'], notes: 'circuits' });
  const dflt = logtenEntity(f, { registration: 'G-ABCD' }, 'Paul');
  assert.equal(dflt.flight_remarks, 'Imported from Flight Log');
  assert.equal(dflt.flight_selectedCrewPIC, 'Bob');
  const mine = logtenEntity(f, { registration: 'G-ABCD' }, 'Paul', null, { ...clean, flight_remarks: 'notes', flight_pic: '', flight_selectedCrewPIC: 'pax1' });
  assert.equal(mine.flight_remarks, 'circuits');
  assert.equal(mine.flight_pic, undefined);
  assert.equal(mine.flight_selectedCrewPIC, 'Ann');
});
test('a mapping must use known fields and data of a fitting kind', () => {
  assert.throws(() => cleanMapping({ flight_flightDate: 'nonsense' }), /Unknown data/);
  assert.throws(() => cleanMapping({ flight_tachStart: 'offBlocks' }), /does not fit/);
  assert.throws(() => cleanMapping([]), /not valid/);
  assert.ok(SOURCES.length > 20);
});
test('the flight type decides which LogTen time field holds the flight time', () => {
  const at = (capacity?: string) => logtenEntity(flight({ capacity }), { registration: 'G-ABCD' });
  assert.equal(at().flight_pic, '0:31');
  assert.equal(at('dualReceived').flight_dualReceived, '0:31'); assert.equal(at('dualReceived').flight_pic, undefined);
  assert.equal(at('dualGiven').flight_dualGiven, '0:31'); assert.equal(at('dualGiven').flight_pic, '0:31');
  assert.equal(at('sic').flight_sic, '0:31'); assert.equal(at('sic').flight_pic, undefined);
  assert.equal(at('p1us').flight_p1us, '0:31');
  assert.equal(at('dualReceived').flight_totalTime, '0:31');
});
