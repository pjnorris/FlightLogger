import { randomUUID } from 'node:crypto';
import { localTimesToUtc, parsePence, parseTenths, type Flight } from '../src/calc.ts';

/*
 * Invented flights for the tests (not anyone's real log). Rate 180.00 an hour, landing fee 24.00, home EGLK.
 * Times are UK local (BST), as typed into a sheet; they are stored as UTC.
 * Row 3 is underpaid (owes 12.00) and row 4 clears it; row 5 starts on a typed tacho (someone else flew in between);
 * row 6 is unpaid (owes 180.00) and row 7 clears it.
 */
const CSV = `date,from,to,off,on,takeoff,landing,start,end,landing_fee,paid_on,transferred
2026-04-04,EGLK,EGTF,10:05,10:40,10:12,10:35,1200.0,1200.6,0,2026-04-05,108.00
2026-04-04,EGTF,EGTF,10:50,11:55,10:58,11:50,1200.6,1201.5,0,2026-04-05,162.00
2026-04-04,EGTF,EGLK,12:20,12:58,12:26,12:52,1201.5,1202.1,1,2026-04-05,120.00
2026-04-18,EGLK,EGLK,09:00,10:20,09:10,10:15,1202.1,1203.3,1,2026-04-18,252.00
2026-05-02,EGKA,EGLK,14:00,14:45,14:08,14:40,1205.0,1205.7,1,2026-05-02,150.00
2026-05-16,EGLK,EGBJ,08:30,09:40,08:38,09:35,1210.2,1211.2,0,,
2026-05-16,EGBJ,EGLK,11:30,12:35,11:36,12:30,1211.2,1212.1,1,2026-05-16,366.00
2026-06-06,EGLK,EGLK,16:00,17:30,16:05,17:25,1215.0,1216.4,1,2026-06-06,276.00
`;

/** A fresh copy of the sample flights. */
export function sampleFlights(): Flight[] {
  return CSV.trim().split('\n').slice(1).map((line) => {
    const c = line.split(',');
    const t = localTimesToUtc({ date: c[0]!, off: c[3]!, on: c[4]!, takeoff: c[5]!, land: c[6]! });
    return {
      id: randomUUID(),
      date: t.date, from: c[1]!, to: c[2]!,
      off: t.off, on: t.on, takeoff: t.takeoff, land: t.land,
      tachoStart: parseTenths(c[7]), tachoEnd: parseTenths(c[8]),
      landings: Number(c[9]) || 0, paidOn: c[10] ?? '', paidPence: parsePence(c[11]),
    };
  });
}
