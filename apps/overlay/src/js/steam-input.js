// Steam Input check window. Renders core's steamInputCheck() report for the
// controllers actually here, or for a canned case (the scenarios below), so the
// same screen a game shows can be seen and tested without Steam.
//
// On real hardware: add the lab to Steam as a non-Steam game and launch it from
// Steam. The lab has no Steamworks, so it cannot ask Steam what each virtual
// XInput pad really is; the "really is" picker next to each XInput pad stands in
// for Steam's slot map. Everything else (which pads the Gamepad API shows, which
// controllers WebHID still reads while Steam holds them) is live.

import { ControllerManager, steamInputCheck, steamInputCheckText, parseSteamLaunch, STEAM_INPUT_TYPE_NAMES } from '@usersfirst/controller-core';

const api = window.electronAPI;
const $ = (id) => document.getElementById(id);

const XINPUT = 'Xbox 360 Controller (XInput STANDARD GAMEPAD)';
const PLAYTEST = parseSteamLaunch({ SteamAppId: '4510250', EnableConfiguratorSupport: '1' });
const fake = (o) => ({ kind: 'gamepad', available: true, entry: null, steamSlot: null, connection: 'gamepad', sources: [{ kind: 'gamepad' }], ...o });
const hidDualSense = { driver: { entry: { protocol: 'dualsense', capabilities: { gyro: true } } } };

/** Canned cases: the inputs steamInputCheck() takes. `live` reads this machine. */
const SCENARIOS = {
  live: { label: 'This machine, live' },
  held: {
    label: 'Replay: DualSense held by Steam (the playtest report)',
    steamMap: [{ index: 0, handle: '100', type: '13' }], launch: PLAYTEST,
    pads: [{ index: 0, id: XINPUT }],
    controllers: [fake({ key: 'u1', identity: { name: 'DualSense (Steam Input)' }, steamSlot: { index: 0, handle: '100', type: '13' } })],
  },
  webhid: {
    label: 'Replay: DualSense read over WebHID under Steam (fixed)',
    steamMap: [], launch: parseSteamLaunch({ SteamAppId: '4510250', EnableConfiguratorSupport: '0' }),
    pads: [{ index: 0, id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)' }],
    controllers: [fake({ key: 'u1', kind: 'webhid', identity: { name: 'Sony DualSense' }, entry: hidDualSense, connection: 'bluetooth', sources: [{ kind: 'webhid' }, { kind: 'gamepad' }] })],
  },
  twin: {
    label: 'Replay: DualSense on WebHID, Steam also mirrors it',
    steamMap: [{ index: 0, handle: '100', type: '13' }], launch: PLAYTEST,
    pads: [{ index: 0, id: XINPUT }],
    controllers: [fake({ key: 'u1', kind: 'webhid', identity: { name: 'Sony DualSense' }, entry: hidDualSense, connection: 'usb', steamSlot: { index: 0, handle: '100', type: '13' }, sources: [{ kind: 'webhid' }, { kind: 'steam-xinput' }] })],
  },
  steamController: {
    label: 'Replay: Steam Controller and an Xbox pad under Steam',
    steamMap: [{ index: 0, handle: '100', type: '14' }, { index: 1, handle: '101', type: '3' }], launch: parseSteamLaunch({ SteamAppId: '4510250', EnableConfiguratorSupport: '2' }),
    pads: [{ index: 0, id: XINPUT }, { index: 1, id: XINPUT }],
    controllers: [
      fake({ key: 'u1', identity: { name: 'Steam Controller' }, steamSlot: { index: 0, handle: '100', type: '14' } }),
      fake({ key: 'u2', identity: { name: 'Xbox Wireless (BT)' }, steamSlot: { index: 1, handle: '101', type: '3' } }),
    ],
  },
  notSteam: { label: 'Replay: not under Steam', steamMap: null, launch: parseSteamLaunch({}), pads: [], controllers: [] },
};

// ── Live sources ──
const manager = new ControllerManager({ maxPlayerControllerSlots: 4 });
manager.bindPlayerControllerSlotOnPress = false;   // this window only looks
let launch = parseSteamLaunch({});
/** Gamepad index → Steam type the user picked for that XInput pad ('' = not said). */
const saidType = new Map();

function liveSteamMap(pads) {
  const xinput = pads.filter((p) => p && /xinput/i.test(p.id)).sort((a, b) => a.index - b.index);
  const said = xinput.filter((p) => saidType.get(p.index));
  // The map stands for Steam's: only sound when every XInput pad has been named.
  if (said.length && said.length === xinput.length) return xinput.map((p, k) => ({ index: k, handle: String(100 + k), type: saidType.get(p.index) }));
  return launch.underSteam ? [] : null;
}

function liveInputs() {
  const pads = Array.from((navigator.getGamepads && navigator.getGamepads()) || []).filter(Boolean);
  manager.setSteamInputMap(liveSteamMap(pads));
  manager.ingestFrame(pads, performance.now());
  return { report: manager.steamInputCheck({ pads, launch, appName: 'the game' }), pads };
}

// ── Render ── (built as DOM nodes, never innerHTML: names come from devices)
/** el('td', { className: 'dim' }, 'text', node, …) */
function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.flat().filter((k) => k != null && k !== false).map((k) => (k instanceof Node ? k : String(k))));
  return n;
}
const span = (className, text) => el('span', { className }, text);
const GYRO_LABEL = {
  'webhid': () => span('ok', 'ours (WebHID)'),
  'steam-layout': () => 'Steam\'s layout (on the left stick)',
  'held-by-steam': () => span('warn', 'none: Steam Input holds it'),
  'none': () => span('dim', 'none'),
};
const table = (head, rows) => rows.length
  ? el('table', {}, el('thead', {}, el('tr', {}, head.map((h) => el('th', {}, h)))),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, c))))))
  : el('div', { className: 'empty' }, 'None.');

let lastSig = '';
let lastReport = null;
function render() {
  const key = $('scenario').value;
  const sc = SCENARIOS[key];
  const live = key === 'live';
  const report = live ? liveInputs().report : steamInputCheck({ ...sc, appName: 'Tandemonium' });
  lastReport = report;
  const sig = JSON.stringify([key, report, [...saidType]]);
  if (sig === lastSig) return;
  lastSig = sig;

  const l = report.launch;
  $('launch').textContent = !l || !l.underSteam ? 'Launch: not started by Steam.'
    : `Launch: Steam app ${l.appId || '?'}`
      + (l.steamInputFor ? ` · Steam Input on for: ${Object.entries(l.steamInputFor).filter(([, on]) => on).map(([k]) => k).join(', ') || 'nothing'}` : ' · Steam did not say which types it holds');

  const v = $('verdict');
  v.dataset.verdict = report.verdict;
  const copied = span('dim', '');
  const copy = el('button', { id: 'copy', onclick: async () => {
    try { await navigator.clipboard.writeText(steamInputCheckText(lastReport)); copied.textContent = 'Copied.'; }
    catch { copied.textContent = 'Could not copy.'; }
  } }, 'Copy report');
  let open = null;
  if (report.verdict === 'steam-holds-gyro') {
    open = el('button', { id: 'open-steam', onclick: () => { if (api && api.openSteamUrl) api.openSteamUrl(report.settingsUrl); else location.href = report.settingsUrl; } },
      'Open Steam\'s controller settings');
    if (!report.settingsUrl) { open.disabled = true; open.title = 'No Steam app id in this launch'; }
  }
  v.replaceChildren(el('b', {}, report.summary),
    report.steps.length ? el('ol', {}, report.steps.map((x) => el('li', {}, x))) : null,
    el('div', { className: 'acts' }, open, copy, copied));

  $('slots').replaceChildren(table(['Slot', 'Steam says', 'Loses tilt steering when held'],
    report.slots.map((x) => [x.index, [x.typeName, ' ', span('dim', `[${x.type}]`)], x.losesGyro ? span('warn', 'yes') : span('dim', 'no')])));
  $('controllers').replaceChildren(table(['Controller', 'Reaches the page by', 'Steam says', 'Tilt steering'],
    report.controllers.map((c) => [[c.name, c.available ? null : [' ', span('dim', '(unavailable)')]],
      [c.sources.join(' + ') || '-', ' ', span('dim', c.connection)], c.steamTypeName || '—', (GYRO_LABEL[c.gyro] || GYRO_LABEL.none)()])));
  const typeSelect = (p) => {
    const cur = saidType.get(p.index) || '';
    const sel = el('select', { onchange: () => { saidType.set(p.index, sel.value); lastSig = ''; render(); } },
      el('option', { value: '' }, 'not said'),
      ['13', '5', '10', '3', '14'].map((t) => el('option', { value: t, selected: cur === t }, STEAM_INPUT_TYPE_NAMES[t])));
    sel.dataset.pad = String(p.index);
    return sel;
  };
  $('pads').replaceChildren(table(['#', 'Id', live ? 'Really is (stands in for Steam)' : ''],
    report.pads.map((p) => [p.index, p.id, live && p.xinput ? typeSelect(p) : (p.xinput ? span('dim', 'XInput: no real name') : '')])));
}

const scenarioEl = $('scenario');
scenarioEl.replaceChildren(...Object.entries(SCENARIOS).map(([k, x]) => el('option', { value: k }, x.label)));
const want = new URLSearchParams(location.search).get('show');
if (want && SCENARIOS[want]) scenarioEl.value = want;
scenarioEl.onchange = () => { lastSig = ''; render(); };

(async () => {
  if (api && api.getSteamLaunch) { try { launch = parseSteamLaunch(await api.getSteamLaunch()); } catch { /* keep the default */ } }
  if (navigator.hid) { try { await manager.autoPoolApprovedHid(); manager.wireHidHotplug(); } catch { /* Gamepad API only */ } }
  render();
  setInterval(render, 250);
})();
