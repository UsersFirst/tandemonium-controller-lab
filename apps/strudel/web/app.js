// Advent of Strudel in the browser: calendar, puzzle, Strudel editor, and the checker.
// The <strudel-editor> element comes from @strudel/repl (loaded in index.html); its
// engine evaluates the code, and lib/check.mjs (shared with the CLI) compares events.
import { events, compare, describe, strudelLink, playbackCode } from './lib/check.mjs';
import { renderMarkdown } from './markdown.js';
import { startHubTv } from './hub-tv.js';

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};

// ---- Saved state: stars and code, in this browser only ----
const STORE = 'advent-of-strudel:v1';
const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; } };
const state = Object.assign({ stars: {}, code: {}, stats: {} }, load());
const persist = () => localStorage.setItem(STORE, JSON.stringify(state));
const starsFor = (d) => state.stars[pad(d)] ?? [];
const hasStar = (d, p) => starsFor(d).includes(String(p));
const totalStars = () => Object.values(state.stars).reduce((n, s) => n + s.length, 0);
const showStarCount = () => { $('star-count').textContent = totalStars(); };

// The 50th star can't be earned by a check: as in Advent of Code, it lights by itself
// once the other 49 are in. Returns true the moment it is granted.
const FINAL_DAY = 25;
const OTHER_STARS = 49;
const otherStars = () => totalStars() - (hasStar(FINAL_DAY, 2) ? 1 : 0);
function grantFinalStar() {
  if (hasStar(FINAL_DAY, 2) || otherStars() < OTHER_STARS) return false;
  const k = pad(FINAL_DAY);
  state.stars[k] = [...new Set([...(state.stars[k] ?? []), '2'])].sort();
  persist();
  return true;
}

// ---- Analytics: House Tandem's cookieless PostHog (../js/ht-analytics.js). Counts and ids
// only; the player's code is never sent. No-op when the loader is missing or opted out.
const track = (name, props = {}) => window.HT?.track(`strudel_${name}`, props);
const daysStarted = () => Object.keys(state.stats).map((k) => k.slice(0, 2)).filter((d, i, a) => a.indexOf(d) === i).length;
// Per-part tallies kept with the save, so a star can report how it was earned.
function stats() {
  const k = codeKey();
  return (state.stats[k] ??= { attempts: 0, listens: 0, plays: 0, opened: Date.now() });
}
const where = () => ({ day: dayNum, part: Number(part) });

const fetchText = (path) => fetch(path).then((r) => (r.ok ? r.text() : null));
const fetchJson = (path) => fetch(path).then((r) => (r.ok ? r.json() : null));

// ---- Calendar ----
async function showCalendar() {
  const index = (await fetchJson('./days/index.json')) ?? [];
  const written = new Map(index.map((d) => [d.day, d]));
  const tiles = [];
  for (let d = 1; d <= 25; d++) {
    const info = written.get(d);
    const got = starsFor(d).length;
    if (!info) {
      tiles.push(el('div', { className: 'tile soon' }, el('span', { className: 'num', textContent: d }),
        el('span', { className: 'name', textContent: 'Coming soon' })));
      continue;
    }
    tiles.push(el('a', { className: 'tile', href: `?day=${d}`, ariaLabel: `Day ${d}: ${info.title}, ${got} of 2 stars` },
      el('span', { className: 'num', textContent: d }),
      el('span', { className: 'name', textContent: info.title }),
      el('span', { className: 'got', textContent: '★'.repeat(got) + '☆'.repeat(2 - got) })));
  }
  $('grid').replaceChildren(...tiles);
  $('calendar').hidden = false;
  wireOptOut();
  track('calendar_view', { stars_total: totalStars(), days_started: daysStarted(), days_written: index.length });
}

// The lab's own analytics switch (opt-out is per site, so housetandem.com's button can't reach here).
function wireOptOut() {
  const btn = $('ht-optout');
  if (!window.HT || !btn) return;
  if (navigator.globalPrivacyControl === true) {
    $('ht-optout-status').textContent = "Your browser's Global Privacy Control signal keeps analytics off.";
    return;
  }
  const show = () => {
    const off = window.HT.isOptedOut();
    btn.textContent = off ? 'Turn analytics back on' : 'Turn off analytics';
    $('ht-optout-status').textContent = off ? 'Analytics are off in this browser.' : '';
  };
  btn.hidden = false;
  btn.onclick = () => { if (window.HT.isOptedOut()) window.HT.optIn(); else window.HT.optOut(); show(); };
  show();
}

// ---- Day ----
let day, dayNum, part = '1', repl, lastEvalError;
let loadedKey = null; // the day-part whose code is in the editor; nothing is saved until one is

const codeKey = () => `${pad(dayNum)}-${part}`;

async function showDay(n) {
  dayNum = n;
  const base = `./days/day${pad(n)}/`;
  const [info, targets, intro] = await Promise.all([
    fetchJson(base + 'day.json'), fetchJson(base + 'targets.json'), fetchText(base + 'README.md'),
  ]);
  if (!info || !targets || !intro) { track('day_missing', { day: n }); location.search = ''; return; }
  // The last day has one part and an epilogue for the 50th star, not a Part Two.
  const [partTwo, epilogue] = await Promise.all([
    info.parts['2'] ? fetchText(base + 'part2.md') : null,
    info.finalStar ? fetchText(base + 'epilogue.md') : null,
  ]);
  day = { info, targets, intro, partTwo, epilogue, starters: {} };
  for (const p of Object.keys(info.parts)) day.starters[p] = (await fetchText(base + `part${p}.strudel`)) ?? '';
  document.title = `Day ${n}: ${info.title} · Advent of Strudel`;
  $('day').hidden = false;
  mountEditor();
  const want = new URLSearchParams(location.search).get('part');
  selectPart(want === '2' && hasStar(n, 1) && info.parts['2'] ? '2' : '1');
  track('day_open', { day: n, stars_day: starsFor(n).length, stars_total: totalStars(), returning: Boolean(state.stats[`${pad(n)}-1`]) });
}

function renderPuzzle() {
  const nodes = renderMarkdown(day.intro);
  if (day.partTwo) {
    if (hasStar(dayNum, 1)) nodes.push(...renderMarkdown(day.partTwo));
    else nodes.push(el('p', { className: 'locked', textContent: 'Part Two opens when you earn the first star.' }));
  }
  if (day.info.finalStar) {
    if (hasStar(dayNum, 2) && day.epilogue) nodes.push(...renderMarkdown(day.epilogue));
    else nodes.push(el('p', { className: 'locked',
      textContent: `The fiftieth star can't be earned here. It lights by itself when the other ${OTHER_STARS} are in. You have ${otherStars()}.` }));
  }
  $('puzzle').replaceChildren(...nodes);
}

function mountEditor() {
  if (repl) return;
  const host = $('editor-host');
  repl = document.createElement('strudel-editor');
  repl.addEventListener('update', (e) => { lastEvalError = e.detail?.evalError; });
  host.append(repl); // the element adds its editor right after itself, inside host
  // ctrl/cmd+enter in the editor plays too; count it like the button.
  host.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { stats().plays++; track('play', { ...where(), via: 'keyboard' }); }
  });
  sizeEditor();
  addEventListener('resize', sizeEditor);
}

const editorCode = () => repl?.editor?.code ?? '';

// The editor finishes starting up asynchronously and resets its text when it does, so
// code set too early is lost. Set it now, then re-apply until it sticks (up to ~5 s),
// unless the player has started typing.
let pendingCode = null;
function setEditorCode(code) {
  pendingCode = code;
  repl.setAttribute('code', code);
  repl.editor?.setCode(code);
  let tries = 25;
  const settle = () => {
    if (pendingCode !== code) return;
    const now = editorCode();
    if (now === code) { pendingCode = null; return; }
    repl.editor?.setCode(code);
    if (--tries > 0) setTimeout(settle, 200); else pendingCode = null;
  };
  setTimeout(settle, 200);
}

// Match the editor's text to the page's (the lab's sizes grow with the screen).
function sizeEditor() {
  const px = Math.round(parseFloat(getComputedStyle(document.body).fontSize));
  if (repl?.editor && px) repl.editor.updateSettings({ ...repl.settings, fontSize: px });
}

function saveCode() {
  // Never save a half-loaded editor, or one holding another part's code.
  if (!repl?.editor || !day || pendingCode !== null || loadedKey !== codeKey()) return;
  state.code[codeKey()] = editorCode();
  persist();
}

function refreshChrome() {
  const p = part;
  const twoOpen = hasStar(dayNum, 1) && day.info.parts['2'];
  $('tab-1').classList.toggle('on', p === '1');
  $('tab-2').classList.toggle('on', p === '2');
  $('tab-2').disabled = !twoOpen;
  $('tab-2').textContent = day.info.finalStar ? `50th star ${hasStar(dayNum, 2) ? '★' : '🔒'}`
    : twoOpen ? `Part Two${hasStar(dayNum, 2) ? ' ★' : ''}` : 'Part Two 🔒';
  $('tab-1').textContent = `Part One${hasStar(dayNum, 1) ? ' ★' : ''}`;
  renderPuzzle();
}

function selectPart(p) {
  saveCode();
  part = p;
  refreshChrome();
  $('result').hidden = true;
  setEditorCode(state.code[codeKey()] || day.starters[p]);
  loadedKey = codeKey();
  stats();
  history.replaceState(null, '', `?day=${dayNum}${p === '2' ? '&part=2' : ''}`);
}

async function evaluateQuietly(code) {
  lastEvalError = undefined;
  // autostart off: evaluate for the checker without starting playback.
  const pattern = await repl.editor.repl.evaluate(code, false, false);
  if (!pattern || lastEvalError) throw lastEvalError ?? new Error('The code did not end in a pattern.');
  return pattern;
}

function showResult(kind, title, ...body) {
  const box = $('result');
  box.className = `result ${kind}`;
  box.replaceChildren(el('h3', { textContent: title }), ...body);
  box.hidden = false;
}

function eventList(label, list) {
  if (!list.length) return [];
  const items = list.slice(0, 8).map((e) => el('li', { textContent: describe(e) }));
  if (list.length > 8) items.push(el('li', { textContent: `… and ${list.length - 8} more` }));
  return [el('div', { className: 'label', textContent: `${label} (${list.length})` }), el('ul', {}, ...items)];
}

async function check() {
  saveCode();
  const spec = day.info.parts[part];
  const target = day.targets[part];
  let actual;
  try {
    actual = events(await evaluateQuietly(editorCode()), { cycles: target.cycles, keys: spec.keys });
  } catch (err) {
    stats().attempts++;
    persist();
    track('check', { ...where(), ok: false, error: true, attempt: stats().attempts });
    showResult('bad', "Your code didn't run", el('p', { textContent: err.message }));
    return;
  }
  const { ok, missing, extra } = compare(target.events, actual);
  const st = stats();
  st.attempts++;
  const firstStar = ok && !hasStar(dayNum, part);
  track('check', { ...where(), ok, error: false, attempt: st.attempts, missing: missing.length, extra: extra.length,
    events_mine: actual.length, events_target: target.events.length });
  if (firstStar) {
    track('star', { ...where(), attempts: st.attempts, listens: st.listens, plays: st.plays,
      minutes: Math.round((Date.now() - st.opened) / 6000) / 10, stars_total: totalStars() + 1 });
  }
  persist();
  if (!ok) {
    showResult('bad', 'Not quite',
      el('p', { textContent: `Checked ${target.cycles} cycle(s) of ${spec.keys.join(', ')}. Your pattern made ${actual.length} event(s); the target has ${target.events.length}.` }),
      ...eventList('Missing from yours', missing), ...eventList('Extra in yours', extra));
    return;
  }
  const k = pad(dayNum);
  state.stars[k] = [...new Set([...(state.stars[k] ?? []), part])].sort();
  persist();
  const fifty = grantFinalStar();
  if (fifty) track('final_star', { ...where(), stars_total: totalStars() });
  showStarCount();
  const next = part === '1' && day.info.parts['2']
    ? el('button', { className: 'btn', type: 'button', textContent: 'On to Part Two →', onclick: () => selectPart('2') })
    : el('a', { className: 'btn', href: './', textContent: 'Back to the calendar' });
  showResult('ok', `★ That's the right sound! Part ${part === '1' ? 'One' : 'Two'} done.`,
    el('p', {}, 'Share it: ', el('a', { href: strudelLink(editorCode()), target: '_blank', rel: 'noopener', textContent: 'open your pattern in strudel.cc',
      onclick: () => track('share_click', where()) })),
    ...(fifty ? [el('p', {}, el('strong', { textContent: '★ That was the 49th. The fiftieth star has lit by itself: ' }),
      dayNum === FINAL_DAY ? 'read on, above.' : el('a', { href: `?day=${FINAL_DAY}`, textContent: 'go and look at the tower.' }))] : []),
    next);
  refreshChrome();
}

async function hearTarget() {
  wakeAudio();
  const target = day.targets[part];
  stats().listens++;
  persist();
  track('listen_target', { ...where(), listens: stats().listens });
  await repl.editor.repl.evaluate(playbackCode(target.events, target.cycles, day.info.parts[part].playback), true);
}

// Phones suspend audio (screen lock, switching apps, a call) and Strudel only unlocks it
// on the very first mousedown, so resume it on every tap. Safari's audio session set to
// "playback" also lets it sound with the ringer switch on silent.
function wakeAudio() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    const ctx = window.getAudioContext?.();
    if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
  } catch { /* Strudel not loaded yet */ }
}

function wire() {
  for (const type of ['pointerdown', 'touchend', 'keydown']) document.addEventListener(type, wakeAudio, true);
  $('tab-1').onclick = () => selectPart('1');
  $('tab-2').onclick = () => { selectPart('2'); track('part_select', where()); };
  $('play').onclick = () => { wakeAudio(); saveCode(); stats().plays++; track('play', { ...where(), via: 'button' }); repl.editor.evaluate(); };
  $('stop').onclick = () => { track('stop', where()); repl.editor.stop(); };
  $('target').onclick = hearTarget;
  $('check').onclick = check;
  $('reset').onclick = () => { track('reset', where()); setEditorCode(day.starters[part]); saveCode(); };
  $('open').onclick = (e) => { track('open_in_strudel', where()); e.currentTarget.href = strudelLink(editorCode()); };
  setInterval(saveCode, 2000);
  addEventListener('pagehide', saveCode);
}

grantFinalStar();
showStarCount();
const n = Number(new URLSearchParams(location.search).get('day'));
const onDay = Number.isInteger(n) && n >= 1 && n <= 25;
if (onDay) { wire(); showDay(n); } else showCalendar();

// Opened from House Tandem Games on a TV: the hub's phones move the focus here (hub-tv.js).
// Back on a day goes to the calendar; Back on the calendar goes back to the games hub.
startHubTv({ onBack: () => { if (!onDay) return false; location.href = './'; return true; }, track });
