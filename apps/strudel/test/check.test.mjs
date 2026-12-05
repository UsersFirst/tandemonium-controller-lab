import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { noteToMidi, compare, strudelLink, events } from '../lib/check.mjs';
import { evaluate } from '../lib/node.mjs';

test('noteToMidi matches Strudel', async () => {
  const core = await import('@strudel/core');
  for (const n of ['c', 'C3', 'eb4', 'f#2', 'bb', 'cs5', 'a0', 'g-1', 'b7']) {
    assert.equal(noteToMidi(n), core.noteToMidi(n), n);
  }
});

test('strudelLink matches Strudel code2hash', async () => {
  const core = await import('@strudel/core');
  for (const code of ['s("bd")', 'note("c e g")\n// ünïcode ✓']) {
    assert.equal(strudelLink(code), `https://strudel.cc/#${core.code2hash(code)}`);
  }
});

test('compare reports missing and extra events', async () => {
  const keys = ['s'];
  const want = events(await evaluate('s("bd hh sd hh")'), { cycles: 1, keys });
  const got = events(await evaluate('s("bd hh hh")'), { cycles: 1, keys });
  const r = compare(want, got);
  assert.equal(r.ok, false);
  assert.equal(r.missing.length, 4);
  assert.equal(r.extra.length, 3);
  assert.equal(compare(want, want).ok, true);
});

test('note spellings compare equal', async () => {
  const keys = ['note'];
  const a = events(await evaluate('note("c3 e3")'), { cycles: 1, keys });
  const b = events(await evaluate('note("48 52")'), { cycles: 1, keys });
  assert.equal(compare(a, b).ok, true);
});

test('every day lists its parts and the calendar index is current', () => {
  const index = JSON.parse(fs.readFileSync(new URL('../days/index.json', import.meta.url)));
  const dirs = fs.readdirSync(new URL('../days/', import.meta.url)).filter((d) => /^day\d\d$/.test(d));
  assert.deepEqual(index.map((d) => d.day), dirs.map((d) => Number(d.slice(3))));
});
