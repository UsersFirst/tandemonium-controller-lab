const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  onClickThroughChanged: (callback) => ipcRenderer.on('click-through-changed', (_, val) => callback(val)),
  onToggleSettings: (callback) => ipcRenderer.on('toggle-settings', () => callback()),
  quit: () => ipcRenderer.send('quit-app'),

  // ── Window size readout/editor (settings panel width×height fields) ──
  // getWindowSize() → { width, height } current size.
  // setWindowSize(w, h) resizes the overlay window (clamped in main).
  // onWindowSizeChanged(cb) fires whenever the window is resized (drag or set)
  // so the fields track the live size.
  getWindowSize: () => ipcRenderer.invoke('get-window-size'),
  setWindowSize: (width, height) => ipcRenderer.send('set-window-size', { width, height }),
  onWindowSizeChanged: (callback) =>
    ipcRenderer.on('window-size-changed', (_, size) => callback(size)),
  // resetWindowSize() drops the persisted size and snaps the window back to the
  // mode default; used by "Reset all defaults". Resolves to the default size.
  resetWindowSize: () => ipcRenderer.invoke('reset-window-size'),

  // ── Frameless window drag ──
  // The renderer detects a grab on a non-interactive area and drives the
  // window move through the main process (which reads the live cursor for
  // DPI-correct positioning). start once on pointerdown, move per frame,
  // end on pointerup.
  windowDragStart: () => ipcRenderer.send('window-drag-start'),
  windowDragMove: () => ipcRenderer.send('window-drag-move'),
  windowDragEnd: () => ipcRenderer.send('window-drag-end'),

  // ── WebHID pairing ──
  // Devices the renderer already holds (ControllerManager.heldHidDescriptors()).
  // Call this immediately before a connectHidDevice() that may prompt: the
  // main-process picker feeds it to pickNewHidDevice() so the grant lands on a
  // controller we do NOT already have — which is what makes pairing a second
  // pad possible at all.
  setHeldHidDevices: (list) => ipcRenderer.send('hid:held', list),

  // Test Report export — writes JSON to a user-chosen path via native save dialog.
  // Returns { saved: true, path } or { saved: false, reason: 'cancelled' | 'error: ...' }.
  saveTestReport: (json, suggestedName) =>
    ipcRenderer.invoke('save-test-report', { json, suggestedName }),

  // ── Detached HUD windows (a second BrowserWindow per `kind`) ──
  // The main overlay opens/updates a detached HUD window by kind
  // ('button' | 'gyro'). The window receives profile changes via
  // 'hud-profile-changed' and per-frame state via 'hud-state-update'.
  openHudWindow: (kind, profile, greenScreen) =>
    ipcRenderer.invoke('open-hud-window', { kind, profile, greenScreen }),
  updateHudProfile: (profile) =>
    ipcRenderer.send('update-hud-profile', { profile }),
  // Green-screen (chroma-key bg) carry-over to detached HUD windows.
  sendHudGreenScreen: (gs) => ipcRenderer.send('hud-greenscreen', gs),
  onHudGreenScreen: (callback) =>
    ipcRenderer.on('hud-greenscreen-update', (_, gs) => callback(gs)),
  // Per-frame state forward (main renderer → window). Cheap, small JSON:
  // button → {buttons:[{pressed,value}…], axes:[…]}; gyro → {q:{x,y,z,w}, active}.
  sendHudState: (kind, state) =>
    ipcRenderer.send('hud-state', { kind, state }),
  // Subscriptions used by the detached HUD windows.
  onHudProfileChange: (callback) =>
    ipcRenderer.on('hud-profile-changed', (_, profile) => callback(profile)),
  onHudState: (callback) =>
    ipcRenderer.on('hud-state-update', (_, state) => callback(state)),
  // Used by a detached window's close button to close itself cleanly.
  closeWindow: () => ipcRenderer.send('close-this-window'),

  // ── Controller inventory ──
  // Open the inventory window (from the main overlay or tray).
  openInventoryWindow: () => ipcRenderer.invoke('open-inventory-window'),
  // One-shot current HID controller list (with serials, from node-hid in main).
  listHidControllers: () => ipcRenderer.invoke('list-hid-controllers'),
  // Periodic snapshot of currently-present HID controllers (with serials).
  onHidControllersSnapshot: (callback) =>
    ipcRenderer.on('hid-controllers-snapshot', (_, list) => callback(list)),

  // ── Steam Input check ──
  openSteamInputWindow: () => ipcRenderer.invoke('open-steam-input-window'),
  // What Steam put in the environment at launch (SteamAppId, EnableConfiguratorSupport).
  getSteamLaunch: () => ipcRenderer.invoke('steam-launch-env'),
  // Opens steam://controllerconfig/<appid> only.
  openSteamUrl: (url) => ipcRenderer.invoke('open-steam-url', url),

  // ── Controllers window → overlay selection ──
  // The detached Controllers list sends the clicked controller's key; the main
  // overlay receives it and switches which controller drives the visualization.
  selectController: (payload) => ipcRenderer.send('controller-select', payload),
  onControllerSelect: (callback) =>
    ipcRenderer.on('controller-select', (_, payload) => callback(payload)),
});
