// The games hub (play.housetandem.com): what its build publishes, the game list, and moving
// between tiles with arrows, a D-pad or a TV remote.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { GAMES } from '../play/site/games.js';
import { nextTile, keyAction, padActions } from '../play/site/nav.js';

const require = createRequire(import.meta.url);
const { build } = require('../scripts/build-play.js');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'play-hub-'));

test('the build publishes the hub, its icons and headers, nothing else', () => {
  const { files } = build({ out: temp() });
  assert.deepEqual(files, [
    '_headers', 'app.js', 'brand/apple-touch-icon.png', 'brand/favicon-64.png', 'brand/favicon.svg',
    'brand/housetandem-controller.svg', 'games.js', 'hub.css', 'index.html', 'nav.js',
  ]);
});

test('production is indexed; staging is not', () => {
  const prod = build({ out: temp() });
  assert.doesNotMatch(fs.readFileSync(path.join(prod.out, '_headers'), 'utf8'), /noindex/);
  const staging = build({ env: 'staging', out: temp() });
  assert.match(fs.readFileSync(path.join(staging.out, '_headers'), 'utf8'), /X-Robots-Tag: noindex/);
  assert.ok(staging.files.includes('robots.txt'));
});

test('the build stamps the commit', () => {
  const { out } = build({ out: temp(), sha: 'abcdef1234567', pr: 7 });
  assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /PR #7 &middot; .*v\.abcdef1/);
});

test('the hub lists its games and leaves out Tandemonium and SandHands', () => {
  const ids = GAMES.map((g) => g.id);
  assert.deepEqual(ids, ['dice', 'roulette', 'coins', 'wheel', 'timber', 'blade', 'strudel']);
  assert.equal(new Set(ids).size, ids.length);
  for (const g of GAMES) {
    assert.match(g.url, /^https:\/\/[a-z]+\.housetandem\.com\//, g.id);
    assert.doesNotMatch(g.url + g.name, /tandemonium\.housetandem|sandhands/i, g.id);
    assert.ok(g.name && g.blurb && g.plays.length, g.id);
  }
});

test('arrows move within a 3-column grid', () => {
  // 3 columns, 7 tiles: rows [0 1 2] [3 4 5] [6]
  const rects = Array.from({ length: 7 }, (_, i) => ({ x: (i % 3) * 110, y: Math.floor(i / 3) * 110, w: 100, h: 100 }));
  assert.equal(nextTile(rects, 0, 'right'), 1);
  assert.equal(nextTile(rects, 1, 'down'), 4);
  assert.equal(nextTile(rects, 4, 'left'), 3);
  assert.equal(nextTile(rects, 3, 'up'), 0);
  assert.equal(nextTile(rects, 2, 'right'), 2, 'stays at the edge');
  assert.equal(nextTile(rects, 0, 'up'), 0, 'stays at the top');
  assert.equal(nextTile(rects, 5, 'down'), 6, 'down from the last column reaches the lone tile');
  assert.equal(nextTile(rects, 6, 'up'), 3);
});

test('keys and gamepads map to hub actions', () => {
  assert.equal(keyAction('ArrowLeft'), 'left');
  assert.equal(keyAction('Enter'), 'ok');
  assert.equal(keyAction('Escape'), 'back');
  assert.equal(keyAction('a'), null);
  const pad = (pressed = [], axes = [0, 0]) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })), axes });
  let r = padActions(pad([15]), new Set());
  assert.deepEqual(r.pressed, ['right']);
  r = padActions(pad([15]), r.held);
  assert.deepEqual(r.pressed, [], 'holding does not repeat');
  assert.deepEqual(padActions(pad([], [0, 0.9]), new Set()).pressed, ['down']);
  assert.deepEqual(padActions(pad([0]), new Set()).pressed, ['ok']);
});
