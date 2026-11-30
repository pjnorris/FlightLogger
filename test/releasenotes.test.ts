import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RELEASE_NOTES } from '../public/js/release-notes.js';

test('release notes: one entry per day, newest first, each with real dates and text', () => {
  assert.ok(RELEASE_NOTES.length > 0);
  const dates = RELEASE_NOTES.map((d: any) => d.date);
  for (const d of dates) assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(new Set(dates).size, dates.length, 'a day appears twice');
  assert.deepEqual([...dates].sort().reverse(), dates, 'not newest first');
  for (const day of RELEASE_NOTES as any[]) {
    assert.ok((day.new?.length ?? 0) + (day.fixed?.length ?? 0) > 0, day.date + ' is empty');
    for (const t of [...(day.new ?? []), ...(day.fixed ?? []), ...(day.todo ?? [])]) assert.equal(typeof t === 'string' && t.trim().length > 0, true);
  }
});
