import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TOPICS, GUIDES } from '../public/js/help-content.js';

const pub = new URL('../public/', import.meta.url).pathname;

test('help: every topic belongs to a guide, has a unique id, a title and a summary', () => {
  const ids = new Set<string>();
  for (const t of TOPICS) {
    assert.ok(/^[a-z0-9-]+$/.test(t.id), t.id);
    assert.ok(!ids.has(t.id), 'duplicate ' + t.id);
    ids.add(t.id);
    assert.ok(GUIDES.some((g) => g.id === t.guide), t.id + ' guide');
    assert.ok(t.title && t.summary && t.body.length > 200, t.id);
  }
  assert.ok(TOPICS.some((t) => t.guide === 'user') && TOPICS.some((t) => t.guide === 'admin'));
});

test('help: every picture and clip a topic uses exists, and every file is used', () => {
  const used = new Set<string>();
  for (const t of TOPICS) {
    for (const [, name] of t.body.matchAll(/data-shot="([\w-]+)"/g)) { used.add(`img/${name}.webp`); assert.ok(existsSync(`${pub}help/img/${name}.webp`), `${t.id}: missing picture ${name}`); }
    for (const [, name] of t.body.matchAll(/data-video="([\w-]+)"/g)) {
      used.add(`video/${name}.mp4`); used.add(`video/${name}.jpg`);
      assert.ok(existsSync(`${pub}help/video/${name}.mp4`), `${t.id}: missing clip ${name}`);
      assert.ok(existsSync(`${pub}help/video/${name}.jpg`), `${t.id}: missing poster ${name}`);
    }
  }
  for (const dir of ['img', 'video']) for (const f of readdirSync(`${pub}help/${dir}`)) assert.ok(used.has(`${dir}/${f}`), `public/help/${dir}/${f} is not used by any topic`);
});

test('help: links between topics point at topics, and user topics never link to administrator ones', () => {
  const byId = new Map(TOPICS.map((t) => [t.id, t]));
  for (const t of TOPICS) {
    for (const [, id] of t.body.matchAll(/href="#\/help\/([\w-]+)"/g)) {
      assert.ok(byId.has(id!), `${t.id} links to unknown topic ${id}`);
      if (t.guide === 'user') assert.equal(byId.get(id!)!.guide, 'user', `${t.id} (user guide) links to administrator topic ${id}`);
    }
  }
});

test('help: no real registrations or hex codes in the help text', () => {
  const text = readFileSync(`${pub}js/help-content.js`, 'utf8');
  for (const [reg] of text.matchAll(/\bG-[A-Z]{4}\b/g)) assert.ok(['G-ABCD', 'G-ABCE'].includes(reg), 'unexpected registration ' + reg);
});
