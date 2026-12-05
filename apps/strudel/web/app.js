// Advent of Strudel in the browser: calendar, puzzle, Strudel editor, and the checker.
// The <strudel-editor> element comes from @strudel/repl (loaded in index.html); its
// engine evaluates the code, and lib/check.mjs (shared with the CLI) compares events.
import { events, compare, describe, strudelLink, playbackCode } from './lib/check.mjs';
import { renderMarkdown } from './markdown.js';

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
const state = Object.assign({ stars: {}, code: {} }, load());
const persist = () => localStorage.setItem(STORE, JSON.stringify(state));
const starsFor = (d) => state.stars[pad(d)] ?? [];
const hasStar = (d, p) => starsFor(d).includes(String(p));
const totalStars = () => Object.values(state.stars).reduce((n, s) => n + s.length, 0);
const showStarCount = () => { $('star-count').textContent = totalStars(); };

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
    tiles.push(el('a', { className: 'tile', href: `?day=${d}` },
      el('span', { className: 'num', textContent: d }),
      el('span', { className: 'name', textContent: info.title }),
      el('span', { className: 'got', textContent: '★'.repeat(got) + '☆'.repeat(2 - got) })));
  }
  $('grid').replaceChildren(...tiles);
  $('calendar').hidden = false;
}

// ---- Day ----
let day, dayNum, part = '1', repl, lastEvalError;
let loadedKey = null; // the day-part whose code is in the editor; nothing is saved until one is

const codeKey = () => `${pad(dayNum)}-${part}`;

async function showDay(n) {
  dayNum = n;
  const base = `./days/day${pad(n)}/`;
  const [info, targets, intro, partTwo] = await Promise.all([
    fetchJson(base + 'day.json'), fetchJson(base + 'targets.json'),
    fetchText(base + 'README.md'), fetchText(base + 'part2.md'),
  ]);
  if (!info || !targets || !intro) { location.search = ''; return; }
  day = { info, targets, intro, partTwo, starters: {} };
  for (const p of Object.keys(info.parts)) day.starters[p] = (await fetchText(base + `part${p}.strudel`)) ?? '';
  document.title = `Day ${n}: ${info.title} · Advent of Strudel`;
  $('day').hidden = false;
  mountEditor();
  const want = new URLSearchParams(location.search).get('part');
  selectPart(want === '2' && hasStar(n, 1) ? '2' : '1');
}

function renderPuzzle() {
  const nodes = renderMarkdown(day.intro);
  if (day.partTwo) {
    if (hasStar(dayNum, 1)) nodes.push(...renderMarkdown(day.partTwo));
    else nodes.push(el('p', { className: 'locked', textContent: 'Part Two opens when you earn the first star.' }));
  }
  $('puzzle').replaceChildren(...nodes);
}

function mountEditor() {
  if (repl) return;
  const host = $('editor-host');
  repl = document.createElement('strudel-editor');
  repl.addEventListener('update', (e) => { lastEvalError = e.detail?.evalError; });
  host.append(repl); // the element adds its editor right after itself, inside host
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
  $('tab-2').textContent = twoOpen ? `Part Two${hasStar(dayNum, 2) ? ' ★' : ''}` : 'Part Two 🔒';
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
    showResult('bad', "Your code didn't run", el('p', { textContent: err.message }));
    return;
  }
  const { ok, missing, extra } = compare(target.events, actual);
  if (!ok) {
    showResult('bad', 'Not quite',
      el('p', { textContent: `Checked ${target.cycles} cycle(s) of ${spec.keys.join(', ')}. Your pattern made ${actual.length} event(s); the target has ${target.events.length}.` }),
      ...eventList('Missing from yours', missing), ...eventList('Extra in yours', extra));
    return;
  }
  const k = pad(dayNum);
  state.stars[k] = [...new Set([...(state.stars[k] ?? []), part])].sort();
  persist();
  showStarCount();
  const next = part === '1' && day.info.parts['2']
    ? el('button', { className: 'btn', type: 'button', textContent: 'On to Part Two →', onclick: () => selectPart('2') })
    : el('a', { className: 'btn', href: './', textContent: 'Back to the calendar' });
  showResult('ok', `★ That's the right sound! Part ${part === '1' ? 'One' : 'Two'} done.`,
    el('p', {}, 'Share it: ', el('a', { href: strudelLink(editorCode()), target: '_blank', rel: 'noopener', textContent: 'open your pattern in strudel.cc' })),
    next);
  refreshChrome();
}

async function hearTarget() {
  const target = day.targets[part];
  await repl.editor.repl.evaluate(playbackCode(target.events, target.cycles, day.info.parts[part].playback), true);
}

function wire() {
  $('tab-1').onclick = () => selectPart('1');
  $('tab-2').onclick = () => selectPart('2');
  $('play').onclick = () => { saveCode(); repl.editor.evaluate(); };
  $('stop').onclick = () => repl.editor.stop();
  $('target').onclick = hearTarget;
  $('check').onclick = check;
  $('reset').onclick = () => { setEditorCode(day.starters[part]); saveCode(); };
  $('open').onclick = (e) => { e.currentTarget.href = strudelLink(editorCode()); };
  setInterval(saveCode, 2000);
  addEventListener('pagehide', saveCode);
}

showStarCount();
const n = Number(new URLSearchParams(location.search).get('day'));
if (Number.isInteger(n) && n >= 1 && n <= 25) { wire(); showDay(n); } else showCalendar();
