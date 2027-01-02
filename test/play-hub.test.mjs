// The games hub (play.housetandem.com): what its build publishes, the game list, and moving
// between tiles with arrows, a D-pad or a TV remote.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { GAMES, PARTY_GAMES, CARNIVAL, FULL_GAMES } from '../play/site/games.js';
import { nextTile, keyAction, padActions } from '../play/site/nav.js';
import {
  handoffFragment, parseHandoff, withHandoff, takeHandoff, backToGamesUrl, hubPhoneUrl, isAllowedPhoneUrl,
  hubFromReferrer, sendPhonesTo, PLAY_HUB,
} from '../play/site/handoff.js';
import { nearestInDirection, focusLabel } from '../play/site/tv-focus.js';
import { parsePhoneMsg, loadRoom, socketUrl, PHONE_NUMBERS, COLORS } from '../play/site/hub-net.js';

const require = createRequire(import.meta.url);
const { build } = require('../scripts/build-play.js');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'play-hub-'));

test('the build publishes the hub, its icons and headers, nothing else', () => {
  const { files } = build({ out: temp() });
  assert.deepEqual(files, [
    '_headers', 'app.js', 'brand/apple-touch-icon.png', 'brand/favicon-64.png', 'brand/favicon.svg',
    'brand/housetandem-mark.svg', 'games.js', 'handoff.js', 'hub-net.js', 'hub.css', 'icons.js',
    ...['mabry', 'robo-pete', 'tandemonium', 'timber', 'tsuki', 'victoria', 'winston'].map((n) => `images/${n}.jpg`), 'index.html',
    'js/ht-analytics.js', 'js/ht-config.js', 'js/vendor/posthog-array.js', 'nav.js',
    'phone.css', 'phone.html', 'phone.js', 'tv-focus.js', 'vendor/qrcode-generator.js',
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

test('the security policy lets the hub reach only itself, the phone-pad relay and the analytics proxy', () => {
  const { out } = build({ out: temp() });
  const h = fs.readFileSync(path.join(out, '_headers'), 'utf8');
  assert.match(h, /connect-src 'self' wss:\/\/tandemonium-remote\.housetandem\.com https:\/\/e\.housetandem\.com;/);
  assert.match(h, /script-src 'self';/);
});

test('the hub lists Tandem TV Party, Tandem Carnival and the full games', () => {
  const ids = (xs) => xs.map((g) => g.id);
  assert.deepEqual(ids(PARTY_GAMES), ['party-who', 'party-know', 'party-sketch', 'party-duh']);
  assert.deepEqual(ids(CARNIVAL), ['dice', 'roulette', 'coins', 'blade']);
  assert.deepEqual(FULL_GAMES.map((g) => [g.id, g.soon || g.action]), [['tandemonium', 'Wishlist on Steam'], ['tsuki', 'Coming soon'], ['timber', 'Coming later']]);
  assert.deepEqual(ids(GAMES), ['party', ...ids(PARTY_GAMES), 'workshop', ...ids(CARNIVAL), 'tandemonium']);
  assert.deepEqual(ids(GAMES.filter((g) => g.handoff)), ['party', ...ids(PARTY_GAMES), ...ids(CARNIVAL)], 'all that start here take the phones');
  assert.equal(PHONE_NUMBERS.length, COLORS.length);
  for (const g of GAMES) {
    assert.match(g.url, /^https:\/\/([a-z]+\.housetandem\.com|store\.steampowered\.com)\//, g.id);
    assert.ok(g.name && g.blurb, g.id);
    if (g.qr) assert.equal(new URL(g.qr.url).host, new URL(g.url).host, g.id);
  }
  for (const g of FULL_GAMES) assert.equal(!!g.url, !g.soon, `${g.id}: nothing opens before it is out`);
  for (const g of PARTY_GAMES) assert.match(g.url, /\?src=play&game=(who|know|sketch|duh)$/);
});

test('arrows move within a 3-column grid', () => {
  // 3 columns, 7 tiles: rows [0 1 2] [3 4 5] [6] (any count works)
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

const ROOM = { code: 'ABC234', hostKey: 'a'.repeat(32), shared: 'b'.repeat(32) };

test('a room travels in the fragment and back', () => {
  assert.equal(handoffFragment(ROOM), `play=1.ABC234.${'a'.repeat(32)}.${'b'.repeat(32)}`);
  assert.deepEqual(parseHandoff('#' + handoffFragment(ROOM)), ROOM);
  assert.deepEqual(parseHandoff('#x=1&' + handoffFragment(ROOM)), ROOM, 'among other parts');
  assert.equal(parseHandoff('#play=2.ABC234.' + 'a'.repeat(32) + '.' + 'b'.repeat(32)), null, 'another version');
  assert.equal(parseHandoff('#play=1.abc.' + 'a'.repeat(32) + '.' + 'b'.repeat(32)), null, 'a bad code');
  assert.equal(parseHandoff(''), null);
  const url = withHandoff('https://lab.housetandem.com/overlay/blade#mode=2', ROOM);
  assert.equal(new URL(url).search, '', 'never in the query, which reaches the server');
  assert.deepEqual(parseHandoff(new URL(url).hash), ROOM);
  assert.match(url, /#mode=2&play=1\./);
  assert.throws(() => handoffFragment({ code: 'x' }));
});

test('takeHandoff removes the room from the address bar', () => {
  const calls = [];
  const loc = { hash: '#mode=2&' + handoffFragment(ROOM), pathname: '/overlay/blade', search: '?a=1' };
  const hist = { state: null, replaceState: (...a) => calls.push(a) };
  assert.deepEqual(takeHandoff(loc, hist), ROOM);
  assert.equal(calls[0][2], '/overlay/blade?a=1#mode=2');
  assert.equal(takeHandoff({ hash: '#nothing' }, hist), null);
  assert.equal(calls.length, 1);
});

test('back to the hub: the TV with the room, the phones to the hub phone page', () => {
  assert.deepEqual(parseHandoff(new URL(backToGamesUrl(ROOM)).hash), ROOM);
  assert.ok(backToGamesUrl(ROOM).startsWith(PLAY_HUB));
  const p = new URL(hubPhoneUrl(ROOM, 'https://play-hub-site-staging.pete-872.workers.dev/'));
  assert.equal(p.pathname, '/phone');
  assert.equal(p.searchParams.get('code'), 'ABC234');
  assert.equal(p.hash, '#k=' + 'b'.repeat(32));
});

test('phones go only to House Tandem pages and the hub', () => {
  assert.ok(isAllowedPhoneUrl('https://timber.housetandem.com/phone/#x'));
  assert.ok(isAllowedPhoneUrl('https://lab.housetandem.com/overlay/blade-pad.html?code=A'));
  assert.ok(isAllowedPhoneUrl('https://play-hub-site-staging.pete-872.workers.dev/phone'));
  assert.ok(isAllowedPhoneUrl('http://localhost:5178/phone', 'http://localhost:5178'));
  assert.ok(!isAllowedPhoneUrl('http://timber.housetandem.com/'));
  assert.ok(!isAllowedPhoneUrl('https://housetandem.com.evil.example/'));
  assert.ok(!isAllowedPhoneUrl('https://evil.example/'));
  assert.ok(!isAllowedPhoneUrl('javascript:alert(1)'));
});

test('the hub that opened a game is the one its phones go back to', () => {
  assert.equal(hubFromReferrer('https://play-hub-site-staging.pete-872.workers.dev/'), 'https://play-hub-site-staging.pete-872.workers.dev/');
  assert.equal(hubFromReferrer('https://pr-12-play-hub-site-staging.pete-872.workers.dev/x'), 'https://pr-12-play-hub-site-staging.pete-872.workers.dev/');
  assert.equal(hubFromReferrer('https://play.housetandem.com/'), PLAY_HUB);
  assert.equal(hubFromReferrer('https://evil.example/'), PLAY_HUB);
  assert.equal(hubFromReferrer(''), PLAY_HUB);
});

test('the games keep identical copies of the hub files they use', () => {
  const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const copies = {
    'play/site/handoff.js': ['apps/overlay/src/js/play-handoff.js', 'apps/strudel/web/hub/handoff.js'],
    'play/site/hub-net.js': ['apps/strudel/web/hub/hub-net.js'],
    'play/site/tv-focus.js': ['apps/overlay/src/js/tv-focus.js', 'apps/strudel/web/hub/tv-focus.js'],
  };
  for (const [src, list] of Object.entries(copies)) for (const copy of list) assert.equal(read(copy), read(src), copy);
});

test('TV focus moves to the nearest control in a direction', () => {
  // A row of three buttons over one wide button.
  const rects = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }, { x: 40, y: 0, w: 10, h: 10 }, { x: 0, y: 30, w: 50, h: 10 }];
  assert.equal(nearestInDirection(rects, 0, 'right'), 1);
  assert.equal(nearestInDirection(rects, 1, 'left'), 0);
  assert.equal(nearestInDirection(rects, 2, 'right'), 2, 'nothing further: stay');
  assert.equal(nearestInDirection(rects, 1, 'down'), 3);
  assert.equal(nearestInDirection(rects, 3, 'up'), 1, 'up from the wide button: the one above its centre');
  assert.equal(focusLabel({ getAttribute: () => null, textContent: '  ▶ Play\n mine ' }), '▶ Play mine');
});

test('the hub reads only nav messages from phones', () => {
  assert.deepEqual(parsePhoneMsg({ type: 'nav', a: 'ok' }), { type: 'nav', a: 'ok' });
  assert.equal(parsePhoneMsg({ type: 'nav', a: 'jump' }), null);
  assert.equal(parsePhoneMsg({ type: 'go', url: 'x' }), null);
  assert.equal(parsePhoneMsg(null), null);
  assert.equal(socketUrl('ABC234', 'phone-controller-2', 'k'), 'wss://tandemonium-remote.housetandem.com/pad?code=ABC234&role=phone-controller-2&k=k');
});

test('the hub keeps its room for the tab, or takes one handed back', () => {
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const first = loadRoom(null, store);
  assert.match(first.code, /^[A-Z2-9]{6}$/);
  assert.deepEqual(loadRoom(null, store), first, 'a reload keeps it');
  assert.deepEqual(loadRoom(ROOM, store), ROOM, 'a game handed it back');
  assert.deepEqual(loadRoom(null, store), ROOM);
});

test('sendPhonesTo sends each phone its page, then closes the hub QR', async () => {
  const sockets = [];
  class FakeWS {
    constructor(url) { this.url = url; this.sent = []; sockets.push(this); setTimeout(() => this.emit({ type: 'relay', v: 3 }) || this.emit({ type: 'phone-controller-joined', phoneController: 3, via: 'phone-controller-key' }) || this.emit({ type: 'phone-controller-joined', phoneController: 1, via: 'qr-key' }), 5); }
    emit(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
    send(s) { this.sent.push(JSON.parse(s)); }
    close() { this.closed = true; }
  }
  const sent = await sendPhonesTo(ROOM, (order, n) => (order === 0 ? `https://timber.housetandem.com/phone/#p=${n}` : null), { WebSocketImpl: FakeWS, settleMs: 10 });
  assert.deepEqual(sent, [3], 'the first phone the relay named; the second is left where it is');
  const ws = sockets[0];
  assert.match(ws.url, /role=host&k=a{32}$/);
  assert.deepEqual(ws.sent[0], { type: 'to-phone-controller', phoneController: 3, msg: { type: 'go', url: 'https://timber.housetandem.com/phone/#p=3' } });
  const keys = ws.sent.filter((m) => m.type === 'phone-controller-key');
  assert.deepEqual(keys.map((k) => k.phoneController), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(keys.every((k) => /^[0-9a-f]{64}$/.test(k.qrKeyHash) && k.phoneControllerKeyHash === null));
});

test('analytics: the hub names itself and never sends a room key in an address', async () => {
  const src = fs.readFileSync(new URL('../play/site/js/ht-config.js', import.meta.url), 'utf8');
  const win = { location: { pathname: '/phone', origin: 'https://play.housetandem.com' } };
  win.window = win;
  new Function('window', 'location', 'URL', src)(win, win.location, URL);
  const cfg = win.HT_ANALYTICS;
  assert.equal(cfg.game, 'play-hub');
  assert.equal(cfg.platform, 'phone');
  const ev = cfg.options.before_send({ properties: {
    $current_url: `https://play.housetandem.com/phone?code=ABC234#k=${'a'.repeat(32)}`,
    $referrer: '$direct', game: 'play-hub',
  } });
  assert.equal(ev.properties.$current_url, 'https://play.housetandem.com/phone');
  assert.equal(ev.properties.$referrer, '$direct');
  assert.equal(ev.properties.game, 'play-hub');
});
