// ============================================================
// browser.test.mjs — the elements in a real DOM (headless Chrome)
// ============================================================
//
// uf-element.test.js covers the coercion contract in plain Node. This loads
// packages/ui/gallery.html in headless Chrome and asserts the behaviour that
// only a DOM can show: attribute ↔ property reflection, enum fallback,
// uf-button disabled + keyboard activation + click suppression, uf-flow
// go/back/history + the change event + data-flow-* wiring, uf-step
// focusables(), and FocusController driving a flow from a ManualInput.
//
// Puppeteer is resolved from this repo if installed (CI installs it), else
// from a sibling checkout (tools/_lib/resolve-puppeteer.mjs); with neither,
// the suite is skipped so `npm test` stays dependency-free.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LAB = path.resolve(HERE, '..', '..', '..');

let puppeteer = null, browser = null, page = null, close = null;
try {
  const { resolvePuppeteer } = await import('../../../tools/_lib/resolve-puppeteer.mjs');
  puppeteer = await resolvePuppeteer(LAB);
} catch (e) { console.log('[browser.test] skipped — no puppeteer:', String(e.message).split('\n')[0]); }

before(async () => {
  if (!puppeteer) return;
  const { serveStatic } = await import('../../../tools/_lib/static-server.mjs');
  const srv = await serveStatic(LAB, 8970 + Math.floor(Math.random() * 20));
  close = srv.close;
  browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  await page.goto(`${srv.origin}/packages/ui/gallery.html`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!customElements.get('uf-flow') && !!document.getElementById('demo-flow')?.go);
  assert.deepEqual(errors, [], 'gallery loads without page errors');
});
after(async () => { if (browser) await browser.close(); if (close) await close(); });

const skip = { skip: !puppeteer && 'puppeteer not available' };
const ev = (fn, ...args) => page.evaluate(fn, ...args);

test('uf-button: attribute ↔ property reflection and enum fallback', skip, async () => {
  const r = await ev(() => {
    const b = document.createElement('uf-button');
    b.textContent = 'X'; document.body.appendChild(b);
    const out = {};
    b.variant = 'accent'; out.attrAfterProp = b.getAttribute('variant');
    b.setAttribute('variant', 'ghost'); out.propAfterAttr = b.variant;
    const warn = console.warn; let warned = ''; console.warn = (m) => { warned = String(m); };
    b.setAttribute('variant', 'nope'); out.fallback = b.variant; out.warned = warned; console.warn = warn;
    b.disabled = true; out.disabledAttr = b.hasAttribute('disabled'); out.ariaDisabled = b.getAttribute('aria-disabled'); out.tabindex = b.getAttribute('tabindex');
    b.removeAttribute('disabled'); out.enabledAgain = b.disabled === false && b.getAttribute('tabindex') === '0';
    out.role = b.getAttribute('role');
    b.remove(); return out;
  });
  assert.equal(r.attrAfterProp, 'accent');
  assert.equal(r.propAfterAttr, 'ghost');
  assert.equal(r.fallback, 'primary');
  assert.match(r.warned, /uf-button\.variant/);
  assert.equal(r.disabledAttr, true); assert.equal(r.ariaDisabled, 'true'); assert.equal(r.tabindex, '-1');
  assert.equal(r.enabledAgain, true); assert.equal(r.role, 'button');
});

test('uf-button: click listeners fire on click/Enter/Space and never while disabled', skip, async () => {
  const r = await ev(async () => {
    const b = document.createElement('uf-button'); b.textContent = 'Go'; document.body.appendChild(b);
    let n = 0; b.addEventListener('click', () => n++);
    b.click();
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    b.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    const after3 = n;
    b.disabled = true; await new Promise((r) => queueMicrotask(r));
    b.click(); b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const afterDisabled = n;
    b.label = 'Changed'; await new Promise((r) => queueMicrotask(r));
    const text = b.textContent;
    b.remove(); return { after3, afterDisabled, text };
  });
  assert.equal(r.after3, 3);
  assert.equal(r.afterDisabled, 3);
  assert.equal(r.text, 'Changed');
});

test('uf-flow: go/back/history, change event, data-flow wiring, current attribute', skip, async () => {
  const r = await ev(async () => {
    const f = document.getElementById('demo-flow');
    const events = [];
    f.addEventListener('uf-flow:change', (e) => events.push(e.detail));
    const active = () => Array.from(f.querySelectorAll('uf-step')).filter((s) => s.hasAttribute('active')).map((s) => s.id);
    const out = { start: f.current, startActive: active() };
    f.go('two'); out.afterGo = [f.current, f.history.slice(), active()];
    f.querySelector('#two [data-flow-go="three"]').click(); out.afterClick = [f.current, f.history.slice()];
    out.back1 = f.back(); out.afterBack = [f.current, f.history.slice()];
    f.querySelector('#two [data-flow-back]').click(); out.afterBackClick = [f.current, f.history.slice()];
    out.back0 = f.back();
    f.setAttribute('current', 'three'); await new Promise((r) => queueMicrotask(r)); out.viaAttr = [f.current, f.history.slice()];
    out.missing = f.go('nope');
    f.reset(); f.go('one'); f.reset();
    out.events = events.map((e) => `${e.from}>${e.to}${e.back ? '<' : ''}`);
    return out;
  });
  assert.equal(r.start, 'one'); assert.deepEqual(r.startActive, ['one']);
  assert.deepEqual(r.afterGo, ['two', ['one'], ['two']]);
  assert.deepEqual(r.afterClick, ['three', ['one', 'two']]);
  assert.equal(r.back1, true); assert.deepEqual(r.afterBack, ['two', ['one']]);
  assert.deepEqual(r.afterBackClick, ['one', []]);
  assert.equal(r.back0, false);
  assert.deepEqual(r.viaAttr, ['three', []], 'setting the attribute navigates without stacking');
  assert.equal(r.missing, false);
  assert.deepEqual(r.events.slice(0, 5), ['one>two', 'two>three', 'three>two<', 'two>one<', 'one>three']);
});

test('uf-step: focusables() skips disabled and hidden items; FocusController + ManualInput drive a flow', skip, async () => {
  const r = await ev(async () => {
    const { FocusController, ManualInput } = await import('./src/index.js');
    const host = document.createElement('div');
    host.innerHTML = `<uf-flow id="t-flow" current="a">
      <uf-step id="a" prompt="A"><uf-button id="a1">1</uf-button><uf-button id="a2" disabled>2</uf-button><uf-button id="a3" data-flow-go="b">3</uf-button></uf-step>
      <uf-step id="b" prompt="B"><uf-button id="b1" data-flow-back>back</uf-button><uf-button id="b2" style="display:none">hidden</uf-button></uf-step>
    </uf-flow>`;
    document.body.appendChild(host);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const flow = document.getElementById('t-flow');
    const out = {};
    out.focA = flow.step('a').focusables().map((e) => e.id);
    out.focBInactive = flow.step('b').focusables().map((e) => e.id);   // hidden step → nothing is visible
    const input = new ManualInput();
    const fc = new FocusController({ input, onBack: () => flow.back() });
    flow.attachFocus(fc);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    fc.poll();                                    // primes edges (nothing pressed)
    out.focused0 = fc.focused && fc.focused.id;
    input.press('down'); fc.poll(); input.release('down'); fc.poll();
    out.focused1 = fc.focused && fc.focused.id;   // a2 is disabled → skipped → a3
    input.press('a'); fc.poll(); input.release('a'); fc.poll();   // confirm a3 → go('b')
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.afterConfirm = flow.current;
    out.focB = flow.step('b').focusables().map((e) => e.id);   // now visible; b2 is display:none
    out.focusedB = fc.focused && fc.focused.id;
    input.press('b'); fc.poll(); input.release('b'); fc.poll();   // B → back
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.afterBack = flow.current;
    host.remove(); return out;
  });
  assert.deepEqual(r.focA, ['a1', 'a3']);
  assert.deepEqual(r.focBInactive, []);
  assert.deepEqual(r.focB, ['b1']);
  assert.equal(r.focused0, 'a1');
  assert.equal(r.focused1, 'a3');
  assert.equal(r.afterConfirm, 'b');
  assert.equal(r.focusedB, 'b1');
  assert.equal(r.afterBack, 'a');
});

// ── kit 0.3: TV lobby components (docs/UI-KIT-TV-COMPONENTS.md) ──
const tick = () => new Promise((r) => setTimeout(r, 0));

test('uf-controller-glyph: roles map to the printed label per family; swap; page default', skip, async () => {
  const r = await ev(async () => {
    const { resolveGlyph, UfControllerGlyph } = await import('./src/index.js');
    const out = {
      ps: resolveGlyph('confirm', 'playstation').text, psBack: resolveGlyph('back', 'playstation').text,
      xb: resolveGlyph('confirm', 'xbox').text, nin: resolveGlyph('confirm', 'nintendo').text,
      ninSwap: resolveGlyph('confirm', 'nintendo', true).text, steam: resolveGlyph('alt', 'steam').text,
      kb: resolveGlyph('confirm', 'keyboard').text, lb: resolveGlyph('lb', 'playstation').text, zr: resolveGlyph('rt', 'nintendo').text,
      generic: resolveGlyph('confirm', 'generic').shape,
    };
    const g = document.createElement('uf-controller-glyph'); g.button = 'confirm'; document.body.appendChild(g);
    await new Promise((r) => setTimeout(r, 0));
    UfControllerGlyph.setDefault({ family: 'xbox' });
    await new Promise((r) => setTimeout(r, 0));
    out.autoText = g.textContent; out.autoLabel = g.getAttribute('aria-label');
    UfControllerGlyph.setDefault({ family: 'generic', swap: false });
    g.remove(); return out;
  });
  assert.deepEqual([r.ps, r.psBack, r.xb, r.nin, r.ninSwap, r.steam, r.kb, r.lb, r.zr, r.generic],
    ['✕', '◯', 'A', 'B', 'A', 'X', 'Enter', 'L1', 'ZR', 'diamond']);
  assert.equal(r.autoText, 'A', 'family=auto follows setDefault');
  assert.equal(r.autoLabel, 'A button');
});

test('uf-button: sub renders a trailing line that survives a label change', skip, async () => {
  const r = await ev(async () => {
    const b = document.getElementById('demo-sub');
    const out = { sub0: b.querySelector('.uf-button__sub')?.textContent };
    b.label = 'RIDE ALONE'; await new Promise((r) => setTimeout(r, 0));
    out.text = b.firstChild.textContent; out.sub1 = b.querySelector('.uf-button__sub')?.textContent;
    b.sub = ''; await new Promise((r) => setTimeout(r, 0));
    out.gone = !b.querySelector('.uf-button__sub');
    b.label = ''; b.sub = 'Couch co-op, online or versus';
    return out;
  });
  assert.equal(r.sub0, 'Couch co-op, online or versus');
  assert.equal(r.text, 'RIDE ALONE');
  assert.equal(r.sub1, 'Couch co-op, online or versus');
  assert.equal(r.gone, true);
});

test('uf-player-controller + uf-team: open/candidate take focus; team title survives a rewrite of its players', skip, async () => {
  const r = await ev(async () => {
    const host = document.createElement('div');
    host.innerHTML = '<uf-team id="t-team" tone="team-a" heading="Team blue"><uf-player-controller id="s1" state="joined" who="DualSense"></uf-player-controller><uf-player-controller id="s2" state="candidate" who="Switch Pro"></uf-player-controller></uf-team>';
    document.body.appendChild(host);
    await new Promise((r) => setTimeout(r, 0));
    const team = document.getElementById('t-team');
    const out = { title: team.querySelector('.uf-team__title')?.textContent, f1: document.getElementById('s1').hasAttribute('data-focusable'), f2: document.getElementById('s2').hasAttribute('data-focusable') };
    team.querySelectorAll('uf-player-controller').forEach((s) => s.remove());
    team.insertAdjacentHTML('beforeend', '<uf-player-controller state="open"></uf-player-controller>');
    await new Promise((r) => setTimeout(r, 0));
    out.titleAfter = team.querySelector(':scope > .uf-team__title')?.textContent;
    out.players = team.playerControllers().length;
    host.remove(); return out;
  });
  assert.equal(r.title, 'Team blue');
  assert.equal(r.f1, false, 'joined is read-only');
  assert.equal(r.f2, true, 'candidate takes focus');
  assert.equal(r.titleAfter, 'Team blue');
  assert.equal(r.players, 1);
});

test('uf-team from a lab Team: its players in order, then open places; the game names the places', skip, async () => {
  const r = await ev(async () => {
    const raf = () => new Promise((r) => setTimeout(r, 0));
    const host = document.createElement('div');
    host.innerHTML = '<uf-team id="lt-team" tone="team-a" heading="Team blue"></uf-team>';
    document.body.appendChild(host);
    const team = document.getElementById('lt-team');
    const ctl = (shortName, available = true) => ({ available, identity: { shortName } });
    const ann = { id: 'P1', number: 1, name: 'Ann', playerControllerSlots: [{ controller: ctl('DualSense') }] };
    const bob = { id: 'P3', number: 3, playerControllerSlots: [{ controller: ctl('Steam', false) }], ready: true };
    const lab = { players: [ann, bob] };
    const view = () => team.playerControllers().map((e) => [e.tagName.toLowerCase(), e.getAttribute('order'), e.position, e.who, e.dev, e.state, e.tone, e.badge].join('|'));
    team.team = lab; team.capacity = 3; await raf();
    const out = { plain: view(), title: team.querySelector(':scope > .uf-team__title')?.textContent };
    team.labels = { places: ['First', 'Second', 'Spare'], tones: ['first', 'second'], open: 'FREE', openHint: 'press <uf-controller-glyph button="confirm"></uf-controller-glyph>' }; await raf();
    out.named = view();
    out.openHint = !!team.playerControllers()[2].querySelector('uf-controller-glyph');
    out.openFocusable = team.playerControllers()[2].hasAttribute('data-focusable');
    // Ann leaves: Bob moves up to order 0 (the lab closes the gap); the box follows.
    const first = team.playerControllers()[0];
    team.team = { players: [bob] }; await raf();
    out.closed = view();
    out.replaced = team.playerControllers()[0] !== first;
    const again = team.playerControllers()[0];
    team.team = { players: [bob] }; await raf();
    out.unchangedKept = team.playerControllers()[0] === again;
    team.describePlayer = (p, order) => ({ who: `#${order} ${p.id}`, badge: '' }); await raf();
    out.described = view();
    // Past the game's lowered limits: data-beyond-limit, and the game's word when given.
    const carl = { id: 'P4', number: 4, playerControllerSlots: [], withinPlayerLimit: false };
    team.describePlayer = null;
    team.team = { players: [bob, carl], withinTeamLimit: true }; await raf();
    out.beyondPlain = team.playerControllers().map((e) => [e.hasAttribute('data-beyond-limit'), e.hint]);
    team.labels = { ...team.labels, beyondLimit: 'watching' }; await raf();
    out.beyondNamed = team.playerControllers().map((e) => [e.hasAttribute('data-beyond-limit'), e.hint]);
    team.team = { players: [bob], withinTeamLimit: false }; await raf();
    out.teamBeyond = team.playerControllers().slice(0, 1).map((e) => [e.hasAttribute('data-beyond-limit'), e.hint]);
    team.team = null; await raf();
    out.cleared = team.playerControllers().length;
    out.titleAfter = team.querySelector(':scope > .uf-team__title')?.textContent;
    host.remove(); return out;
  });
  assert.deepEqual(r.plain, [
    'uf-player-controller|0|1|Ann|DualSense|joined|team-a|P1',
    'uf-player-controller|1|2|P3|Unavailable|ready|team-a|P3',
    'uf-player-controller|2|3|OPEN||open|team-a|',
  ], 'no labels: the places are numbered; the tone is the box\'s');
  assert.equal(r.title, 'Team blue');
  assert.deepEqual(r.named, [
    'uf-player-controller|0|First|Ann|DualSense|joined|first|P1',
    'uf-player-controller|1|Second|P3|Unavailable|ready|second|P3',
    'uf-player-controller|2|Spare|FREE||open|team-a|',
  ]);
  assert.equal(r.openHint, true);
  assert.equal(r.openFocusable, true, 'an open place takes focus');
  assert.deepEqual(r.closed, [
    'uf-player-controller|0|First|P3|Unavailable|ready|first|P3',
    'uf-player-controller|1|Second|FREE||open|second|',
    'uf-player-controller|2|Spare|FREE||open|team-a|',
  ], 'the player after the one who left is now the First');
  assert.equal(r.replaced, true);
  assert.equal(r.unchangedKept, true, 'the same team again does not re-render');
  assert.equal(r.described[0], 'uf-player-controller|0|First|#0 P3|Unavailable|ready|first|');
  assert.deepEqual(r.beyondPlain.slice(0, 2), [[false, ''], [true, '']], 'no label: only the attribute');
  assert.deepEqual(r.beyondNamed.slice(0, 2), [[false, ''], [true, 'watching']]);
  assert.deepEqual(r.teamBeyond, [[true, 'watching']], 'a team past maxTeams: all its players');
  assert.equal(r.cleared, 0, 'team = null removes the places it rendered');
  assert.equal(r.titleAfter, 'Team blue');
});

test('uf-player-controller: position labels the place; the older seat attribute and property set the same thing', skip, async () => {
  const r = await ev(async () => {
    const raf = () => new Promise((r) => setTimeout(r, 0));
    const host = document.createElement('div');
    host.innerHTML = '<uf-player-controller id="pc-new" position="Driver" who="Sam" dev="DualSense" state="joined" badge="P1"></uf-player-controller>' +
      '<uf-player-controller id="pc-old-attr" seat="Gunner" state="open"></uf-player-controller>';
    document.body.appendChild(host); await raf();
    const a = document.getElementById('pc-new'), b = document.getElementById('pc-old-attr');
    const out = {
      ctor: a.constructor.name, label: a.querySelector('.uf-player-controller__position')?.textContent, aria: a.getAttribute('aria-label'),
      parts: ['position', 'who', 'dev', 'badge'].every((p) => a.querySelector('.uf-player-controller__' + p)),
      noLegacyClass: !a.querySelector('[class*="uf-seat__"]'),
      oldAttrProp: b.position, oldAttrLabel: b.querySelector('.uf-player-controller__position')?.textContent, oldAttrReflected: b.getAttribute('position'),
    };
    a.position = 'Navigator'; await raf();
    out.propAttr = a.getAttribute('position'); out.propLabel = a.querySelector('.uf-player-controller__position')?.textContent; out.seatGetter = a.seat;
    a.seat = 'Pilot'; await raf();
    out.seatSetter = a.position; out.seatSetterAttr = a.getAttribute('position');
    a.setAttribute('seat', 'Scout'); await raf();
    out.seatAttrLater = a.position;
    a.removeAttribute('seat'); await raf();
    out.afterRemove = a.position;
    a.state = 'ready'; await raf();
    out.check = a.querySelector('.uf-player-controller__check')?.textContent;
    out.states = ['open', 'candidate', 'joined', 'ready', 'locked'].map((s) => { a.state = s; return a.state; }).join(',');
    host.remove(); return out;
  });
  assert.equal(r.ctor, 'UfPlayerController');
  assert.equal(r.label, 'Driver');
  assert.equal(r.aria, 'Driver: Sam');
  assert.equal(r.parts, true, 'the parts carry uf-player-controller__* class names');
  assert.equal(r.noLegacyClass, true, 'the new tag prints no uf-seat__* class');
  assert.equal(r.oldAttrProp, 'Gunner', 'seat="…" sets position');
  assert.equal(r.oldAttrLabel, 'Gunner');
  assert.equal(r.oldAttrReflected, 'Gunner', 'and position reflects');
  assert.equal(r.propAttr, 'Navigator');
  assert.equal(r.propLabel, 'Navigator');
  assert.equal(r.seatGetter, 'Navigator', '.seat reads position');
  assert.equal(r.seatSetter, 'Pilot', '.seat writes position');
  assert.equal(r.seatSetterAttr, 'Pilot');
  assert.equal(r.seatAttrLater, 'Scout');
  assert.equal(r.afterRemove, 'Scout', 'removing the older attribute keeps the value');
  assert.equal(r.check, '✓ READY');
  assert.equal(r.states, 'open,candidate,joined,ready,locked', 'the five states are unchanged');
});

test('uf-seat (deprecated alias): still registered, same class body, same attributes, older class names, same looks', skip, async () => {
  const r = await ev(async () => {
    const raf = () => new Promise((r) => setTimeout(r, 0));
    const UfPlayerController = customElements.get('uf-player-controller'), UfSeat = customElements.get('uf-seat');
    const host = document.createElement('div');
    host.style.cssText = 'display:grid;grid-template-columns:240px 240px;animation:none';
    const attrs = 'who="Sam" dev="DualSense" state="ready" tone="team-b" badge="P2"';
    host.innerHTML = '<uf-seat id="al-old" seat="Second" ' + attrs + '></uf-seat><uf-player-controller id="al-new" position="Second" ' + attrs + '></uf-player-controller>' +
      '<uf-team id="al-team" tone="coop" heading="T"><uf-seat id="al-open" seat="First" state="open"></uf-seat><uf-player-controller state="open"></uf-player-controller></uf-team>';
    document.body.appendChild(host); await raf();
    const o = document.getElementById('al-old'), n = document.getElementById('al-new'), open = document.getElementById('al-open');
    const look = (el) => { const c = getComputedStyle(el); return [c.display, c.flexDirection, c.borderTopColor, c.borderTopStyle, c.borderTopWidth, c.backgroundColor, c.boxShadow, c.minHeight, c.padding, c.borderRadius, c.animationDuration, c.animationIterationCount].join('|'); };
    const part = (el, cls) => { const p = el.querySelector(cls); if (!p) return 'missing'; const c = getComputedStyle(p); return [p.textContent, c.font, c.color, c.position, c.backgroundColor, c.letterSpacing, c.textTransform].join('|'); };
    const out = {
      defined: !!UfSeat, subclass: o instanceof UfPlayerController, distinct: UfSeat !== UfPlayerController,
      hostSame: look(o) === look(n), hostLook: look(o),
      partsSame: ['position', 'who', 'dev', 'badge', 'check'].every((p) => part(o, '.uf-player-controller__' + p) === part(n, '.uf-player-controller__' + p) && part(o, '.uf-player-controller__' + p) !== 'missing'),
      legacy: ['role', 'who', 'dev', 'badge', 'check'].every((p) => o.querySelector('.uf-seat__' + p)),
      legacyRole: o.querySelector('.uf-seat__role')?.textContent,
      aria: o.getAttribute('aria-label'), seatProp: o.seat, positionProp: o.position,
      openFocusable: open.hasAttribute('data-focusable') && open.getAttribute('tabindex') === '0' && open.getAttribute('role') === 'button',
      openLook: look(open) === look(open.nextElementSibling),
      teamFlex: getComputedStyle(open).flexBasis === getComputedStyle(open.nextElementSibling).flexBasis && getComputedStyle(open).flexGrow === '1',
      teamCount: document.getElementById('al-team').playerControllers().length, teamSeats: document.getElementById('al-team').seats().length,
      sheets: document.querySelectorAll('head > style[data-uf="uf-seat"], head > style[data-uf="uf-player-controller"]').length,
    };
    // page CSS written for the older tag and class names still lands on it
    const st = document.createElement('style'); st.textContent = '#al-old.t-css { min-height: 77px } uf-seat.t-css .uf-seat__who { letter-spacing: 9px } uf-seat.t-css[seat="Second"] { outline: 3px solid rgb(1, 2, 3) }';
    document.head.appendChild(st); o.classList.add('t-css'); await raf();
    out.pageCss = [getComputedStyle(o).minHeight, getComputedStyle(o.querySelector('.uf-seat__who')).letterSpacing, getComputedStyle(o).outlineColor].join('|');
    st.remove();
    o.seat = 'First'; await raf();
    out.seatAttr = o.getAttribute('seat'); out.seatLabel = o.querySelector('.uf-seat__role')?.textContent;
    o.setAttribute('seat', 'Player 3'); await raf();
    out.seatAttrIn = o.seat;
    o.setAttribute('position', 'Player 4'); await raf();
    out.positionAttrIn = o.seat; out.positionMirrored = o.getAttribute('seat');
    o.position = 'Player 5'; await raf();
    out.positionPropAttr = o.getAttribute('seat');
    o.source = 'discord'; await raf();
    out.person = o.querySelector('.uf-seat__who uf-person')?.getAttribute('name');
    const made = document.createElement('uf-seat'); made.seat = 'Made'; made.state = 'candidate'; host.appendChild(made); await raf();
    out.created = made.querySelector('.uf-seat__role')?.textContent + '/' + made.hasAttribute('data-focusable');
    host.remove(); return out;
  });
  assert.equal(r.defined, true, '<uf-seat> is still registered');
  assert.equal(r.subclass, true, 'a uf-seat is a UfPlayerController');
  assert.equal(r.distinct, true, 'through a thin subclass (a class is defined once)');
  assert.equal(r.hostSame, true, 'the old tag looks like the new one: ' + r.hostLook);
  assert.equal(r.partsSame, true, 'and so do its parts');
  assert.equal(r.legacy, true, 'the old tag also prints the uf-seat__* class names');
  assert.equal(r.legacyRole, 'Second');
  assert.equal(r.aria, 'Second: Sam');
  assert.equal(r.seatProp, 'Second');
  assert.equal(r.positionProp, 'Second');
  assert.equal(r.openFocusable, true);
  assert.equal(r.openLook, true);
  assert.equal(r.teamFlex, true, 'uf-team lays the old tag out like the new one');
  assert.equal(r.teamCount, 2);
  assert.equal(r.teamSeats, 2, 'uf-team.seats() still answers');
  assert.equal(r.sheets, 1, 'the two tags share one stylesheet');
  assert.equal(r.pageCss, '77px|9px|rgb(1, 2, 3)', 'page CSS for uf-seat, .uf-seat__who and [seat] still applies');
  assert.equal(r.seatAttr, 'First', 'on the old tag .seat still reflects to the seat attribute');
  assert.equal(r.seatLabel, 'First');
  assert.equal(r.seatAttrIn, 'Player 3');
  assert.equal(r.positionAttrIn, 'Player 4', 'position="…" works on the old tag too');
  assert.equal(r.positionMirrored, 'Player 4');
  assert.equal(r.positionPropAttr, 'Player 5');
  assert.equal(r.person, 'Sam');
  assert.equal(r.created, 'Made/true');
});

test('uf-controller-roster: strip badges use the app label; full means seats full; dots patch without re-render', skip, async () => {
  const r = await ev(async () => {
    const el = document.createElement('uf-controller-roster'); el.capacity = 1; document.body.appendChild(el);
    const rows = [
      { key: 'a', shortName: 'DualSense', state: 'seated', player: 1, seat: { team: 'red', role: 'player', label: 'Driver', tone: 'team-b' }, glyphFamily: 'playstation', active: false },
      { key: 'b', shortName: 'Xbox', state: 'connected', glyphFamily: 'xbox', active: false },
    ];
    el.rows = rows; await new Promise((r) => setTimeout(r, 0));
    const out = { chips: el.querySelectorAll('.ucr-chip').length, badge: el.querySelector('.ucr-badge')?.textContent, tone: el.querySelector('.ucr-chip')?.dataset.tone,
      full: el.full, spare: el.querySelectorAll('.ucr-chip')[1].textContent.includes('seats full'), head: el.querySelector('.ucr-head span')?.textContent };
    const chip = el.querySelector('.ucr-chip');
    el.rows = rows.map((x) => (x.key === 'b' ? { ...x, active: true } : x)); await new Promise((r) => setTimeout(r, 0));
    out.sameNode = el.querySelector('.ucr-chip') === chip;
    out.dotOn = el.querySelector('.ucr-dot[data-key="b"]').classList.contains('on');
    el.variant = 'list'; el.selectable = true; await new Promise((r) => setTimeout(r, 0));
    let picked = null; el.addEventListener('uf-controller-roster:select', (e) => { picked = e.detail.key; });
    el.querySelector('.ucr-row[data-key="b"]').click();
    out.picked = picked; out.focusables = el.focusables().length;
    el.remove(); return out;
  });
  assert.equal(r.chips, 2);
  assert.equal(r.badge, 'Driver', 'the badge prints the label the app supplies');
  assert.equal(r.tone, 'team-b');
  assert.equal(r.full, true);
  assert.equal(r.spare, true);
  assert.equal(r.head, '1 of 1 seats taken');
  assert.equal(r.sameNode, true, 'an active-only change does not re-render');
  assert.equal(r.dotOn, true);
  assert.equal(r.picked, 'b');
  assert.equal(r.focusables, 2);
});

test('uf-controller-roster (older row shape: state + seat, with a game\'s labels): strip badges use the app label; full means seats full; dots patch without re-render', skip, async () => {
  const r = await ev(async () => {
    const el = document.createElement('uf-controller-roster'); el.capacity = 1; document.body.appendChild(el);
    // A game with seats (Tandemonium): its own words, and places counted by position.
    el.labels = { slots: 'seats', slotted: 'JOINED', positioned: 'SEATED', takePosition: 'take a seat' };
    const rows = [
      { key: 'a', shortName: 'DualSense', state: 'seated', player: 1, seat: { team: 'red', role: 'player', label: 'Driver', tone: 'team-b' }, glyphFamily: 'playstation', active: false },
      { key: 'b', shortName: 'Xbox', state: 'connected', glyphFamily: 'xbox', active: false },
    ];
    el.rows = rows; await new Promise((r) => setTimeout(r, 0));
    const out = { chips: el.querySelectorAll('.ucr-chip').length, badge: el.querySelector('.ucr-badge')?.textContent, tone: el.querySelector('.ucr-chip')?.dataset.tone,
      full: el.full, spare: el.querySelectorAll('.ucr-chip')[1].textContent.includes('seats full'), head: el.querySelector('.ucr-head span')?.textContent };
    const chip = el.querySelector('.ucr-chip');
    el.rows = rows.map((x) => (x.key === 'b' ? { ...x, active: true } : x)); await new Promise((r) => setTimeout(r, 0));
    out.sameNode = el.querySelector('.ucr-chip') === chip;
    out.dotOn = el.querySelector('.ucr-dot[data-key="b"]').classList.contains('on');
    el.variant = 'list'; el.selectable = true; await new Promise((r) => setTimeout(r, 0));
    let picked = null; el.addEventListener('uf-controller-roster:select', (e) => { picked = e.detail.key; });
    el.querySelector('.ucr-row[data-key="b"]').click();
    out.picked = picked; out.focusables = el.focusables().length;
    el.remove(); return out;
  });
  assert.equal(r.chips, 2);
  assert.equal(r.badge, 'Driver', 'the badge prints the label the app supplies');
  assert.equal(r.tone, 'team-b');
  assert.equal(r.full, true);
  assert.equal(r.spare, true);
  assert.equal(r.head, '1 of 1 seats taken');
  assert.equal(r.sameNode, true, 'an active-only change does not re-render');
  assert.equal(r.dotOn, true);
  assert.equal(r.picked, 'b');
  assert.equal(r.focusables, 2);
});

test('uf-controller-roster: rows say available and slotted; the default words are slot words; older-shape rows keep the 0.6 words', skip, async () => {
  const r = await ev(async () => {
    const raf = () => new Promise((r) => setTimeout(r, 0));
    const el = document.createElement('uf-controller-roster'); el.variant = 'list'; el.capacity = 3; document.body.appendChild(el);
    const chips = () => Array.from(el.querySelectorAll('.ucr-row')).map((row) => Array.from(row.querySelectorAll('uf-chip')).map((c) => c.textContent.trim() + ':' + c.getAttribute('tone')).join(' '));
    const fresh = [
      { key: 'a', name: 'DualSense', available: true, slotted: true, player: 1, position: { label: 'Driver', tone: 'team-b' }, ready: true, active: false },
      { key: 'b', name: 'Steam Controller', available: true, slotted: true, player: 2, position: { label: 'Gunner', tone: 'team-a' }, active: false },
      { key: 'c', name: 'Switch Pro', available: true, slotted: true, player: 3, active: false },
      { key: 'd', name: 'Xbox', available: true, slotted: false, active: true },
    ];
    el.rows = fresh; await raf();
    const out = { fresh: chips(), taken: el.taken, full: el.full, head: el.querySelector('.ucr-head span')?.textContent,
      small: Array.from(el.querySelectorAll('.ucr-row small')).map((s) => s.textContent).join(','),
      availableIsActive: el.querySelector('.ucr-dot[data-key="d"]').classList.contains('on'), slottedIsIdle: !el.querySelector('.ucr-dot[data-key="a"]').classList.contains('on'),
      text: el.textContent };
    const older = [
      { key: 'a', name: 'DualSense', state: 'ready', player: 1, seat: { label: 'Driver', tone: 'team-b' }, active: false },
      { key: 'b', name: 'Steam Controller', state: 'seated', player: 2, seat: { label: 'Gunner', tone: 'team-a' }, active: false },
      { key: 'c', name: 'Switch Pro', state: 'joined', player: 3, active: false },
      { key: 'd', name: 'Xbox', state: 'connected', active: true },
    ];
    el.rows = older; await raf();
    out.older = chips();
    out.olderHead = el.querySelector('.ucr-head span')?.textContent; out.olderTaken = el.taken; out.olderLabels = el.labels.slots;
    // both on a row (what controller-core 0.11 sends): the same again
    el.rows = older.map((x, i) => ({ ...x, available: true, slotted: i < 3 })); await raf();
    out.both = chips();
    // slotted changing alone re-renders the row
    el.rows = fresh.map((x) => (x.key === 'd' ? { ...x, slotted: true } : x)); await raf();
    out.changed = chips()[3];
    el.variant = 'strip'; el.rows = fresh; await raf();
    const strip = Array.from(el.querySelectorAll('.ucr-chip'));
    out.strip = strip.map((c) => (c.querySelector('.ucr-badge')?.textContent || '-') + '/' + (c.dataset.tone || '-')).join(' ');
    out.stripReady = strip[0].textContent.includes('ready');
    out.stripSpare = strip[3].textContent.includes('slots full');
    el.remove(); return out;
  });
  assert.deepEqual(r.fresh, ['SLOTTED:warn READY:accent', 'SLOTTED:warn', 'SLOTTED:warn', 'AVAILABLE:info']);
  assert.deepEqual(r.older, ['JOINED:warn READY:accent', 'JOINED:warn SEATED:neutral', 'JOINED:warn', 'CONNECTED:info'], 'older-shape rows with no labels: the 0.6 chips');
  assert.deepEqual([r.olderHead, r.olderTaken, r.olderLabels], ['2 of 3 seats taken', 2, 'seats'], 'and the 0.6 counting: seated and ready rows');
  assert.deepEqual(r.both, r.fresh, 'a row with a boolean slotted is the new shape: slot words');
  assert.equal(r.changed, 'SLOTTED:warn');
  assert.equal(r.taken, 3, 'every slotted row takes a slot, with a position or not');
  assert.equal(r.full, true);
  assert.equal(r.head, '3 of 3 slots taken');
  assert.equal(/seat/i.test(r.text), false, 'the kit says nothing about seats by default');
  assert.equal(r.small, 'Driver,Gunner,P3');
  assert.equal(r.availableIsActive, true, 'a controller with no slot can be active (recent input)');
  assert.equal(r.slottedIsIdle, true, 'and a slotted one can be idle');
  assert.equal(r.strip, 'Driver/team-b Gunner/team-a P3/accent -/-');
  assert.equal(r.stripReady, true);
  assert.equal(r.stripSpare, true);
});

test('uf-controller-roster: labels are the game\'s words; takePosition counts places by position', skip, async () => {
  const r = await ev(async () => {
    const raf = () => new Promise((r) => setTimeout(r, 0));
    const el = document.createElement('uf-controller-roster'); el.variant = 'list'; el.capacity = 2; document.body.appendChild(el);
    const chips = () => Array.from(el.querySelectorAll('.ucr-row')).map((row) => Array.from(row.querySelectorAll('uf-chip')).map((c) => c.textContent.trim()).join(' '));
    const rows = [
      { key: 'a', name: 'DualSense', shortName: 'DualSense', available: true, slotted: true, player: 1, position: { label: 'First', tone: 'first' }, ready: true },
      { key: 'b', name: 'Steam Controller', shortName: 'Steam', available: true, slotted: true, player: 2, glyphFamily: 'steam' },
      { key: 'c', name: 'Xbox', shortName: 'Xbox', available: true, slotted: false },
    ];
    el.rows = rows; await raf();
    const out = { defaults: { ...el.labels }, slotHead: el.querySelector('.ucr-head span')?.textContent, slotChips: chips() };
    el.labels = { slots: 'seats', slotted: 'JOINED', positioned: 'SEATED', takePosition: 'take a seat' }; await raf();
    out.seatHead = el.querySelector('.ucr-head span')?.textContent; out.seatChips = chips(); out.taken = el.taken; out.full = el.full;
    el.variant = 'strip'; await raf();
    out.strip = Array.from(el.querySelectorAll('.ucr-chip')).map((c) => c.textContent.replace(/\s+/g, ' ').trim());
    el.labels = null; await raf();
    out.reset = el.querySelector('.ucr-head span')?.textContent;
    el.remove(); return out;
  });
  assert.deepEqual(r.defaults, { slots: 'slots', slotted: 'SLOTTED', available: 'AVAILABLE', positioned: '', ready: 'READY', unavailable: 'Unavailable', takePosition: '', places: [], teams: [], beyondLimit: '' });
  assert.equal(r.slotHead, '2 of 2 slots taken');
  assert.deepEqual(r.slotChips, ['SLOTTED READY', 'SLOTTED', 'AVAILABLE']);
  assert.equal(r.seatHead, '1 of 2 seats taken', 'only the player with a position has taken a seat');
  assert.deepEqual(r.seatChips, ['SEATED READY', 'JOINED', 'AVAILABLE']);
  assert.deepEqual([r.taken, r.full], [1, false]);
  assert.equal(r.strip[0], 'FirstDualSenseready');
  assert.match(r.strip[1], /^Steamjoined · .*take a seat$/);
  assert.match(r.strip[2], /^Xboxpress .*to join$/);
  assert.equal(r.reset, '2 of 2 slots taken', 'null goes back to the slot words');
});

test('uf-controller-roster: rows with a lab team and order; labels.places and labels.teams are the game\'s words for them', skip, async () => {
  const r = await ev(async () => {
    const raf = () => new Promise((r) => setTimeout(r, 0));
    const el = document.createElement('uf-controller-roster'); el.variant = 'list'; el.capacity = 4; document.body.appendChild(el);
    const lines = () => Array.from(el.querySelectorAll('.ucr-row small')).map((s) => s.textContent);
    const strip = () => Array.from(el.querySelectorAll('.ucr-badge')).map((b) => b.textContent);
    el.rows = [
      { key: 'a', name: 'DualSense', shortName: 'DualSense', available: true, slotted: true, player: 1, teamNumber: 1, orderInTeam: 0 },
      { key: 'b', name: 'Steam Controller', shortName: 'Steam', available: true, slotted: true, player: 2, teamNumber: 2, orderInTeam: 0 },
      { key: 'c', name: 'Switch Pro', shortName: 'Switch Pro', available: true, slotted: true, player: 3, teamNumber: 1, orderInTeam: 1 },
      { key: 'd', name: 'Xbox', shortName: 'Xbox', available: true, slotted: false, teamNumber: null, orderInTeam: null },
    ];
    await raf();
    const out = { plainLines: lines() };
    el.variant = 'strip'; await raf(); out.plainStrip = strip();
    el.labels = { places: ['First', 'Second'], teams: ['Team blue', 'Team red'] }; await raf();
    out.namedStrip = strip(); out.head = el.querySelector('.ucr-head span')?.textContent;
    el.variant = 'list'; await raf(); out.namedLines = lines();
    // A game's own position still wins over the team words.
    el.rows = [{ key: 'a', name: 'DualSense', shortName: 'DualSense', available: true, slotted: true, player: 1, teamNumber: 1, orderInTeam: 0, position: { label: 'Gunner', tone: 'team-b' } }];
    await raf(); out.positionWins = lines();
    el.rows = [{ key: 'z', name: 'Xbox', shortName: 'Xbox', available: true, slotted: true, player: 2, teamNumber: 2, orderInTeam: 0, withinLimits: false }];
    await raf(); out.beyondPlain = Array.from(el.querySelectorAll('uf-chip')).map((c) => c.textContent.trim());
    el.labels = { places: ['First', 'Second'], beyondLimit: 'WATCHING' }; await raf();
    out.beyondNamed = Array.from(el.querySelectorAll('uf-chip')).map((c) => c.textContent.trim());
    el.remove(); return out;
  });
  assert.deepEqual(r.plainLines, ['P1', 'P2', 'P3'], 'no labels: as before');
  assert.deepEqual(r.plainStrip, ['P1', 'P2', 'P3']);
  assert.deepEqual(r.namedStrip, ['First', 'First', 'Second'], 'by player: P1 and P2 lead their teams, P3 is second in team 1');
  assert.equal(r.head, '3 of 4 slots taken');
  assert.deepEqual(r.namedLines, ['Team blue · First', 'Team red · First', 'Team blue · Second']);
  assert.deepEqual(r.positionWins, ['Gunner']);
  assert.deepEqual(r.beyondPlain, ['SLOTTED'], 'past a lowered limit: nothing by default');
  assert.deepEqual(r.beyondNamed, ['SLOTTED', 'WATCHING']);
});

test('uf-controller-roster: a slotted row whose controller is Unavailable says so; the empty list says connect', skip, async () => {
  const r = await ev(async () => {
    const raf = () => new Promise((r) => setTimeout(r, 0));
    const el = document.createElement('uf-controller-roster'); el.variant = 'list'; document.body.appendChild(el);
    await raf();
    const out = { empty: el.querySelector('.ucr-empty')?.textContent };
    const rows = [
      { key: 'a', name: 'Steam Controller', shortName: 'Steam', available: false, slotted: true, player: 1 },
      { key: 'b', name: 'DualSense', shortName: 'DualSense', available: true, slotted: true, player: 2 },
    ];
    el.rows = rows; await raf();
    out.list = Array.from(el.querySelectorAll('.ucr-row')).map((row) => Array.from(row.querySelectorAll('uf-chip')).map((c) => c.textContent.trim() + ':' + c.getAttribute('tone')).join(' '));
    out.listClass = Array.from(el.querySelectorAll('.ucr-row')).map((row) => row.classList.contains('ucr-unavailable'));
    el.variant = 'strip'; await raf();
    out.strip = Array.from(el.querySelectorAll('.ucr-chip')).map((c) => c.textContent.replace(/\s+/g, ' ').trim());
    // Available again: the row re-renders without the word.
    el.rows = rows.map((x) => ({ ...x, available: true })); await raf();
    out.back = Array.from(el.querySelectorAll('.ucr-chip')).map((c) => c.textContent.replace(/\s+/g, ' ').trim());
    el.labels = { unavailable: 'Phone locked' }; el.rows = rows; await raf();
    out.own = el.querySelector('.ucr-off')?.textContent;
    el.remove(); return out;
  });
  assert.equal(r.empty, 'No controllers yet: press a button on one, or connect it.');
  assert.deepEqual(r.list, ['SLOTTED:warn UNAVAILABLE:danger', 'SLOTTED:warn']);
  assert.deepEqual(r.listClass, [true, false]);
  assert.deepEqual(r.strip, ['P1SteamUnavailable', 'P2DualSense']);
  assert.deepEqual(r.back, ['P1Steam', 'P2DualSense']);
  assert.equal(r.own, 'Phone locked');
});

test('uf-sheet: children move into the card; Esc closes with a reason; attachFocus scopes and restores', skip, async () => {
  const r = await ev(async () => {
    const { FocusController, ManualInput } = await import('./src/index.js');
    const host = document.createElement('div');
    host.innerHTML = '<uf-button id="outside">outside</uf-button>' +
      '<uf-sheet id="t-sheet" heading="Test"><p id="t-body">hi</p><uf-button id="t-in">inside</uf-button><div slot="actions"><uf-button id="t-done">done</uf-button></div></uf-sheet>';
    document.body.appendChild(host);
    await new Promise((r) => setTimeout(r, 0));
    const sheet = document.getElementById('t-sheet');
    const out = { inBody: !!sheet.querySelector('.uf-sheet__body #t-body'), inActions: !!sheet.querySelector('.uf-sheet__actions #t-done') };
    const events = [];
    sheet.addEventListener('uf-sheet:open', () => events.push('open'));
    sheet.addEventListener('uf-sheet:close', (e) => events.push('close:' + e.detail.reason));
    const input = new ManualInput();
    const fc = new FocusController({ input });
    fc.setSpatial([document.getElementById('outside')]);
    sheet.attachFocus(fc);
    sheet.show();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.scope = fc.items.map((e) => e.id || e.className);
    out.first = fc.focused && fc.focused.id;
    fc.poll(); input.press('b'); fc.poll(); input.release('b'); fc.poll();
    await new Promise((r) => setTimeout(r, 0));
    out.openAfterB = sheet.open; out.restored = fc.items.map((e) => e.id);
    sheet.show(); await new Promise((r) => setTimeout(r, 0));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await new Promise((r) => setTimeout(r, 0));
    out.events = events;
    sheet.attachFocus(null); host.remove(); return out;
  });
  assert.equal(r.inBody, true);
  assert.equal(r.inActions, true);
  assert.ok(r.scope.includes('t-in') && r.scope.includes('t-done'), 'the open sheet is the focus scope: ' + r.scope.join(','));
  assert.equal(r.first, 't-in', 'focus starts in the body, not on Close');
  assert.equal(r.openAfterB, false, 'B closes it');
  assert.deepEqual(r.restored, ['outside'], 'the previous scope returns');
  assert.deepEqual(r.events, ['open', 'close:back', 'open', 'close:escape']);
});

test('uf-setting: click toggles and emits change; a click in the detail row does not', skip, async () => {
  const r = await ev(async () => {
    const host = document.createElement('div');
    host.innerHTML = '<uf-setting id="t-set" label="Gyro" checked><div slot="detail"><uf-button id="t-recal" size="sm">Recalibrate</uf-button></div></uf-setting>';
    document.body.appendChild(host);
    await new Promise((r) => setTimeout(r, 0));
    const s = document.getElementById('t-set');
    const changes = []; s.addEventListener('change', (e) => changes.push(e.detail.checked));
    document.getElementById('t-recal').click();
    s.click(); await new Promise((r) => setTimeout(r, 0));
    const out = { changes, checked: s.checked, aria: s.getAttribute('aria-checked'), focusable: s.hasAttribute('data-focusable'), detailHidden: getComputedStyle(s.querySelector('.uf-setting__detail')).display === 'none' };
    host.remove(); return out;
  });
  assert.deepEqual(r.changes, [false]);
  assert.equal(r.checked, false);
  assert.equal(r.aria, 'false');
  assert.equal(r.focusable, true);
  assert.equal(r.detailHidden, true, 'an unchecked toggle hides its detail row (no kind attribute needed)');
});

test('uf-card: locked swallows clicks; selected sets aria-pressed', skip, async () => {
  const r = await ev(async () => {
    const c = document.createElement('uf-card'); c.heading = 'X'; c.locked = true; document.body.appendChild(c);
    let clicks = 0; c.addEventListener('click', () => clicks++);
    await new Promise((r) => setTimeout(r, 0));
    c.click(); c.locked = false; c.selected = true; await new Promise((r) => setTimeout(r, 0)); c.click();
    const out = { clicks, pressed: c.getAttribute('aria-pressed'), title: c.querySelector('[role=heading]')?.textContent };
    c.remove(); return out;
  });
  assert.equal(r.clicks, 1);
  assert.equal(r.pressed, 'true');
  assert.equal(r.title, 'X');
});

test('uf-join-code + uf-keypad: keys type, alphabet filters, Done waits for a full code', skip, async () => {
  const r = await ev(async () => {
    const code = document.getElementById('demo-code'); const pad = document.getElementById('demo-keypad');
    code.clear(); await new Promise((r) => setTimeout(r, 0));
    let submitted = null; code.addEventListener('submit', (e) => { submitted = e.detail.code; });
    const out = { keys: pad.querySelectorAll('.ukp-key').length, emptySlots: code.querySelectorAll('.ujc-slot').length, typedO: code.type('O') };
    pad.press('K'); pad.press('9');
    await new Promise((r) => setTimeout(r, 0));
    out.partial = code.code; out.doneDisabled = pad.querySelector('uf-button[data-key="Done"]').disabled;
    pad.press('N'); pad.press('E'); pad.press('Z');
    await new Promise((r) => setTimeout(r, 0));
    out.full = code.code; out.doneEnabled = !pad.querySelector('uf-button[data-key="Done"]').disabled;
    pad.press('Done'); out.submitted = submitted;
    pad.press('Delete'); out.afterDelete = code.code;
    code.clear(); return out;
  });
  assert.equal(r.keys, 32, 'the room-code alphabet');
  assert.equal(r.emptySlots, 4);
  assert.equal(r.typedO, false, 'O is not in the room-code alphabet');
  assert.equal(r.partial, 'K9');
  assert.equal(r.doneDisabled, true);
  assert.equal(r.full, 'K9NE', 'a fifth key is ignored');
  assert.equal(r.doneEnabled, true);
  assert.equal(r.submitted, 'K9NE');
  assert.equal(r.afterDelete, 'K9N');
});

test('uf-qr: draws an svg from value; reveal shows the full link on demand', skip, async () => {
  const r = await ev(() => {
    const q = document.getElementById('demo-qr');
    const out = { svg: !!q.querySelector('.uqr-code svg'), fullBefore: !!q.querySelector('.uqr-full') };
    q.querySelector('.uqr-reveal').click();
    return out;
  });
  await page.waitForFunction(() => !!document.querySelector('#demo-qr .uqr-full'));
  r.fullAfter = await ev(() => {
    const q = document.getElementById('demo-qr');
    const t = q.querySelector('.uqr-full').textContent;
    q.querySelector('.uqr-reveal').click();
    return t;
  });
  assert.equal(r.svg, true);
  assert.equal(r.fullBefore, false, 'the secret-bearing link is not printed by default');
  assert.ok(r.fullAfter.includes('#k=secret'));
});

test('uf-system-bar: Back follows the flow; the flow focus scope includes the bar', skip, async () => {
  const r = await ev(async () => {
    const { FocusController, ManualInput } = await import('./src/index.js');
    const host = document.createElement('div');
    host.innerHTML = '<uf-flow id="bar-flow" current="a"><uf-step id="a"><uf-button id="ba" data-flow-go="b">go</uf-button></uf-step><uf-step id="b"><uf-button id="bb">b</uf-button></uf-step></uf-flow>' +
      '<uf-system-bar id="t-bar" flow="bar-flow"><uf-button size="pill" id="p-help" slot="start">Help</uf-button><uf-button size="pill" id="p-music" slot="end">Music</uf-button></uf-system-bar>';
    document.body.appendChild(host);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const bar = document.getElementById('t-bar'); const flow = document.getElementById('bar-flow');
    const back = bar.querySelector('.uf-bar__back');
    const out = { backHidden0: back.hidden };
    flow.go('b'); await new Promise((r) => setTimeout(r, 0));
    out.backHidden1 = back.hidden;
    await new Promise((r) => setTimeout(r, 0));
    out.backText = back.querySelector(':scope > span').textContent; out.glyphIntact = !!back.querySelector('uf-controller-glyph .ufg');
    const fc = new FocusController({ input: new ManualInput() });
    flow.attachFocus(fc);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    out.scope = fc.items.map((e) => e.id);
    back.click(); await new Promise((r) => setTimeout(r, 0));
    out.afterBack = flow.current;
    flow.attachFocus(null); host.remove(); return out;
  });
  assert.equal(r.backHidden0, true, 'no history, no Back');
  assert.equal(r.backHidden1, false);
  assert.equal(r.backText, 'Back');
  assert.equal(r.glyphIntact, true, 'the label never overwrites the glyph');
  assert.deepEqual(r.scope, ['bb', 'p-help', 'p-music']);
  assert.equal(r.afterBack, 'a');
});

// ── kit 0.4: room, garage and end-of-ride pieces ──

test('uf-stat + uf-ledger: values render; ledger totals items unless total is set; balance line', skip, async () => {
  const r = await ev(async () => {
    const l = document.createElement('uf-ledger'); l.heading = 'Coins'; l.unit = 'c'; document.body.appendChild(l);
    l.items = [{ label: 'A', amount: 8 }, { label: 'B', amount: 5 }, { label: 'Multiplier', display: '×1.25' }]; l.balance = 13;
    await new Promise((res) => setTimeout(res, 0));
    const out = { head: l.querySelector('.ul-head').textContent, total: l.querySelector('.ul-total b').textContent, bal: l.querySelector('.ul-balance').textContent, mult: l.querySelectorAll('.ul-row b')[2].textContent };
    l.total = 20; await new Promise((res) => setTimeout(res, 0)); out.head2 = l.querySelector('.ul-head').textContent;
    const s = document.createElement('uf-stat'); s.value = '18s'; s.label = 'Time'; document.body.appendChild(s);
    await new Promise((res) => setTimeout(res, 0));
    out.stat = s.querySelector('.ust-value').textContent; out.aria = s.getAttribute('aria-label');
    l.remove(); s.remove(); return out;
  });
  assert.equal(r.head, '+13 c Coins');
  assert.equal(r.total, '13 c');
  assert.equal(r.bal, 'Wallet: 13 c');
  assert.equal(r.mult, '×1.25', 'a display row shows its text and is not summed');
  assert.equal(r.head2, '+20 c Coins');
  assert.equal(r.stat, '18s');
  assert.equal(r.aria, 'Time: 18s');
});

test('uf-achievement: new shows Unlocked!, progress draws a bar, locked is announced', skip, async () => {
  const r = await ev(async () => {
    const mk = (state, extra = {}) => { const a = document.createElement('uf-achievement'); Object.assign(a, { name: 'X', description: 'D', state, ...extra }); document.body.appendChild(a); return a; };
    const n = mk('new'), p = mk('progress', { progress: 0.4 }), l = mk('locked');
    await new Promise((res) => setTimeout(res, 0));
    const out = { newText: n.querySelector('.ua-new')?.textContent, bar: p.querySelector('.ua-bar i')?.style.width, locked: l.getAttribute('aria-label') };
    [n, p, l].forEach((e) => e.remove()); return out;
  });
  assert.equal(r.newText, 'Unlocked!');
  assert.equal(r.bar, '40%');
  assert.equal(r.locked, 'X (locked)');
});

test('uf-player-card: initials without avatar, stats, kept children; waiting state', skip, async () => {
  const r = await ev(async () => {
    const host = document.createElement('div');
    host.innerHTML = '<uf-player-card id="t-pc" name="Pete Gordon" subtitle="First" badge="P1"><uf-achievement id="t-pc-a" name="A"></uf-achievement></uf-player-card>';
    document.body.appendChild(host);
    const c = document.getElementById('t-pc'); c.stats = [{ value: 42, label: 'Rides' }];
    await new Promise((res) => setTimeout(res, 0));
    const out = { initials: c.querySelector('.upc-av').textContent, stat: c.querySelector('.upc-stat b').textContent, kept: !!c.querySelector('.upc-extra #t-pc-a'), badge: c.querySelector('.upc-badge').textContent };
    c.state = 'waiting'; await new Promise((res) => setTimeout(res, 0)); out.waitingAv = c.querySelector('.upc-av').textContent;
    host.remove(); return out;
  });
  assert.equal(r.initials, 'PG');
  assert.equal(r.stat, '42');
  assert.equal(r.kept, true, 'authored children survive as extra content');
  assert.equal(r.badge, 'P1');
  assert.equal(r.waitingAv, '?');
});

test('tones first / second, and the deprecated kit 0.8 tone names keep the same colours', skip, async () => {
  const r = await ev(async () => {
    const host = document.createElement('div');
    const old = ['captain', 'stoker'];   // the deprecated names a game built on kit 0.8 still passes
    host.innerHTML = ['first', 'second', ...old].map((t) => '<uf-player-controller tone="' + t + '" state="joined"></uf-player-controller><uf-player-card tone="' + t + '" name="N"></uf-player-card>').join('');
    document.body.appendChild(host);
    await new Promise((res) => setTimeout(res, 0));
    const tone = (el) => getComputedStyle(el).getPropertyValue('--_tone').trim();
    const pcs = [...host.querySelectorAll('uf-player-controller')].map(tone);
    const cards = [...host.querySelectorAll('uf-player-card')].map(tone);
    const kept = [...host.querySelectorAll('uf-player-controller')].map((e) => e.tone);
    const root = getComputedStyle(document.documentElement);
    const tokens = ['first', 'second', ...old].map((t) => root.getPropertyValue('--uf-color-' + t).trim());
    host.remove(); return { pcs, cards, kept, tokens };
  });
  assert.equal(r.pcs[0], r.pcs[2]); assert.equal(r.pcs[1], r.pcs[3]); assert.notEqual(r.pcs[0], r.pcs[1]);
  assert.equal(r.cards[0], r.cards[2]); assert.equal(r.cards[1], r.cards[3]); assert.notEqual(r.cards[0], r.cards[1]);
  assert.equal(r.kept[2], 'captain', 'the deprecated name is accepted, not replaced by the default');
  assert.ok(r.tokens[0] && r.tokens[1], 'the tokens exist');
});

test('uf-card row + uf-pips: meta and level pips render; pips announce value of max', skip, async () => {
  const r = await ev(async () => {
    const c = document.getElementById('demo-upgrade');
    const pips = c.querySelector('uf-pips');
    await new Promise((res) => setTimeout(res, 0));
    return { meta: c.querySelector('.uf-card__meta').textContent, on: pips.querySelectorAll('i.on').length, all: pips.querySelectorAll('i').length, aria: pips.getAttribute('aria-label') };
  });
  assert.equal(r.meta, '🪙 40+42 m');
  assert.equal(r.on, 3);
  assert.equal(r.all, 10);
  assert.equal(r.aria, '3 of 10');
});

test('uf-sheet headline + tone: title in the tone, centred headline', skip, async () => {
  const r = await ev(async () => {
    const s = document.getElementById('demo-result'); s.show();
    await new Promise((res) => setTimeout(res, 50));
    const t = s.querySelector('.uf-sheet__title');
    const out = { text: t.textContent, upper: getComputedStyle(t).textTransform, color: getComputedStyle(t).color, accent: getComputedStyle(document.documentElement).getPropertyValue('--uf-color-accent').trim() };
    s.close(); return out;
  });
  assert.equal(r.text, 'You made it!');
  assert.equal(r.upper, 'uppercase');
  assert.equal(r.color, 'rgb(68, 255, 102)', 'accent tone (#44ff66)');
});

test('uf-sheet: a tall body scrolls inside the card; the card never runs off the screen', skip, async () => {
  const r = await ev(async () => {
    const host = document.createElement('div');
    host.innerHTML = '<uf-sheet id="t-tall" heading="Tall" open dismissible="false"><div style="height:3000px">x</div><div slot="actions"><uf-button id="t-tall-ok">OK</uf-button></div></uf-sheet>';
    document.body.appendChild(host);
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    const card = document.querySelector('#t-tall .uf-sheet__card').getBoundingClientRect();
    const ok = document.getElementById('t-tall-ok').getBoundingClientRect();
    const out = { cardBottom: card.bottom, okBottom: ok.bottom, vh: innerHeight };
    host.remove(); return out;
  });
  assert.ok(r.cardBottom <= r.vh, `card bottom ${r.cardBottom} within ${r.vh}`);
  assert.ok(r.okBottom <= r.vh, 'the action row stays on screen');
});

const frames = (n = 2) => ev((k) => new Promise((res) => { const step = (i) => (i ? requestAnimationFrame(() => step(i - 1)) : res()); step(k); }), n);

test('uf-achievement-grid: n of N, sections with counts, earned/locked/progress tiles, select event', skip, async () => {
  const r = await ev(async () => {
    const g = document.getElementById('demo-ach-grid');
    await new Promise((res) => queueMicrotask(res));
    const tiles = [...g.querySelectorAll('.uag-item')];
    let picked = null;
    g.addEventListener('uf-achievement-grid:select', (e) => { picked = e.detail.id; }, { once: true });
    g.tile('boxcars').click();
    return {
      count: g.querySelector('.uag-count').textContent,
      sections: [...g.querySelectorAll('.uag-section-title')].map((t) => t.textContent),
      earned: tiles.filter((t) => t.classList.contains('earned')).map((t) => t.dataset.ach),
      progress: g.tile('full_set').querySelector('.uag-progress')?.textContent,
      buttons: tiles.every((t) => t.tagName === 'BUTTON' && t.getAttribute('aria-label')),
      picked, focusables: g.focusables().length,
    };
  });
  assert.equal(r.count, '3 / 8 Unlocked');
  assert.deepEqual(r.sections, ['Firsts 3/5', 'Streaks 0/3']);
  assert.deepEqual(r.earned, ['first_roll', 'lucky_seven', 'snake_eyes']);
  assert.equal(r.progress, '4/6 doubles');
  assert.ok(r.buttons, 'every badge is a labelled button');
  assert.equal(r.picked, 'boxcars');
  assert.equal(r.focusables, 8);
});

test('uf-achievement-detail: state, kicker, date, progress bar, number and ID', skip, async () => {
  const r = await ev(() => {
    const read = (id) => { const d = document.getElementById(id); return {
      state: d.dataset.state, kicker: d.querySelector('.uad-kicker')?.textContent, status: d.querySelector('.uad-status')?.textContent,
      count: d.querySelector('.uad-count')?.textContent ?? null, id: d.querySelector('.uad-id')?.textContent ?? null, bar: !!d.querySelector('.uad-bar') }; };
    const p = document.getElementById('demo-ach-progress');
    const foot = p.querySelector('.uad-foot');
    const footAfterBar = !!foot && foot.previousElementSibling === p.querySelector('.uad-bar') && foot.nextElementSibling === p.querySelector('.uad-count');
    return { earned: read('demo-ach-earned'), progress: read('demo-ach-progress'), locked: read('demo-ach-locked'), foot: foot?.textContent ?? null, footAfterBar };
  });
  assert.equal(r.foot, 'Best: Table 3 · November 6, 2026');
  const own = await ev(async () => {
    const { detailState } = await import('./src/elements/uf-achievement-detail.js');
    return [detailState({ id: 'x', name: 'X', earnedAt: '2026-11-07 15:00:00', kicker: 'Earned with a friend', status: 'Claim it in the full game' }),
      detailState({ id: 'y', name: 'Y', earnedAt: '2026-11-07 15:00:00' }).kicker];
  });
  assert.deepEqual(own[0], { state: 'earned', kicker: 'Earned with a friend', status: 'Claim it in the full game' }, "an item's own kicker / status win");
  assert.equal(own[1], 'Achievement unlocked');
  assert.ok(r.footAfterBar, 'footHtml sits under the status bar, above "No. n of N"');
  assert.deepEqual(r.earned, { state: 'earned', kicker: 'Achievement unlocked', status: 'Unlocked November 7, 2026', count: 'No. 5 of 22', id: 'first_roll', bar: false });
  assert.equal(r.progress.state, 'progress'); assert.equal(r.progress.status, '4 / 6 doubles'); assert.equal(r.progress.bar, true);
  assert.deepEqual(r.locked, { state: 'locked', kicker: 'Locked', status: 'Not yet', count: null, id: null, bar: false });
});

test('uf-achievement-sheet: grid → card (section heading, ID) → Esc back to the grid on the same badge → Esc closes, focus returns', skip, async () => {
  await ev(() => { document.getElementById('demo-ach-open').focus(); document.getElementById('demo-ach-sheet').show(); });
  await frames(3);
  const opened = await ev(() => { const s = document.getElementById('demo-ach-sheet'); return { open: s.open, active: document.activeElement?.dataset?.ach }; });
  assert.equal(opened.open, true);
  assert.equal(opened.active, 'first_roll', 'focus starts on the first badge');
  await ev(() => document.getElementById('demo-ach-sheet').gridElement.tile('hot_hand').click());
  await page.waitForFunction(() => document.getElementById('demo-ach-sheet').detailOpen, { timeout: 3000 });
  const card = await ev(() => { const s = document.getElementById('demo-ach-sheet'); return {
    heading: s.querySelector('.uas-detail .uf-sheet__title').textContent, id: s.detailElement.querySelector('.uad-id').textContent,
    count: s.detailElement.querySelector('.uad-count').textContent, lifts: document.querySelectorAll('.uas-lift').length }; });
  assert.deepEqual(card, { heading: 'Streaks', id: 'hot_hand', count: 'No. 6 of 8', lifts: 0 });
  await page.keyboard.press('Escape');
  await frames(3);
  const back = await ev(() => { const s = document.getElementById('demo-ach-sheet'); return { open: s.open, detail: s.detailOpen, active: document.activeElement?.dataset?.ach,
    dim: s.querySelector('.uas-list .uf-sheet__body').classList.contains('uas-dim') }; });
  assert.deepEqual(back, { open: true, detail: false, active: 'hot_hand', dim: false }, 'Esc on the card goes back to the grid only');
  await page.keyboard.press('Escape');
  await frames(2);
  const closed = await ev(() => ({ open: document.getElementById('demo-ach-sheet').open, active: document.activeElement?.id }));
  assert.deepEqual(closed, { open: false, active: 'demo-ach-open' });
});

test('uf-achievement-sheet + FocusController: badges are the scope, A opens a card, B goes back to the badge, B again closes', skip, async () => {
  const r = await ev(async () => {
    const { FocusController, ManualInput } = await import('./src/index.js');
    const raf = (n = 3) => new Promise((res) => { const step = (i) => (i ? requestAnimationFrame(() => step(i - 1)) : res()); step(n); });
    const host = document.createElement('div');
    host.innerHTML = '<uf-achievement-sheet id="t-ach"></uf-achievement-sheet>';
    document.body.appendChild(host);
    const s = document.getElementById('t-ach');
    s.achievements = [
      { id: 'a', name: 'A', icon: '🅰️', earned: true }, { id: 'b', name: 'B', icon: '🅱️' }, { id: 'c', name: 'C', icon: '©️' },
    ];
    const input = new ManualInput();
    let outerBack = 0;
    const fc = new FocusController({ input, onBack: () => outerBack++ });
    s.attachFocus(fc);
    const tap = async (k) => { input.press(k); fc.poll(); input.release(k); fc.poll(); await raf(); };
    s.show(); await raf();
    const out = { scope: fc.items.map((el) => el.dataset.ach || el.className), first: fc.focusedEl?.dataset.ach };
    await tap('right');
    out.moved = fc.focusedEl?.dataset.ach;
    await tap('a');
    await new Promise((res) => setTimeout(res, 800));
    out.cardOpen = s.detailOpen; out.cardId = s.detailId;
    await tap('b');
    out.afterB = { card: s.detailOpen, grid: s.open, focus: fc.focusedEl?.dataset.ach };
    await tap('b');
    out.afterB2 = { grid: s.open, outerBack };
    host.remove();
    return out;
  });
  assert.deepEqual(r.scope.filter((x) => x.length === 1), ['a', 'b', 'c'], 'every badge (plus the sheet Close) is in scope');
  assert.equal(r.first, 'a');
  assert.equal(r.moved, 'b');
  assert.equal(r.cardOpen, true); assert.equal(r.cardId, 'b');
  assert.deepEqual(r.afterB, { card: false, grid: true, focus: 'b' });
  assert.deepEqual(r.afterB2, { grid: false, outerBack: 0 }, 'B closed the sheet, not the page behind it');
});

test('uf-person: picture, sign-in badge and name; uf-player-controller and uf-controller-roster show it next to the controller', skip, async () => {
  const r = await ev(async () => {
    const raf = () => new Promise((res) => requestAnimationFrame(() => res(null)));
    const p = document.createElement('uf-person');
    Object.assign(p, { name: 'Sam <b>', pic: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', source: 'discord' });
    document.body.appendChild(p); await raf();
    const out = {
      name: p.querySelector('.uf-person__name')?.textContent,
      img: !!p.querySelector('.uf-person__pic img'),
      badge: p.querySelector('.uf-person__src')?.getAttribute('aria-label'),
      title: p.title,
    };
    p.pic = ''; p.source = 'steam'; await raf();
    out.bare = !!p.querySelector('.uf-person__pic--bare .uf-person__src') && !p.querySelector('img');
    out.steam = p.querySelector('.uf-person__src')?.getAttribute('aria-label');
    p.source = ''; await raf();
    out.plain = p.innerHTML.indexOf('uf-person__pic') === -1;
    p.remove();
    const seat = document.createElement('uf-player-controller');
    Object.assign(seat, { position: 'Player 2', who: 'Sam', state: 'joined', dev: 'DualSense' });
    document.body.appendChild(seat); await raf();
    out.seatPlain = !seat.querySelector('uf-person');
    seat.source = 'discord'; await raf();
    out.seatPerson = seat.querySelector('.uf-player-controller__who uf-person')?.getAttribute('name');
    seat.remove();
    const ro = document.createElement('uf-controller-roster');
    document.body.appendChild(ro);
    ro.rows = [{ key: 'p2', shortName: 'DualSense', state: 'seated', player: 2, person: { name: 'Sam', source: 'discord' } }, { key: 'x', shortName: 'Switch Pro', state: 'connected' }];
    await raf();
    const chips = [...ro.querySelectorAll('.ucr-chip')];
    out.chip = { person: chips[0].querySelector('uf-person')?.getAttribute('name'), pad: chips[0].querySelector('em')?.textContent, other: !chips[1].querySelector('uf-person') };
    ro.rows = [{ key: 'p2', shortName: 'DualSense', state: 'seated', player: 2, person: null }, { key: 'x', shortName: 'Switch Pro', state: 'connected' }];
    await raf();
    out.signedOut = !ro.querySelector('uf-person');
    ro.remove();
    return out;
  });
  assert.equal(r.name, 'Sam <b>', 'the name is text, never markup');
  assert.equal(r.img, true); assert.equal(r.badge, 'Discord'); assert.equal(r.title, 'Sam <b> · Discord');
  assert.equal(r.bare, true, 'no picture: the badge alone'); assert.equal(r.steam, 'Steam');
  assert.equal(r.plain, true, 'no picture, no source: just the name');
  assert.equal(r.seatPlain, true, 'a uf-player-controller without pic/source is unchanged');
  assert.equal(r.seatPerson, 'Sam');
  assert.deepEqual(r.chip, { person: 'Sam', pad: 'DualSense', other: true });
  assert.equal(r.signedOut, true, 'a row that loses its person re-renders without it');
});
