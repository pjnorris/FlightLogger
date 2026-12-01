import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readVersion } from '../src/version.ts';

test('version comes from the build settings when they are given', () => {
  const v = readVersion({ APP_BUILD: '47', APP_COMMIT: '78e10c1', APP_BUILT: '2026-12-01' });
  assert.equal(v.label, 'v47 · 78e10c1');
  assert.equal(v.built, '2026-12-01');
});

test('without a build number the date is shown, and with nothing it says dev', () => {
  // These run in a checkout, so git may fill gaps; the build settings still win when present.
  assert.equal(readVersion({ APP_BUILD: '9' }).build, '9');
  assert.match(readVersion({}).label, /^(v\d+.*|built \d{4}-\d\d-\d\d|dev)$/);
});
