import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { localTimesToUtc, parsePence, parseTenths, type Flight } from './calc.ts';

/** Parse the seed CSV (header row, no quoted fields) into flights. The file holds UK local times; they are stored as UTC. */
export function parseSeedCsv(text: string): Flight[] {
  const lines = text.trim().split(/\r?\n/).slice(1);
  return lines.map((line) => {
    const c = line.split(',');
    const t = localTimesToUtc({ date: c[0] ?? '', off: c[3] ?? '', on: c[4] ?? '', takeoff: c[5] ?? '', land: c[6] ?? '' });
    return {
      id: randomUUID(),
      date: t.date, from: c[1] ?? '', to: c[2] ?? '',
      off: t.off, on: t.on, takeoff: t.takeoff, land: t.land,
      tachoStart: parseTenths(c[7]), tachoEnd: parseTenths(c[8]),
      landings: Number(c[9]) || 0, paidOn: c[10] ?? '', paidPence: parsePence(c[11]),
    };
  });
}

export function loadSeed(path: string): Flight[] {
  return parseSeedCsv(readFileSync(path, 'utf8'));
}
