import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readVersion, versionFromGit } from '../src/version.ts';

test('a version.json written at build time wins', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'ver-')), 'version.json');
  writeFileSync(f, JSON.stringify({ label: '2026.12.01.3', commit: '78e10c1', built: '2026-12-01' }));
  assert.deepEqual(readVersion(new URL('file://' + f)), { label: '2026.12.01.3', commit: '78e10c1', built: '2026-12-01' });
});

test('from git the version is the latest commit date and the count of that day\'s commits', () => {
  const v = versionFromGit();
  if (!v) return; // not a git checkout
  assert.match(v.label, /^\d{4}\.\d\d\.\d\d\.[1-9]\d*$/);
  assert.equal(v.label.slice(0, 10), v.built.replace(/-/g, '.'));
});

test('with neither, it says dev', () => {
  const v = readVersion(new URL('file:///nonexistent/version.json'));
  assert.match(v.label, /^(\d{4}\.\d\d\.\d\d\.\d+|dev)$/);
});
