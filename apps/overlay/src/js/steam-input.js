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
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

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

// ── Render ──
const GYRO_LABEL = {
  'webhid': '<span class="ok">ours (WebHID)</span>',
  'steam-layout': 'Steam\'s layout (on the left stick)',
  'held-by-steam': '<span class="warn">none: Steam Input holds it</span>',
  'none': '<span class="dim">none</span>',
};
const table = (head, rows) => rows.length
  ? `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  : '<div class="empty">None.</div>';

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
  v.innerHTML = `<b>${esc(report.summary)}</b>`
    + (report.steps.length ? `<ol>${report.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '')
    + `<div class="acts">`
    + (report.verdict === 'steam-holds-gyro' ? `<button id="open-steam"${report.settingsUrl ? '' : ' disabled title="No Steam app id in this launch"'}>Open Steam's controller settings</button>` : '')
    + `<button id="copy">Copy report</button><span id="copied" class="dim"></span></div>`;
  const open = $('open-steam');
  if (open) open.onclick = () => { if (api && api.openSteamUrl) api.openSteamUrl(report.settingsUrl); else location.href = report.settingsUrl; };
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(steamInputCheckText(lastReport)); $('copied').textContent = 'Copied.'; }
    catch { $('copied').textContent = 'Could not copy.'; }
  };

  $('slots').innerHTML = table(['Slot', 'Steam says', 'Loses tilt steering when held'],
    report.slots.map((s) => [s.index, `${esc(s.typeName)} <span class="dim">[${esc(s.type)}]</span>`, s.losesGyro ? '<span class="warn">yes</span>' : '<span class="dim">no</span>']));
  $('controllers').innerHTML = table(['Controller', 'Reaches the page by', 'Steam says', 'Tilt steering'],
    report.controllers.map((c) => [esc(c.name) + (c.available ? '' : ' <span class="dim">(unavailable)</span>'),
      `${esc(c.sources.join(' + ') || '-')} <span class="dim">${esc(c.connection)}</span>`, esc(c.steamTypeName || '—'), GYRO_LABEL[c.gyro]]));
  const typeOptions = (cur) => ['<option value="">not said</option>']
    .concat(['13', '5', '10', '3', '14'].map((t) => `<option value="${t}"${cur === t ? ' selected' : ''}>${esc(STEAM_INPUT_TYPE_NAMES[t])}</option>`)).join('');
  $('pads').innerHTML = table(['#', 'Id', live ? 'Really is (stands in for Steam)' : ''],
    report.pads.map((p) => [p.index, esc(p.id),
      live && p.xinput ? `<select data-pad="${p.index}">${typeOptions(saidType.get(p.index) || '')}</select>` : (p.xinput ? '<span class="dim">XInput: no real name</span>' : '')]));
  for (const sel of $('pads').querySelectorAll('select[data-pad]')) {
    sel.onchange = () => { saidType.set(Number(sel.dataset.pad), sel.value); lastSig = ''; render(); };
  }
}

const scenarioEl = $('scenario');
scenarioEl.innerHTML = Object.entries(SCENARIOS).map(([k, s]) => `<option value="${k}">${esc(s.label)}</option>`).join('');
const want = new URLSearchParams(location.search).get('show');
if (want && SCENARIOS[want]) scenarioEl.value = want;
scenarioEl.onchange = () => { lastSig = ''; render(); };

(async () => {
  if (api && api.getSteamLaunch) { try { launch = parseSteamLaunch(await api.getSteamLaunch()); } catch { /* keep the default */ } }
  if (navigator.hid) { try { await manager.autoPoolApprovedHid(); manager.wireHidHotplug(); } catch { /* Gamepad API only */ } }
  render();
  setInterval(render, 250);
})();
