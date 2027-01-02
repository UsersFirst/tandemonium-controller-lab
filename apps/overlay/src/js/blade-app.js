// ============================================================
// BLADE-APP.JS — gyro energy-blade demo (lab #165)
// ============================================================
//
// Hold a DualSense like a hilt, touch the touchpad to light the blade, and
// swing it 1:1 with the controller. Training orbs and crates fly in from the
// far end; three camera views (first person, behind, side) plus a
// picture-in-picture for booth demos.
//
// ("Light saber" in the issue; the page says "energy blade" because the lab
// site is public. Sounds are synthesized in blade-audio.js.)
//
// Players (co-op, up to four, one team score):
//  - Each gyro controller is a player (ControllerManager, at most four
//    PlayerControllerSlots; a press on a controller binds a slot to it). Each
//    calibrates on its own.
//  - A phone that scans the "Phone as controller" QR is an Available phone
//    controller; pressing Join on it makes it a player, and in Motion that
//    press also sets straight ahead (blade-net.js: the phone-pad relay;
//    blade-pad.html: the phone-as-controller page, Touch or Motion).
//  The players are this page's own (blade-players.js): each Player holds
//  playerControllerSlots, the slots that exist for it, and a slot binds it to
//  a gyro controller, a phone controller or the page itself. Input is read
//  per player. A controller that becomes Unavailable (switched off, out of
//  range, a phone that locks) keeps its slot for BINDING_GRACE_MS; then the
//  slot is unbound and its player is removed.
//  - With no controller and no phone, the page itself is the one player:
//    mouse, touch or this phone's motion (below).
//  With more than one player they stand in a row and the targets come at all
//  of them. The team sees it in one shared first person view (every player's
//  hilt and blade in it, in the players' order, each in its player's colour)
//  or from behind the row; V switches.
//
// How the parts fit:
//  - ControllerManager owns WebHID pooling, the driver and the per-controller
//    SensorFusion. Its 'hid-report' event arrives after the fusion has
//    ingested each report, so we keep every orientation sample (250 Hz over
//    Bluetooth) for the hit test, not one per frame.
//  - Grip calibration and the swept hit test are controller-core's swing.js:
//    the pose at "point at the screen and touch" is the grip, so any way of
//    holding the pad works and there is no axis-flip step.
//  - Without a controller the page plays on its own (phones included), with a
//    Touch / Motion setting, one at a time (default Touch, saved):
//      Touch:  hold anywhere to light; drag to swing, wide left-right and a
//              little up-down. On a desktop the mouse does the same.
//      Motion: hold anywhere to light; tilt the phone like a steering wheel to
//              swing left-right, tip it to swing up-down (deviceorientation,
//              relative to a "straight ahead" set once; Recenter resets it).
//
// Controls (standard mapping; Switch Pro / Steam Controller ignite with R2):
//   touch the touchpad   light the blade (hold); swipe left/right: colour
//   R1 · L               Light setting: hold (default) or always on, where a
//                        quick tap (touch down and up) turns it on and the
//                        next tap turns it off. Button presses don't toggle it.
//   R2                   light the blade (pads without a touchpad)
//   D-pad left/right · V view          D-pad up/down · M   mode
//   □ · P picture-in-picture           △ · H   debug readout
//   L1 · I  hilt shown / blade only (first person; saved)
//   hold Options · R  recenter         Create · C   calibrate again
//   ✕ / Enter  confirm                 T  record a 10 s IMU trace (JSON)
//   Q  phone as controller (QR)
// ============================================================

import * as THREE from 'three';
import { ControllerManager, identityKey } from '@usersfirst/controller-core';
import {
  FORWARD, quat, qRotate, qSlerp,
  heldRotation, recenterYaw, headingPitch, sweepSegment, cutNormal, angularSpeed,
  TouchGate, SwipeDetector,
} from '@usersfirst/controller-core/swing';
import { BladeAudio } from './blade-audio.js';
import { COLORS, cssColor, MAX_PLAYERS, STALE_MS, BINDING_GRACE_MS, PhoneHost, MENU_OPS } from './blade-net.js';
import { moveFocus, focusLabel } from './tv-focus.js';
import { PlayerTable } from './blade-players.js';
import { takeHandoff, hubFromReferrer, hubPhoneUrl, backToGamesUrl } from './play-handoff.js';
import { phoneQuat, motionAim, pointerAim, aimRotation } from './blade-motion.js';
import { createAccount, toast } from './blade-account.js';
import { RunLog, reportFor } from './blade-runs.js';
import { startUsage } from './carnival-usage.js';
import '../lib/identity/elements/uf-device-signin.js';
import '../lib/ui/elements/uf-qr.js';
import { confirmLabelFor } from '../lib/ui/elements/uf-host-prompt.js';

// ── Tunables ──
const BLADE_R0 = 0.17;            // hilt top (blade base), metres from the wrist pivot
const BLADE_LEN = 1.3;
const BLADE_THICKNESS = 0.03;     // capsule radius for hits
const ELBOW = new THREE.Vector3(0.2, 1.08, -0.08);
const SHOULDER = new THREE.Vector3(0.21, 1.42, 0.02);
const FOREARM = 0.27;
const REST_DIR = new THREE.Vector3(0.05, -0.35, -1).normalize();
const WRIST_FOLLOW = 0.45;        // how much the forearm swings with the blade
const GRAVITY = new THREE.Vector3(0, -2.4, 0);
const SPAWN_Z = -17;
const TRAINING_SECONDS = 60;
const RECENTER_HOLD_MS = 500;
const SAMPLE_KEEP = 96;
const TRAIL_LEN = 14;
const ROW_SPACING = 1.5;          // metres between players standing side by side
const FP_ROW_SPACING = 0.6;       // … and in the shared first person view, where they stand shoulder to shoulder so every blade is in sight
const FP_ROW_MARGIN = 0.24;       // room kept outside the outer hilts in that view, metres
const SPAWN_PER_PLAYER = 0.6;     // each extra player adds this much to the spawn rate

const VIEWS = ['First person', 'Behind', 'Side'];
const VIEW_FIRST = 0;
const VIEW_BEHIND = 1;
const MODES = [
  { id: 'free', name: 'Free swing' },
  { id: 'training', name: 'Training · 60 s' },
  { id: 'endless', name: 'Endless' },
];
const PLAYER_LIGHTBARS = [   // the manager's defaults per PlayerControllerSlot, put back when we leave
  { r: 0, g: 64, b: 255 }, { r: 255, g: 0, b: 32 }, { r: 0, g: 200, b: 64 }, { r: 255, g: 0, b: 200 },
];
// The QR's page. A desktop build (file://) can't send a phone to itself, so it uses the site.
const PAD_PAGE = /^https?:$/.test(location.protocol)
  ? new URL('blade-pad.html', location.href).href
  : 'https://lab.housetandem.com/overlay/blade-pad.html';

// ── DOM ──
const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const ui = {
  view: $('chip-view'), mode: $('chip-mode'), input: $('chip-input'), color: $('chip-color'),
  score: $('score'), combo: $('combo'), timer: $('timer'), best: $('best'),
  hint: $('hint'), debug: $('debug'), flash: $('flash'), pipFrame: $('pip-frame'), countdown: $('countdown'),
  connect: $('btn-connect'), sound: $('btn-sound'), hilt: $('btn-hilt'), light: $('btn-light'),
  inputSeg: $('input-seg'), recenter: $('btn-recenter'), quit: $('btn-quit'), games: $('btn-games'),
  phone: $('btn-phone'), join: $('join'), joinQr: $('join-qr'), joinText: $('join-text'),
  joinPlayers: $('join-players'), joinClose: $('join-close'),
  card: $('card'),
};
const card = {
  step: ui.card.querySelector('[data-role="step"]'),
  title: ui.card.querySelector('[data-role="title"]'),
  body: ui.card.querySelector('[data-role="body"]'),
  meter: ui.card.querySelector('[data-role="meter"]'),
  status: ui.card.querySelector('[data-role="status"]'),
  actions: ui.card.querySelector('[data-role="actions"]'),
  keys: ui.card.querySelector('[data-role="keys"]'),
  link: ui.card.querySelector('[data-role="link"]'),
};

const audio = new BladeAudio();

// Always-on light: a tap (down then up, quick and nearly still) flips it.
// A drag or a swipe is not a tap, so aiming and colour swipes leave it alone.
const TAP_MS = 350;
class TapLatch {
  constructor(maxTravel) { this.maxTravel = maxTravel; this.on = false; this._down = null; }
  down(x, y, now) { this._down = { t: now, x, y, moved: 0 }; }
  move(x, y) { const d = this._down; if (d) d.moved = Math.max(d.moved, Math.hypot(x - d.x, y - d.y)); }
  /** @returns {boolean} whether this release was a tap that flipped it */
  up(now, allowed = true) {
    const d = this._down; this._down = null;
    if (!d || !allowed || now - d.t > TAP_MS || d.moved > this.maxTravel) return false;
    this.on = !this.on;
    return true;
  }
  reset() { this.on = false; this._down = null; }
}
const pointerLatch = new TapLatch(14);   // CSS pixels

// ── State (the page, the run, and the page's own input) ──
const S = {
  view: 0,
  soloView: null,       // the view before more players joined
  // Setting: the team's view, shared first person (default) or behind the row.
  // Kept apart from the one-player view, which comes back when the team is one again.
  coopView: localStorage.getItem('blade.coopView') === 'behind' ? VIEW_BEHIND : VIEW_FIRST,
  pip: false,
  // Setting: show the hilt in first person. Off = "blade only". The other views
  // always show it, because the figure is holding it.
  showHilt: localStorage.getItem('blade.showHilt') !== '0',
  // Setting: 'hold' lights only while touching; 'latch' (always on) flips on a tap.
  lightMode: localStorage.getItem('blade.light') === 'latch' ? 'latch' : 'hold',
  tapPointers: new Map(),   // pointerId → started on the canvas (only those can tap)
  debug: false,
  modeIdx: 0,
  localColor: 0,        // the page's own blade colour (when it is the player)
  // flow: 'play' | 'results' | 'motion-aim'. Each controller also has its own
  // calibration flow (Pad.flow).
  flow: 'play',
  safetyDone: sessionStorage.getItem('blade.safety') === '1',
  // run
  running: false,
  countdownUntil: 0,
  runEndsAt: 0,
  nextSpawnAt: 0,
  runStartedAt: 0,
  score: 0,
  combo: 0,
  hits: 0,
  misses: 0,
  runPlayers: 1,
  log: null,            // the run being counted (RunLog)
  recording: null,
  // mouse fallback
  mouse: { x: 0.5, y: 0.55, down: false, inside: false, touch: false },
  touchIds: new Set(),
  // Setting (no controller): 'touch' | 'motion'. One at a time; default touch.
  inputMode: localStorage.getItem('blade.input') === 'motion' ? 'motion' : 'touch',
  motion: { q: null, grip: null, listening: false, events: 0 },
  spaceLit: false,
};

/** Best scores are kept per mode, and per team size for more than one player. */
function bestKey(n = S.runPlayers) {
  return `blade.best.${MODES[S.modeIdx].id}${n > 1 ? `.${n}p` : ''}`;
}

// ============================================================
// Scene
// ============================================================

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.autoClear = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07080d);
scene.fog = new THREE.Fog(0x07080d, 9, 26);

scene.add(new THREE.HemisphereLight(0x8090b0, 0x101018, 0.7));
const key = new THREE.DirectionalLight(0xffffff, 0.8);
key.position.set(2, 5, 3);
scene.add(key);

// Floor + room
{
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshStandardMaterial({ color: 0x10131c, roughness: 0.85, metalness: 0.1 }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const grid = new THREE.GridHelper(40, 40, 0x2a3350, 0x161b2b);
  grid.position.y = 0.002;
  scene.add(grid);
  const stripMat = new THREE.MeshBasicMaterial({ color: 0x24406a });
  for (let i = 0; i < 9; i++) {
    const z = -2 - i * 2.2;
    for (const x of [-3.2, 3.2]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.2, 0.12), new THREE.MeshStandardMaterial({ color: 0x1a1f2e }));
      p.position.set(x, 1.6, z);
      scene.add(p);
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.03, 2.6, 0.03), stripMat);
      s.position.set(x + (x < 0 ? 0.08 : -0.08), 1.6, z);
      scene.add(s);
    }
  }
  // Launcher ring at the far end
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.06, 8, 48), new THREE.MeshBasicMaterial({ color: 0x3a5a90 }));
  ring.position.set(0, 1.6, SPAWN_Z - 0.5);
  scene.add(ring);
}

// A player's figure, hilt, blade and trail ("rig"), all in one group placed
// at the player's spot in the row. Layers: the figure on MANNEQUIN_LAYER
// (hidden in first person), the hilt's meshes on HILT_LAYER (first person can
// hide them, "blade only"), the blade and trail on layer 0. The player's
// marker (a band on the hilt in the player's colour and a "P2" label by it) is
// on MARKER_LAYER, which only the shared first person view of a team shows.
const MANNEQUIN_LAYER = 1;
const HILT_LAYER = 2;
const MARKER_LAYER = 3;
const limbMat = new THREE.MeshStandardMaterial({ color: 0x6b7385, roughness: 0.7 });
const brass = new THREE.MeshStandardMaterial({ color: 0xb08a4a, metalness: 0.85, roughness: 0.35 });
const wood = new THREE.MeshStandardMaterial({ color: 0x4a2c1c, roughness: 0.75 });
const steel = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.9, roughness: 0.3 });

function makeRig() {
  const root = new THREE.Group();
  scene.add(root);

  const mannequin = new THREE.Group();
  const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 1, 10), limbMat);
  const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.045, 1, 10), limbMat);
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), limbMat);
  {
    const add = (m, x, y, z) => { m.position.set(x, y, z); mannequin.add(m); return m; };
    add(new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.5, 6, 12), limbMat), 0, 1.12, 0.04);
    add(new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), limbMat), 0, 1.66, 0.04);
    for (const x of [-0.09, 0.09]) add(new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.62, 4, 10), limbMat), x, 0.42, 0.04);
    const leftArm = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.55, 4, 10), limbMat), -0.24, 1.12, 0.04);
    leftArm.rotation.z = -0.12;
    mannequin.add(upperArm, forearm, hand);
  }
  mannequin.traverse((o) => o.layers.set(MANNEQUIN_LAYER));
  root.add(mannequin);

  // Hilt + blade. The group's origin is the wrist pivot; the hilt runs along -Z.
  const hilt = new THREE.Group();
  root.add(hilt);
  const along = (geo, mat, z0, z1) => {
    geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, mat);
    m.position.z = -(z0 + z1) / 2;
    m.layers.set(HILT_LAYER);
    hilt.add(m);
    return m;
  };
  along(new THREE.CylinderGeometry(0.019, 0.021, 0.16, 16), wood, -0.04, 0.12);
  along(new THREE.SphereGeometry(0.026, 14, 10), brass, -0.06, -0.04);
  for (const z of [-0.03, 0.03, 0.09]) along(new THREE.CylinderGeometry(0.023, 0.023, 0.008, 16), brass, z, z + 0.008);
  along(new THREE.CylinderGeometry(0.024, 0.02, 0.05, 16), steel, 0.12, BLADE_R0);
  along(new THREE.TorusGeometry(0.026, 0.005, 6, 18).rotateX(Math.PI / 2), brass, BLADE_R0 - 0.004, BLADE_R0);

  // The player's marker: colour bands on the hilt, and a label that stays upright beside it.
  const markerMat = new THREE.MeshBasicMaterial({ color: COLORS[0].hex });
  const bands = new THREE.Group();
  hilt.add(bands);
  for (const [z0, z1, r] of [[-0.012, 0.022, 0.0245], [0.046, 0.08, 0.0245], [0.125, 0.16, 0.027]]) {
    const band = along(new THREE.CylinderGeometry(r, r, z1 - z0, 16), markerMat, z0, z1);
    band.layers.set(MARKER_LAYER);
    bands.add(band);
  }
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ color: COLORS[0].hex, depthTest: false, depthWrite: false, transparent: true }));
  label.scale.set(0.1, 0.05, 1);
  label.renderOrder = 5;
  label.layers.set(MARKER_LAYER);
  root.add(label);

  const bladeGroup = new THREE.Group();
  bladeGroup.position.z = -BLADE_R0;
  hilt.add(bladeGroup);
  const bladeMesh = (radius, color, opacity, additive) => {
    const geo = new THREE.CapsuleGeometry(radius, BLADE_LEN - radius * 2, 4, 16);
    geo.translate(0, BLADE_LEN / 2, 0);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: opacity < 1, opacity,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: !additive,
    });
    const m = new THREE.Mesh(geo, mat);
    bladeGroup.add(m);
    return m;
  };
  bladeMesh(0.011, 0xffffff, 1, false);
  const glow = bladeMesh(0.03, COLORS[0].hex, 0.55, true);
  const halo = bladeMesh(0.075, COLORS[0].hex, 0.16, true);
  const light = new THREE.PointLight(COLORS[0].hex, 0, 4, 1.6);
  light.position.z = -BLADE_LEN / 2;
  bladeGroup.add(light);

  // Swing trail: a ribbon between the recent base and tip positions.
  const trailGeo = new THREE.BufferGeometry();
  const trailPos = new Float32Array(TRAIL_LEN * 2 * 3);
  const trailCol = new Float32Array(TRAIL_LEN * 2 * 3);
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
  const idx = [];
  for (let i = 0; i < TRAIL_LEN - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  trailGeo.setIndex(idx);
  const trail = new THREE.Mesh(trailGeo, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  }));
  trail.frustumCulled = false;
  root.add(trail);

  return { root, upperArm, forearm, hand, hilt, bands, markerMat, label, bladeGroup, glow, halo, light, trailGeo, trailPos, trailCol, trailHist: [] };
}
const rigPool = [];
function takeRig() {
  const rig = rigPool.pop() || makeRig();
  rig.root.visible = true;
  rig.trailHist.length = 0;
  return rig;
}
function releaseRig(rig) { rig.root.visible = false; rigPool.push(rig); }

/** The "P2" label textures, one per player number. White on dark; the sprite tints it with the player's colour. */
const labelTextures = new Map();
function labelTexture(number) {
  let tex = labelTextures.get(number);
  if (tex) return tex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(10, 12, 18, 0.85)';
  g.beginPath(); g.roundRect(4, 4, 120, 56, 28); g.fill();
  g.lineWidth = 5; g.strokeStyle = '#fff'; g.stroke();
  g.fillStyle = '#fff'; g.font = '700 38px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(`P${number}`, 64, 34);
  tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  labelTextures.set(number, tex);
  return tex;
}

function placeLimb(mesh, a, b) {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  mesh.position.copy(mid);
  const dir = b.clone().sub(a);
  mesh.scale.set(1, dir.length(), 1);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
}

// Sparks
const SPARKS = 240;
const sparkGeo = new THREE.BufferGeometry();
const sparkPos = new Float32Array(SPARKS * 3);
const sparkVel = new Float32Array(SPARKS * 3);
const sparkLife = new Float32Array(SPARKS);
sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({
  color: 0xffffff, size: 0.035, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
}));
sparks.frustumCulled = false;
scene.add(sparks);
let sparkCursor = 0;
for (let i = 0; i < SPARKS; i++) sparkPos[i * 3 + 1] = -100;
function burst(at, color, n = 36) {
  sparks.material.color.setHex(color);
  for (let k = 0; k < n; k++) {
    const i = sparkCursor; sparkCursor = (sparkCursor + 1) % SPARKS;
    sparkPos[i * 3] = at.x; sparkPos[i * 3 + 1] = at.y; sparkPos[i * 3 + 2] = at.z;
    const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().multiplyScalar(1.5 + Math.random() * 3);
    sparkVel[i * 3] = v.x; sparkVel[i * 3 + 1] = v.y; sparkVel[i * 3 + 2] = v.z;
    sparkLife[i] = 0.3 + Math.random() * 0.3;
  }
}
function updateSparks(dt) {
  for (let i = 0; i < SPARKS; i++) {
    if (sparkLife[i] <= 0) continue;
    sparkLife[i] -= dt;
    if (sparkLife[i] <= 0) { sparkPos[i * 3 + 1] = -100; continue; }
    sparkVel[i * 3 + 1] -= 6 * dt;
    sparkPos[i * 3] += sparkVel[i * 3] * dt;
    sparkPos[i * 3 + 1] += sparkVel[i * 3 + 1] * dt;
    sparkPos[i * 3 + 2] += sparkVel[i * 3 + 2] * dt;
  }
  sparkGeo.attributes.position.needsUpdate = true;
}

// Cameras
const FP_FOV = 68;
const fpCam = new THREE.PerspectiveCamera(FP_FOV, 1, 0.02, 60);
// Chest height, looking a little down: the hilt sits low and right of centre and
// the whole blade runs into the frame. (Eye height puts the hand off-screen.)
const FP_EYE = new THREE.Vector3(0.04, 1.4, 0.3);
const FP_LOOK = new THREE.Vector3(0.08, 0.95, -4);
const FP_HILT_AHEAD = 0.62;       // how far ahead of the eye the hilts are, metres
const FP_ROW_CENTRE = ELBOW.x + 0.05;
const FP_HILT_Y = 1.03;           // the height of a hilt at rest, metres
const FP_HILT_LOW = 0.62;         // where the hilts sit in the frame: this far from the middle to the bottom edge
const FP_RISE = 0.1;              // the eye rises this much per metre stepped back
const FP_LOOK_DOWN = Math.atan2(FP_EYE.y - FP_LOOK.y, FP_EYE.z - FP_LOOK.z);   // one player's gaze: a little down
const FP_LOOK_UP_MAX = THREE.MathUtils.degToRad(12);
/**
 * One player: their own eyes. A team in shared first person: one camera at the
 * middle of the row at the same height, stepped back just far enough that the
 * outer hilts are in sight (a little on a wide screen, more on a narrow one),
 * and tilted so the hilts stay low in the frame as they are for one player.
 */
function placeFpCam(n, aspect) {
  if (n <= 1) { fpCam.position.copy(FP_EYE); fpCam.lookAt(FP_LOOK); return; }
  const halfRow = (n - 1) / 2 * FP_ROW_SPACING + FP_ROW_MARGIN;
  const tanHalfAcross = Math.tan(THREE.MathUtils.degToRad(fpCam.fov) / 2) * aspect;
  const back = Math.max(0, halfRow / tanHalfAcross - FP_HILT_AHEAD);
  // The hilts are in each player's right hand, each with its label on its right: centre the view on those, not the bodies.
  const y = FP_EYE.y + back * FP_RISE, z = FP_EYE.z + back;
  const hiltsBelow = Math.atan2(y - FP_HILT_Y, FP_HILT_AHEAD + back);
  const wanted = Math.atan(FP_HILT_LOW * Math.tan(THREE.MathUtils.degToRad(fpCam.fov) / 2));
  const down = THREE.MathUtils.clamp(hiltsBelow - wanted, -FP_LOOK_UP_MAX, FP_LOOK_DOWN);
  fpCam.position.set(FP_ROW_CENTRE, y, z);
  fpCam.lookAt(FP_ROW_CENTRE, y - Math.tan(down) * 4, z - 4);
}
placeFpCam(1, 1);
const rearCam = new THREE.PerspectiveCamera(48, 1, 0.05, 80);
rearCam.layers.enable(MANNEQUIN_LAYER);
rearCam.layers.enable(HILT_LAYER);
/** Behind one player (over the right shoulder), or behind the whole row. */
function placeRearCam(n) {
  if (n <= 1) { rearCam.position.set(1.7, 2.45, 2.5); rearCam.lookAt(-0.1, 1.15, -1.8); return; }
  rearCam.position.set(0, 2.6 + 0.25 * n, 3.2 + 0.8 * n);
  rearCam.lookAt(0, 1.1, -2);
}
placeRearCam(1);
const SIDE_HEIGHT = 3.2;
const sideCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
sideCam.position.set(9, 1.3, -1.5);
sideCam.lookAt(0, 1.3, -1.5);
sideCam.layers.enable(MANNEQUIN_LAYER);
sideCam.layers.enable(HILT_LAYER);
const CAMS = [fpCam, rearCam, sideCam];

function sizeCam(cam, w, h) {
  const aspect = w / Math.max(1, h);
  if (cam.isOrthographicCamera) {
    cam.top = SIDE_HEIGHT / 2; cam.bottom = -SIDE_HEIGHT / 2;
    cam.left = -SIDE_HEIGHT * aspect / 2; cam.right = SIDE_HEIGHT * aspect / 2;
  } else {
    cam.aspect = aspect;
    if (cam === fpCam) {
      // Keep at least ±30° across, so a portrait phone still sees the hilt.
      const minHalfH = THREE.MathUtils.degToRad(30);
      const needV = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(minHalfH) / aspect));
      cam.fov = Math.min(100, Math.max(FP_FOV, needV));
      placeFpCam(playerCount(), aspect);
    }
  }
  cam.updateProjectionMatrix();
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
}
window.addEventListener('resize', resize);
resize();

// ============================================================
// Held rotation → hilt pose
// ============================================================

const _v = new THREE.Vector3();
function bladeDir(r) { const d = qRotate(r, FORWARD); return _v.set(d.x, d.y, d.z); }

/** The wrist swings on the elbow a little with the blade, so swings read naturally (player space). */
function wristAt(r) {
  const d = bladeDir(r);
  const f = REST_DIR.clone().lerp(d, WRIST_FOLLOW).normalize();
  return { x: ELBOW.x + f.x * FOREARM, y: ELBOW.y + f.y * FOREARM, z: ELBOW.z + f.z * FOREARM };
}

function poseHilt(rig, r) {
  const w = wristAt(r);
  rig.hilt.position.set(w.x, w.y, w.z);
  rig.hilt.quaternion.set(r.x, r.y, r.z, r.w);
  const wv = new THREE.Vector3(w.x, w.y, w.z);
  placeLimb(rig.upperArm, SHOULDER, ELBOW);
  placeLimb(rig.forearm, ELBOW, wv);
  rig.hand.position.copy(wv);
  rig.label.position.set(w.x + LABEL_AT.x, w.y + LABEL_AT.y, w.z + LABEL_AT.z);
}
const LABEL_AT = new THREE.Vector3(0.085, 0.0, 0.02);   // the player label, from the wrist (player space)

// ============================================================
// Players
// ============================================================

/**
 * One blade. The player holds PlayerControllerSlots (one today; a list, so a
 * player can later have two controllers), and knows its controllers only
 * through them. A slot's controller is a Pad (kind 'pad': a gyro controller), a
 * phone controller (kind 'phone') or the page itself (kind 'local').
 */
class Player {
  constructor() {
    /** @type {{player: Player, controller: any, how: string, boundAt: number}[]} the slots that exist for this player (blade-players.js) */
    this.playerControllerSlots = [];
    this.rig = takeRig();
    this.offsetX = 0;
    this.colorIdx = 0;
    this.lit = false;
    this.extension = 0;
    this.lastR = quat();
    this.lastT = 0;
    this.speed = 0;
    this.hits = 0;
    this.number = 0;
    /** The wrist in world space (the player's spot in the row added). */
    this.pivot = (r) => { const w = wristAt(r); return { x: w.x + this.offsetX, y: w.y, z: w.z }; };
  }

  /** The controller of one kind among this player's slots, or null. */
  controllerOfKind(kind) {
    for (const s of this.playerControllerSlots) if (s.controller.kind === kind) return s.controller;
    return null;
  }
  /** Its gyro controller (a Pad), if it has one. */
  get pad() { return this.controllerOfKind('pad'); }
  /** Its phone controller, if it has one. */
  get phone() { return this.controllerOfKind('phone'); }
  /** Is it played from the page itself? */
  get local() { return !!this.controllerOfKind('local'); }
}

/** The page itself as a controller: mouse, touch or this phone's motion. It plays while nobody else does. */
const screenController = { kind: 'local', available: true, playerControllerSlot: null };

/** An Available phone controller no slot holds: it can press Join. */
const canJoin = (c) => c.available && !c.playerControllerSlot;

/** Who is playing: a controller joins (a slot is bound) and its player is removed when the slot is unbound. */
const table = new PlayerTable({
  max: MAX_PLAYERS,
  screen: screenController,
  createPlayer: () => new Player(),
  onPlayerJoined: (p, controller) => setPlayerColor(p, controller === screenController ? S.localColor : freeColor(p)),
  onPlayerLeft: (p) => { releaseRig(p.rig); if (p.lit) audio.retract(); },
  onChange: () => layoutPlayers(),
});
/** @type {Player[]} in row order (left to right); index + 1 is the player number */
const players = table.players;
const playerCount = () => players.length;

function freeColor(except = null) {
  const used = new Set(players.filter((p) => p !== except).map((p) => p.colorIdx));
  for (let i = 0; i < COLORS.length; i++) if (!used.has(i)) return i;
  return players.length % COLORS.length;
}

function setPlayerColor(p, i) {
  p.colorIdx = (i + COLORS.length) % COLORS.length;
  const c = COLORS[p.colorIdx];
  p.rig.glow.material.color.setHex(c.hex);
  p.rig.halo.material.color.setHex(c.hex);
  p.rig.light.color.setHex(c.hex);
  p.rig.markerMat.color.setHex(c.hex);
  p.rig.label.material.color.setHex(c.hex);
  if (p.local) S.localColor = p.colorIdx;
  if (p.pad) syncLightbar(p.pad);
  if (players[0] === p) {
    ui.color.textContent = c.name;
    ui.color.style.borderColor = cssColor(c.hex);
  }
  renderJoin();
}

/**
 * Stand the players in their row, left to right in the players' order, for the
 * current view: shoulder to shoulder in the team's shared first person (so
 * every hilt and blade is in sight), further apart seen from behind.
 */
function placeRow() {
  const n = players.length;
  const sharedFirst = n > 1 && S.view === VIEW_FIRST;
  const spacing = sharedFirst ? FP_ROW_SPACING : ROW_SPACING;
  players.forEach((p, i) => {
    p.offsetX = (i - (n - 1) / 2) * spacing;
    p.rig.root.position.x = p.offsetX;
    p.rig.bands.visible = S.showHilt;   // the colour bands are part of the hilt
  });
  placeRearCam(n);
  // Player markers are for telling a team's blades apart in its shared first person.
  if (n > 1) fpCam.layers.enable(MARKER_LAYER); else fpCam.layers.disable(MARKER_LAYER);
}

let toldFull = false;
function layoutPlayers() {
  const n = players.length;
  players.forEach((p, i) => {
    const number = i + 1;
    const renumbered = p.number !== number;
    p.number = number;
    if (p.rig.label.material.map !== labelTexture(number)) { p.rig.label.material.map = labelTexture(number); p.rig.label.material.needsUpdate = true; }
    if (p.phone && renumbered) tellPhone(p.phone);   // it shows "Player n"
  });
  // A team has its own view (shared first person or behind the row); back to one player, the view they had returns.
  if (n > 1 && S.soloView == null) { S.soloView = S.view; S.pip = false; S.view = S.coopView; }
  if (n === 1 && S.soloView != null) { S.view = S.soloView; S.soloView = null; }
  setView(S.view);   // places the row for the view
  setPlayerColor(players[0], players[0].colorIdx);   // the colour chip follows player 1
  // A press on a controller binds a slot (its player joins) while there is room.
  manager.bindPlayerControllerSlotOnPress = !table.full;
  // Available phone controllers show whether Join can work.
  if (toldFull !== table.full) {
    toldFull = table.full;
    for (const ph of phones.values()) if (canJoin(ph)) tellPhone(ph);
  }
}

// ============================================================
// Controllers (one Pad per PlayerControllerSlot of the manager, while it exists)
// ============================================================

const manager = new ControllerManager({
  maxPlayerControllerSlots: MAX_PLAYERS,
  // Co-op: one team of up to four players, everyone scoring for it. A fifth
  // controller's press makes no player: it stays Available.
  maxTeams: 1,
  maxPlayersPerTeam: MAX_PLAYERS,
  // One grace for every kind of controller: an Unavailable controller (it
  // stopped reporting, or disconnected) keeps its slot this long, the same as
  // a phone that locks. Then the manager unbinds the slot.
  unbindPlayerControllerSlotAfterUnavailableMs: BINDING_GRACE_MS,
});

class Pad {
  /** @param {import('@usersfirst/controller-core').PlayerControllerSlot} slot */
  constructor(slot) {
    this.kind = 'pad';
    /** The manager's PlayerControllerSlot for this controller (controller-core). */
    this.coreSlot = slot;
    this.index = slot.player.number - 1;
    /** This page's PlayerControllerSlot that holds it, or null (blade-players.js). */
    this.playerControllerSlot = null;
    this.session = false;     // its player is in the game (the controller has a gyro)
    this.grip = null;         // fusion orientation in the "point at the screen" pose
    this.yawOffset = 0;
    this.controllerKey = null;
    // flow: 'safety' | 'bias' | 'point' | 'check' | 'recenter' | 'play'
    this.flow = 'play';
    this.biasStartedAt = 0;
    this.wasCalibrating = false;
    // touch, from the latest report
    this.touching = false;
    this.touchRise = false;
    this.clicked = false;
    this.r2 = false;
    this.pending = [];        // samples since the last frame: { t, r } held rotations
    this.gate = new TouchGate({ releaseMs: 50 });
    this.swipe = new SwipeDetector({ distance: 520 });
    this.latch = new TapLatch(140);   // DualSense touchpad units (x 0..1919)
    this.prev = [];
    this.optionsDownAt = 0;
    // diagnostics
    this.reportTimes = [];
    this.lastReportAt = 0;
    this.gyroDps = 0;
    this.gyroWindow = [];
    this.restYaw = null;
    this.restSince = 0;
    this.driftDegPerMin = 0;
    this.recenteredAt = 0;
    this.lightbarSent = null;
    slot.on((s, event, data) => { if (event === 'hid-report' && data) this.onReport(data); });
  }

  /** Is the controller Available? (controller-core decides: it reported in the last few seconds.) */
  get available() { const c = this.coreSlot.controller; return c ? c.available : true; }
  get ready() { return this.coreSlot.exists && this.available && !!this.coreSlot.fusion; }
  /** The player whose slot holds it, or null. */
  get player() { return this.playerControllerSlot ? this.playerControllerSlot.player : null; }
  get calibrating() { return this.session && this.flow !== 'play'; }

  // HID reports (report rate, not frame rate)
  onReport(data) {
    const now = performance.now();
    const f = this.coreSlot.fusion;
    if (f) f.yawReturnHalfLife = 0;   // a blade held to one side must stay there

    this.lastReportAt = now;
    this.reportTimes.push(now);
    while (this.reportTimes.length && now - this.reportTimes[0] > 1000) this.reportTimes.shift();

    // Touch (DualSense touchpad; any driver that reports `touchpad`).
    const tp = data.touchpad && data.touchpad[0];
    const touching = !!(tp && tp.active);
    if (touching && !this.touching) this.touchRise = true;
    if (touching && !this.touching) this.latch.down(tp.x, tp.y || 0, now);
    else if (touching) this.latch.move(tp.x, tp.y || 0);
    else if (this.touching && S.lightMode === 'latch') this.latch.up(now, this.flow === 'play' && S.flow === 'play');
    this.touching = touching;
    this.clicked = !!data.touchpadButton;
    if (this.player && this.player.lit && this.flow === 'play') {
      const dir = this.swipe.update(touching, tp ? tp.x : 0);
      if (dir) setPlayerColor(this.player, this.player.colorIdx + dir);
    } else {
      this.swipe.update(false, 0);
    }

    if (data.gyro) {
      const scale = data.gyroScale || (2000 / 32768);
      this.gyroDps = Math.hypot(data.gyro.x - (f?.bias?.x || 0), data.gyro.y - (f?.bias?.y || 0), data.gyro.z - (f?.bias?.z || 0)) * scale;
      this.gyroWindow.push(this.gyroDps);
      if (this.gyroWindow.length > 125) this.gyroWindow.shift();
      if (S.recording && S.recording.pad === this) recordSample(data, now);
    }

    if (f && this.grip && !f.calibrating) {
      const r = heldRotation(fusionQuat(f), this.grip, this.yawOffset);
      this.pending.push({ t: now, r });
      if (this.pending.length > SAMPLE_KEEP) this.pending.shift();
    }
  }
}
/** @type {Pad[]} one per PlayerControllerSlot of the manager that exists */
const pads = [];
manager.on((type, data) => {
  if (type === 'player-controller-slot-bound') pads.push(new Pad(data.slot));
  else if (type === 'player-controller-slot-unbound') {
    const i = pads.findIndex((p) => p.coreSlot === data.slot);
    if (i >= 0) endPad(pads.splice(i, 1)[0], data.reason);
  } else if (type === 'controller-availability-changed') {
    const slot = manager.playerControllerSlotOf(data.controller);
    const pad = slot && pads.find((p) => p.coreSlot === slot);
    const p = pad && pad.player;
    if (!p) return;
    if (data.available) flashHint(`Player ${p.number}'s controller is Available again.`);
    else { pad.pending.length = 0; flashHint(`Player ${p.number}'s controller is Unavailable. Its slot is kept for ${Math.round(BINDING_GRACE_MS / 1000)} s.`, 3000); }
    renderJoin();
  }
});
// ── Host prompt (docs/CONTROLLERS-AND-PLAYERS.md, *Host*; lab #196) ──
// The host's controller has been Unavailable for 10 s, or the host left, while another
// controller is here: connect it again, or press the confirm button (A, ✕) on another
// controller (core makes that player the host). A press that took the role is not also a
// menu press: that pad's buttons re-prime. A pad's back / Start closes "unavailable".
const hostPromptEl = /** @type {any} */ (document.getElementById('host-prompt'));
let promptWho = '';
function hostWho(labPlayer) {
  const pad = labPlayer && pads.find((p) => p.coreSlot.player === labPlayer);
  const n = pad && pad.player ? pad.player.number : (labPlayer ? labPlayer.number : 0);
  return n ? `Player ${n}` : '';
}
function syncHostPrompt() {
  const prompt = manager.hostPrompt;
  if (!hostPromptEl) return;
  if (!prompt) { hostPromptEl.open = false; promptWho = ''; return; }
  if (prompt.host) promptWho = hostWho(prompt.host);
  hostPromptEl.who = promptWho || 'The host';
  hostPromptEl.controller = 'controller';
  hostPromptEl.reason = prompt.reason;
  hostPromptEl.confirm = hostConfirmLabel();
  hostPromptEl.open = true;
}
manager.on((type, data) => {
  if (type === 'host-prompt-changed') syncHostPrompt();
  else if (type === 'host-changed') {
    if (!data.host && data.previous) promptWho = hostWho(data.previous) || promptWho;
    if (data.reason === 'prompt' && data.host) for (const p of pads) if (p.coreSlot.player === data.host) p.prev = [true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true];
  }
});
if (hostPromptEl) hostPromptEl.addEventListener('uf-host-prompt:done', () => { manager.dismissHostPrompt(); syncHostPrompt(); });

/** The confirm button's label for the controllers that could take the role (A, ✕, or both). */
function hostConfirmLabel() {
  const mine = new Set(manager.hostControllers());
  return confirmLabelFor(manager.controllers().filter((c) => c.available && c.kind !== 'phone' && !mine.has(c)).map((c) => c.identity.glyphFamily));
}
/** A pad's back button or Start closes the "unavailable" prompt like DONE (a pad's confirm takes the role). */
const _hostCloseHeld = new Map();
function pollHostPromptClose(pads) {
  const p = manager.hostPrompt;
  if (!p || p.reason !== 'unavailable') { _hostCloseHeld.clear(); return; }
  for (const c of manager.controllers()) {
    if (!c.available || c.kind === 'phone') continue;
    const gp = c.frame(pads);
    const b = gp && gp.buttons ? gp.buttons : [];
    const down = !!((b[c.backButton] && b[c.backButton].pressed) || (b[9] && b[9].pressed));
    const was = _hostCloseHeld.get(c);
    _hostCloseHeld.set(c, down);
    if (was === false && down) { manager.dismissHostPrompt(); syncHostPrompt(); return; }
  }
}

const sessionPads = () => pads.filter((p) => p.session);
const firstPad = () => pads.find((p) => p.session) || null;
window.__blade = { manager, pads, table, get phones() { return phones; }, get players() { return players; }, get state() { return S; }, setInputMode: (m) => setInputMode(m) };   // DevTools

function fusionQuat(f) { const o = f.orientation; return { x: o.x, y: o.y, z: o.z, w: o.w }; }

// ============================================================
// Phones (blade-net.js)
// ============================================================

/**
 * Phone controllers, by the relay's phone controller number (its connection number for the
 * phone, 1..4: not a player number). A phone that scanned the QR is here and
 * Available; a slot holds it once it pressed Join. A phone that locks or
 * leaves the page is an Unavailable controller.
 * @type {Map<number, {kind: 'phone', phoneControllerNumber: number, available: boolean, playerControllerSlot: any, lit: boolean, lastAt: number, pending: {t: number, r: object}[], color: number|null}>}
 */
const phones = new Map();

/** Tell a phone controller what it is now: Player n, or Available. */
function tellPhone(ph) {
  const p = table.playerOf(ph);
  const hub = fromHub();
  phoneHost.send(ph.phoneControllerNumber, p ? { type: 'welcome', player: p.number, color: p.colorIdx, hub } : { type: 'available', full: table.full, hub });
}

/** Did this tab come from House Tandem Games? (Its "← Games" button is shown.) */
function fromHub() { try { return !!sessionStorage.getItem('blade.hub'); } catch { return false; } }

/**
 * A phone's Menu: move the TV's focus among the buttons on screen (the phone-as-controller
 * dialog when it is open, otherwise the top bar), press the focused one, or go back.
 */
function menuNav(phoneControllerNumber, op) {
  if (op === 'games') { if (ui.games && !ui.games.hidden) ui.games.click(); return; }
  if (op === 'back') {
    if (!tvSignIn.box.hidden) closeTvSignIn();
    else if (!ui.join.hidden) closeJoin();
    else { document.activeElement?.blur?.(); document.body.classList.remove('tv-nav'); }
  } else {
    document.body.classList.add('tv-nav');
    moveFocus(op, !tvSignIn.box.hidden ? { root: tvSignIn.box } : ui.join.hidden ? { root: document.querySelector('.bar'), first: ui.view } : { root: ui.join });
  }
  const focused = document.body.classList.contains('tv-nav') ? focusLabel(document.activeElement) : '';
  phoneHost.send(phoneControllerNumber, { type: 'menu-focus', label: focused });
}

const phoneHost = new PhoneHost({
  // Scanned the QR and connected (or came back): Available.
  onConnected: (phoneControllerNumber) => {
    let ph = phones.get(phoneControllerNumber);
    if (!ph) {
      ph = { kind: 'phone', phoneControllerNumber, available: true, playerControllerSlot: null, lit: false, lastAt: 0, pending: [], color: null };
      phones.set(phoneControllerNumber, ph);
    }
    ph.available = true;
    const p = table.playerOf(ph);
    tellPhone(ph);   // its slot was kept: the same player, no new Join press
    if (p) flashHint(`Player ${p.number}'s phone controller is Available again.`);
    renderJoin();
  },
  // Locked, or left the page: Unavailable. Its slot is kept for the grace.
  onDisconnected: (phoneControllerNumber) => {
    const ph = phones.get(phoneControllerNumber);
    if (!ph) return;
    ph.available = false;
    ph.lit = false;
    ph.pending = [];
    const p = table.playerOf(ph);
    if (p) flashHint(`Player ${p.number}'s phone controller is Unavailable. Its slot is kept for ${Math.round(BINDING_GRACE_MS / 1000)} s.`, 3000);
    renderJoin();
  },
  // The grace ran out: unbind its slot (its player is removed) and forget the controller.
  onGone: (phoneControllerNumber) => {
    const ph = phones.get(phoneControllerNumber);
    if (!ph) return;
    phones.delete(phoneControllerNumber);
    const p = table.playerOf(ph);
    if (p) {
      const n = p.number;
      table.unbindController(ph, { reason: 'unavailable' });
      flashHint(`Player ${n} left.`);
    }
    renderJoin();
  },
  onControl: (phoneControllerNumber, op) => {
    const ph = phones.get(phoneControllerNumber);
    if (!ph) return;
    if (MENU_OPS.includes(op)) { menuNav(phoneControllerNumber, op); return; }
    if (op === 'join') {
      if (table.playerOf(ph)) { tellPhone(ph); return; }   // a slot already holds it: say so again
      const p = table.joinPlayerWithController(ph, { how: 'press', now: performance.now() });
      if (!p) { phoneHost.send(phoneControllerNumber, { type: 'full' }); return; }   // four players: it stays Available
      ph.color = null;
      ph.pending = [];
      ph.lit = false;
      flashHint(`Player ${p.number} joined with a phone controller.`);   // layoutPlayers sent it its welcome
    } else if (op === 'earned') {
      // Their phone shows which one; the screen lets everyone know.
      const p = table.playerOf(ph);
      if (p) toast('🏅', `Player ${p.number}`, 'Achievement unlocked');
    } else if (op === 'leave') {
      const p = table.playerOf(ph);
      if (p) {
        const n = p.number;
        table.unbindController(ph, { reason: 'gesture' });
        flashHint(`Player ${n} left.`);
      }
      tellPhone(ph);   // no slot holds it now
    }
    renderJoin();
  },
  onFrame: (phoneControllerNumber, f, t) => {
    const ph = phones.get(phoneControllerNumber);
    const p = ph ? table.playerOf(ph) : null;
    if (!p) return;   // an Available phone controller is not game input
    ph.lastAt = t;
    ph.lit = f.lit;
    if (f.valid) {
      ph.pending.push({ t, r: aimRotation(f) });
      if (ph.pending.length > SAMPLE_KEEP) ph.pending.shift();
    }
    if (ph.color !== f.color && COLORS[f.color]) {
      ph.color = f.color;
      if (p.colorIdx !== f.color) setPlayerColor(p, f.color);
    }
  },
  onStatus: (st) => {
    renderJoin();
    // Opened from the games hub with its phones: take them over once the room is ours.
    if (st === 'open' && handoffPending) {
      handoffPending = false;
      setTimeout(() => phoneHost.sendPhonesTo(phoneHost.link(PAD_PAGE)), 700);
    }
  },
});
setInterval(() => phoneHost.tick(), 2000);

// ── The games hub (play.housetandem.com, lab #174) ──
// The hub opens this page with its phone-pad room in the fragment. The room becomes this
// tab's (the same shape as blade.room), and the phones still on the hub's phone page are
// sent to blade-pad with the QR's link. "Games" sends the TV and the phones back.
const HUB_STORE = 'blade.hub';
let handoffPending = false;
{
  const handed = takeHandoff();
  if (handed) {
    try {
      sessionStorage.setItem('blade.room', JSON.stringify(handed));
      sessionStorage.setItem(HUB_STORE, hubFromReferrer(document.referrer));
    } catch { /* private mode */ }
    handoffPending = true;
  }
}
const hubUrl = (() => { try { return sessionStorage.getItem(HUB_STORE); } catch { return null; } })();
if (hubUrl && ui.games) {
  ui.games.hidden = false;
  ui.games.addEventListener('click', async () => {
    const room = phoneHost.room;
    if (room) {
      await phoneHost.sendPhonesTo(hubPhoneUrl(room, hubUrl));
      setTimeout(() => { phoneHost.close(); location.href = backToGamesUrl(room, hubUrl); }, 200);
    } else {
      location.href = hubUrl;
    }
  });
}

// ── House Tandem account, achievements and analytics ──

const tvSignIn = { box: $('tv-signin'), steps: $('tv-signin-steps') };
const account = createAccount({
  box: $('account'),
  busy: () => S.running,
  onChange: () => usage.recheck(),
  // A TV opened from House Tandem Games has no keyboard: sign in on a phone, and type the code there.
  signIn: (client) => (hubUrl ? openTvSignIn(client) : client.signInRedirect('house')),
});
$('tv-signin-close').addEventListener('click', closeTvSignIn);
async function openTvSignIn(client) {
  const { box, steps } = tvSignIn;
  const dev = await client.startDevice({
    onStatus: (s) => { steps.status = s === 'confirming' ? 'confirming' : 'waiting'; },
    onDone: (user, info) => { if (user) closeTvSignIn(); else steps.status = info?.error === 'expired' ? 'expired' : 'cancelled'; },
  });
  steps.url = dev.url;
  steps.code = dev.code;
  steps.status = 'waiting';
  closeJoin();
  box.hidden = false;
}
function closeTvSignIn() { account.client.cancelDevice(); tvSignIn.box.hidden = true; }

const usage = startUsage({ game: 'saber', place: hubUrl ? 'hub' : 'web', auth: () => ({ token: account.token() }), url: 'https://api.housetandem.com/carnival', box: $('usage') });

/** A run is over: every phone gets its player's numbers, and the screen reports for whoever plays from it. */
function endRun(now) {
  const log = S.log;
  S.log = null;
  const run = log && log.end({ now, score: S.score, hits: S.hits, misses: S.misses, perPlayer: players.map((p) => p.hits) });
  if (!run) return;
  for (const p of players) if (p.phone && p.hits) phoneHost.send(p.phone.phoneControllerNumber, { type: 'run', ...reportFor(run, p.hits, true) });
  const here = players.find((p) => !p.phone && p.hits);
  if (here) account.report(reportFor(run, here.hits, false)).then((earned) => { for (const a of earned) toast(a.icon, 'Achievement unlocked', a.name); });
}
addEventListener('pagehide', () => { if (S.running && MODES[S.modeIdx].id === 'endless') endRun(performance.now()); });

function openJoin() {
  phoneHost.connect();
  ui.join.hidden = false;
  renderJoin();
}
function closeJoin() { ui.join.hidden = true; }
function renderJoin() {
  if (ui.join.hidden) return;
  const full = table.full;
  const link = phoneHost.link(PAD_PAGE);
  if (ui.joinQr.value !== link) ui.joinQr.value = link;
  ui.joinQr.hidden = !link;
  const st = phoneHost.status;
  ui.joinText.textContent = st === 'retrying' ? 'Can’t reach the phone relay. Retrying…'
    : st !== 'open' ? 'Connecting…'
      : full ? 'The game has four players. A phone that scans now waits as an Available phone controller.'
        : `Scan with a phone camera, then press Join on the phone. Up to ${MAX_PLAYERS} players, phone controllers and other controllers together; everyone scores for the team.`;
  const row = (hex, text) => {
    const li = document.createElement('li');
    const sw = document.createElement('i');
    if (hex == null) sw.className = 'none'; else sw.style.background = cssColor(hex);
    li.append(sw, text);
    return li;
  };
  // Players (a slot holds each one's controller), then the Available phone controllers no slot holds.
  const rows = players.map((p) => {
    const name = p.phone ? 'phone controller' : p.pad ? (p.pad.coreSlot.hidDevice?.productName || 'controller') : 'this screen';
    const state = p.local ? '' : p.playerControllerSlots.some((s) => s.controller.available) ? ' · Slotted' : ' · Unavailable';
    return row(COLORS[p.colorIdx].hex, `Player ${p.number}: ${name}${state}`);
  });
  for (const ph of phones.values()) {
    if (canJoin(ph)) rows.push(row(null, full ? 'Phone controller · Available · the game has four players' : 'Phone controller · Available · press Join on the phone'));
  }
  ui.joinPlayers.replaceChildren(...rows);
}

// ============================================================
// Targets
// ============================================================

const targets = [];
const debris = [];
const orbMat = new THREE.MeshStandardMaterial({ color: 0xd8dde8, metalness: 0.6, roughness: 0.25, emissive: 0x223355, emissiveIntensity: 0.6 });
const crateMat = new THREE.MeshStandardMaterial({ color: 0x8a6a3e, roughness: 0.8 });
const cutMat = new THREE.MeshBasicMaterial({ color: 0xffb070 });

function spawnTarget(difficulty) {
  const kind = Math.random() < 0.65 ? 'orb' : 'crate';
  const radius = kind === 'orb' ? 0.1 + Math.random() * 0.06 : 0.11 + Math.random() * 0.05;
  const mesh = kind === 'orb'
    ? new THREE.Mesh(new THREE.SphereGeometry(radius, 20, 14), orbMat)
    : new THREE.Mesh(new THREE.BoxGeometry(radius * 1.6, radius * 1.6, radius * 1.6), crateMat);
  // Aim at a point one player's blade can reach: a shell around their wrist.
  const who = players[Math.floor(Math.random() * players.length)];
  const yaw = (Math.random() * 2 - 1) * 0.95;
  const pitch = -0.35 + Math.random() * 1.0;
  const reach = 0.6 + Math.random() * 0.75;
  const wrist = who ? who.pivot(quat()) : wristAt(quat());
  const dir = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  const aim = new THREE.Vector3(wrist.x, wrist.y, wrist.z).addScaledVector(dir, reach);
  const start = new THREE.Vector3((Math.random() * 2 - 1) * 3, 0.7 + Math.random() * 2, SPAWN_Z);
  const T = THREE.MathUtils.lerp(2.7, 1.35, difficulty) * (0.85 + Math.random() * 0.3);
  // v0 = (aim - start - ½gT²) / T
  const vel = aim.clone().sub(start).addScaledVector(GRAVITY, -0.5 * T * T).divideScalar(T);
  mesh.position.copy(start);
  scene.add(mesh);
  targets.push({ mesh, kind, radius, vel, spin: new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(4), alive: true });
}

function removeTarget(t) {
  t.alive = false;
  scene.remove(t.mesh);
  t.mesh.geometry.dispose();
}

function sliceTarget(t, normal, color) {
  const n = new THREE.Vector3(normal.x, normal.y, normal.z);
  for (const side of [1, -1]) {
    const half = new THREE.Group();
    const r = t.radius;
    if (t.kind === 'orb') {
      half.add(new THREE.Mesh(new THREE.SphereGeometry(r, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2), orbMat));
    } else {
      const box = new THREE.Mesh(new THREE.BoxGeometry(r * 1.6, r * 0.8, r * 1.6), crateMat);
      box.position.y = r * 0.4;
      half.add(box);
    }
    const cap = new THREE.Mesh(new THREE.CircleGeometry(r * 0.96, 18), cutMat);
    cap.rotation.x = Math.PI / 2;
    cap.position.y = 0.001;
    half.add(cap);
    half.position.copy(t.mesh.position);
    half.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.clone().multiplyScalar(side));
    scene.add(half);
    const vel = t.vel.clone().multiplyScalar(0.35).addScaledVector(n, side * (1.6 + Math.random()));
    debris.push({ obj: half, vel, spin: new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(8 * side), life: 1.4 });
  }
  burst(t.mesh.position, color);
  removeTarget(t);
}

function updateTargets(dt) {
  for (const t of targets) {
    if (!t.alive) continue;
    t.vel.addScaledVector(GRAVITY, dt);
    t.mesh.position.addScaledVector(t.vel, dt);
    t.mesh.rotation.x += t.spin.x * dt;
    t.mesh.rotation.y += t.spin.y * dt;
    if (t.mesh.position.z > 0.15 || t.mesh.position.y < -0.5) {
      // Missed: it reaches the players.
      if (t.mesh.position.z > 0.15) onMiss();
      removeTarget(t);
    }
  }
  for (let i = targets.length - 1; i >= 0; i--) if (!targets[i].alive) targets.splice(i, 1);
  for (const d of debris) {
    d.life -= dt;
    d.vel.addScaledVector(GRAVITY, dt * 2);
    d.obj.position.addScaledVector(d.vel, dt);
    d.obj.rotation.x += d.spin.x * dt;
    d.obj.rotation.z += d.spin.z * dt;
    if (d.obj.position.y < 0) { d.obj.position.y = 0; d.vel.y *= -0.3; d.vel.x *= 0.7; d.vel.z *= 0.7; }
  }
  for (let i = debris.length - 1; i >= 0; i--) {
    if (debris[i].life <= 0) {
      scene.remove(debris[i].obj);
      debris[i].obj.traverse((o) => o.geometry && o.geometry.dispose());
      debris.splice(i, 1);
    }
  }
}

function clearTargets() {
  for (const t of targets) removeTarget(t);
  targets.length = 0;
}

// ============================================================
// Hits
// ============================================================

/** Sweep every pair of a player's consecutive samples this frame against every target. */
function processHits(p, samples) {
  if (p.extension < 0.6 || targets.length === 0) return;
  const r1 = BLADE_R0 + BLADE_LEN * p.extension;
  for (let i = 1; i < samples.length; i++) {
    const qA = samples[i - 1].r, qB = samples[i].r;
    for (const t of targets) {
      if (!t.alive) continue;
      const c = t.mesh.position;
      const res = sweepSegment({
        qA, qB, pivot: p.pivot, r0: BLADE_R0, r1, thickness: BLADE_THICKNESS,
        center: { x: c.x, y: c.y, z: c.z }, radius: t.radius,
      });
      if (res.hit) onHit(p, t, qA, qB);
    }
  }
}

function onHit(p, t, qA, qB) {
  const n = cutNormal(qA, qB) || { x: 0, y: 1, z: 0 };
  sliceTarget(t, n, COLORS[p.colorIdx].hex);
  S.combo++;
  S.hits++;
  p.hits++;
  S.log?.hit(t.kind, S.combo);
  S.score += 10 * (1 + Math.floor(S.combo / 5));
  audio.hit();
  // Feedback goes to the player's controllers that can do it.
  if (p.pad) rumble(p.pad, 0.35, 0.9, 70);
  if (p.phone) phoneHost.send(p.phone.phoneControllerNumber, { type: 'hit' });
}

function onMiss() {
  S.combo = 0;
  S.misses++;
  audio.bonk();
  ui.flash.classList.add('on');
  requestAnimationFrame(() => requestAnimationFrame(() => ui.flash.classList.remove('on')));
}

// ============================================================
// Controller feedback
// ============================================================

function rumble(pad, strong, weak, ms) {
  const d = pad.coreSlot.driver;
  if (!d || typeof d.setRumble !== 'function') return;
  pad.coreSlot.fusion?.suppressCalibrationFor?.(ms + 80);
  d.setRumble(strong, weak, ms).catch?.(() => {});
}

function syncLightbar(pad) {
  const d = pad.coreSlot.driver;
  if (!d || typeof d.setPlayerFeedback !== 'function' || !pad.player) return;
  const c = new THREE.Color(COLORS[pad.player.colorIdx].hex);
  const lb = { r: Math.round(c.r * 255), g: Math.round(c.g * 255), b: Math.round(c.b * 255) };
  const keyStr = `${lb.r},${lb.g},${lb.b}`;
  if (pad.lightbarSent === keyStr) return;
  pad.lightbarSent = keyStr;
  d.setPlayerFeedback({ lightbar: lb }).catch?.(() => {});
}

function resetFeedback() {
  for (const pad of pads) {
    const d = pad.coreSlot.driver;
    if (!d) continue;
    try { d.setRumble?.(0, 0, 10); } catch {}
    try { d.setPlayerFeedback?.({ lightbar: PLAYER_LIGHTBARS[pad.index] }); } catch {}
    pad.lightbarSent = null;
  }
}
window.addEventListener('pagehide', resetFeedback);
window.addEventListener('beforeunload', resetFeedback);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) for (const pad of pads) { try { pad.coreSlot.driver?.setRumble?.(0, 0, 10); } catch {} }
});

// ============================================================
// IMU trace recording (T): the shape test/swing-imu-smoke.test.js reads
// ============================================================

function startRecording() {
  const pad = firstPad();
  if (!pad || !pad.coreSlot.driver) { flashHint('Connect a controller to record a trace.'); return; }
  S.recording = { pad, startedAt: performance.now(), samples: [], gyroScale: null, accelScale: null, conn: pad.coreSlot.driver.connectionType };
  flashHint('Recording 10 s: put the pad down for 2 s, then pick it up and swing.', 3000);
}
function recordSample(data, now) {
  const rec = S.recording;
  rec.gyroScale = data.gyroScale || (2000 / 32768);
  rec.accelScale = data.accelScale || (1 / 8192);
  const a = data.accel || { x: 0, y: 0, z: 0 };
  rec.samples.push({ g: [data.gyro.x, data.gyro.y, data.gyro.z], a: [a.x, a.y, a.z], t: Math.round((now - rec.startedAt) * 10) / 10 });
  if (now - rec.startedAt >= 10000) finishRecording();
}
function finishRecording() {
  const rec = S.recording;
  S.recording = null;
  const n = rec.samples.length;
  const hz = Math.round(n / 10);
  // The rest before the first real motion is what the smoke uses for the bias.
  let rest = rec.samples.findIndex((s) => Math.hypot(...s.g) * rec.gyroScale > 30);
  if (rest < 0) rest = n;
  const out = { hz, gyroScale: rec.gyroScale, accelScale: rec.accelScale, connection: rec.conn, restSamples: rest, samples: rec.samples };
  const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `swing-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  flashHint(`Saved ${n} samples (${hz} Hz). Put it in packages/core/test/fixtures/ to replay it in the smoke.`, 5000);
}

// ============================================================
// Calibration flow (per controller) + cards
// ============================================================

function controllerKeyOf(pad) {
  const d = pad.coreSlot.hidDevice;
  if (!d) return null;
  return identityKey({ serialNumber: d.serialNumber || null, vendorId: d.vendorId, productId: d.productId, productName: d.productName });
}
function loadGrip(k) {
  try { const v = JSON.parse(localStorage.getItem(`blade.grip.${k}`) || 'null'); return v && Number.isFinite(v.w) ? v : null; } catch { return null; }
}
function saveGrip(k, q) { try { localStorage.setItem(`blade.grip.${k}`, JSON.stringify(q)); } catch {} }

function showCard({ step = '', title = '', body = '', meter = null, status = '', statusKind = '', actions = [], keys = '', discord = false }) {
  ui.card.hidden = false;
  card.link.hidden = !discord;
  card.step.textContent = step;
  card.title.textContent = title;
  card.body.textContent = body;
  card.meter.hidden = meter == null;
  if (meter != null) card.meter.firstElementChild.style.width = `${Math.round(meter * 100)}%`;
  card.status.textContent = status;
  card.status.className = `status ${statusKind}`;
  const sig = actions.map((a) => a.label).join('|');
  if (card.actions.dataset.sig !== sig) {
    card.actions.dataset.sig = sig;
    card.actions.replaceChildren(...actions.map((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = a.label;
      if (a.ghost) b.className = 'ghost';
      b.addEventListener('click', () => { audio.unlock(); updateSoundChip(); a.run(); });
      return b;
    }));
  }
  card.keys.textContent = keys;
}
function hideCard() { ui.card.hidden = true; card.actions.dataset.sig = ''; }

function beginFlow(pad) {
  pad.controllerKey = controllerKeyOf(pad);
  if (!S.safetyDone) { pad.flow = 'safety'; return; }
  beginBias(pad);
}
function safetyDone() {
  S.safetyDone = true;
  sessionStorage.setItem('blade.safety', '1');
  for (const pad of pads) if (pad.session && pad.flow === 'safety') beginBias(pad);
}
function beginBias(pad) {
  pad.flow = 'bias';
  pad.biasStartedAt = performance.now();
  pad.coreSlot.startGyroCalibration();
  pad.wasCalibrating = true;
}
function afterBias(pad, reset = true) {
  // Lying still on the table, identity is the true pose, so start the fusion
  // fresh there. After a skip it is in the hand: keep what it has.
  if (reset) pad.coreSlot.fusion?.reset();
  const saved = pad.controllerKey ? loadGrip(pad.controllerKey) : null;
  if (saved) { pad.grip = saved; pad.flow = 'recenter'; } else { pad.flow = 'point'; }
  pad.touchRise = false;
}
function capturePointing(pad) {
  const f = pad.coreSlot.fusion;
  if (!f) return;
  const q = fusionQuat(f);
  if (pad.flow === 'point') {
    pad.grip = q;
    if (pad.controllerKey) saveGrip(pad.controllerKey, q);
    pad.yawOffset = recenterYaw(q, q);
    pad.flow = 'check';
  } else {
    pad.yawOffset = recenterYaw(q, pad.grip);
    pad.flow = 'play';
  }
  pad.recenteredAt = performance.now();
  pad.restYaw = null;
  pad.pending.length = 0;
}
function recenterNow(pad) {
  if (!pad || !pad.grip || !pad.coreSlot.fusion) return;
  pad.yawOffset = recenterYaw(fusionQuat(pad.coreSlot.fusion), pad.grip);
  pad.recenteredAt = performance.now();
  pad.restYaw = null;
  pad.pending.length = 0;
  flashHint('Recentered: straight ahead is where you point now.');
}

function inputLabel() {
  if (playerCount() > 1) return `${playerCount()} players · co-op`;
  const p = players[0];
  if (p.phone) return 'Phone controller';
  if (p.pad) {
    const conn = p.pad.coreSlot.driver?.connectionType;
    return `${p.pad.coreSlot.hidDevice?.productName || 'Controller'}${conn ? ` · ${conn === 'bluetooth' ? 'Bluetooth' : 'USB'}` : ''}`;
  }
  return S.inputMode === 'motion' ? 'Motion' : COARSE ? 'Touch' : 'Mouse (no controller)';
}

function renderFlow(now) {
  const local = localMode();
  const solo = playerCount() === 1;
  ui.input.textContent = inputLabel();
  ui.connect.hidden = !navigator.hid || manager.playerControllerSlots.length >= manager.maxPlayerControllerSlots || (!local && playerCount() >= MAX_PLAYERS);
  if (navigator.hid) ui.connect.textContent = sessionPads().length ? 'Add controller' : 'Connect controller';
  ui.inputSeg.hidden = !local || !MOTION_POSSIBLE;
  ui.recenter.hidden = !(solo && (players[0].pad || (local && S.inputMode === 'motion')));
  ui.color.hidden = !solo || !!players[0].phone;

  const pad = pads.find((p) => p.calibrating);
  if (S.flow === 'results') { renderResults(); return; }
  if (pad) { renderCalibration(pad, now); return; }
  if (S.flow === 'motion-aim' && local) {
    showCard({
      step: 'Motion',
      title: 'Hold your phone the way you will play',
      body: 'Point it straight ahead and tap Set. Tilt it like a steering wheel to swing left and right, tip it to swing up and down; hold a finger anywhere on the screen to light it.',
      status: S.motion.q ? 'Motion is on' : 'Waiting for motion data… (allow motion access if asked)',
      statusKind: S.motion.q ? 'ok' : 'bad',
      actions: [
        { label: 'Set', run: () => { if (!S.motion.q) { flashHint('No motion data yet.'); return; } setMotionAhead(); S.flow = 'play'; } },
        { label: 'Use touch', ghost: true, run: () => setInputMode('touch') },
      ],
      keys: '',
    });
    return;
  }
  if (S.flow === 'motion-aim') S.flow = 'play';
  hideCard();
}

function renderCalibration(pad, now) {
  const who = playerCount() > 1 && pad.player ? `Player ${pad.player.number} · ` : '';
  const conn = pad.coreSlot.driver?.connectionType;
  switch (pad.flow) {
    case 'safety':
      showCard({
        step: `${who}Before you light it`,
        title: 'Clear the space around you',
        body: 'This demo is about big swings. Move away from people, screens and lamps, and keep a firm grip: a DualSense has no wrist strap.',
        actions: [{ label: 'Ready', run: safetyDone }],
        keys: '✕ or touch the touchpad: ready',
      });
      break;
    case 'bias': {
      const f = pad.coreSlot.fusion;
      const win = pad.gyroWindow.slice(-60);
      const mean = win.reduce((a, b) => a + b, 0) / Math.max(1, win.length);
      const quiet = win.length > 20 && mean < 2.5;
      const elapsed = (now - pad.biasStartedAt) / 1000;
      showCard({
        step: `${who}Calibrate · 1 of 3`,
        title: 'Put the controller down on a table',
        body: 'Leave it still for about 2 seconds while the gyro measures its zero.',
        meter: Math.min(1, elapsed / (conn === 'bluetooth' ? 2.6 : 1.8)),
        status: !f ? 'Waiting for the gyro…' : quiet ? `Quiet (${mean.toFixed(1)}°/s)` : `Not quiet yet (${mean.toFixed(1)}°/s): let go of it`,
        statusKind: quiet ? 'ok' : 'bad',
        actions: [{ label: 'Skip', ghost: true, run: () => { pad.coreSlot.fusion?.cancelCalibration(); afterBias(pad, false); } }],
        keys: '✕ skip (keeps the current gyro zero)',
      });
      if (f && pad.wasCalibrating && !f.calibrating) { pad.wasCalibrating = false; afterBias(pad); }
      break;
    }
    case 'point':
    case 'recenter':
      showCard({
        step: pad.flow === 'point' ? `${who}Calibrate · 2 of 3` : `${who}Welcome back`,
        title: 'Point it at the middle of the screen',
        body: pad.flow === 'point'
          ? 'Hold it like a hilt, any way that feels natural, point it at the centre of the screen, and touch the touchpad.'
          : 'Your grip is saved for this controller. Point it at the centre of the screen and touch the touchpad.',
        actions: [
          { label: 'Set (✕)', run: () => capturePointing(pad) },
          ...(pad.flow === 'recenter' ? [{ label: 'New grip', ghost: true, run: () => { pad.flow = 'point'; } }] : []),
        ],
        keys: pad.flow === 'point' ? 'Touch the touchpad (or ✕) while pointing' : 'Touch the touchpad (or ✕) · ○ new grip',
      });
      break;
    case 'check':
      showCard({
        step: `${who}Calibrate · 3 of 3`,
        title: 'Swing it left, right, up and down',
        body: 'The blade should follow your hand. If it points somewhere else, set the grip again.',
        actions: [
          { label: 'Looks right (✕)', run: () => { pad.flow = 'play'; } },
          { label: 'Set grip again (○)', ghost: true, run: () => { pad.flow = 'point'; } },
        ],
        keys: 'Touch or ✕: done · ○: point again',
      });
      break;
  }
}

function renderResults() {
  const best = Number(localStorage.getItem(bestKey()) || 0);
  const total = S.hits + S.misses;
  const pct = total ? ` (${Math.round((S.hits / total) * 100)}%)` : '';
  const team = S.runPlayers > 1;
  const each = team ? ` ${players.map((p) => `P${p.number} ${p.hits}`).join(' · ')}.` : '';
  showCard({
    step: team ? `Training over · team of ${S.runPlayers}` : 'Training over',
    title: `${S.score} points`,
    body: `${S.hits} hit, ${S.misses} missed${pct}.${each} Best${team ? ` for ${S.runPlayers} players` : ''}: ${best}.`,
    actions: [
      { label: 'Again (✕)', run: () => startRun() },
      { label: 'Free swing (○)', ghost: true, run: () => setMode(0) },
    ],
    keys: '',
    discord: true,
  });
}

// ============================================================
// Modes, runs, views, colour
// ============================================================

function setMode(i) {
  S.modeIdx = (i + MODES.length) % MODES.length;
  ui.mode.textContent = MODES[S.modeIdx].name;
  if (MODES[S.modeIdx].id === 'free') { stopRun(); if (S.flow === 'results') S.flow = 'play'; } else startRun();
}
function startRun() {
  if (pads.some((p) => p.calibrating) || S.flow === 'motion-aim') {
    S.modeIdx = 0; ui.mode.textContent = MODES[0].name;
    flashHint('Finish calibrating first.');
    return;
  }
  clearTargets();
  S.flow = 'play';
  S.running = true;
  S.score = 0; S.combo = 0; S.hits = 0; S.misses = 0;
  for (const p of players) p.hits = 0;
  S.runPlayers = playerCount();
  const now = performance.now();
  S.countdownUntil = now + 3000;
  S.log = new RunLog(MODES[S.modeIdx].id, S.countdownUntil);
  document.body.classList.add('running');
  usage.see('playing', S.runPlayers);
  S.runStartedAt = S.countdownUntil;
  S.runEndsAt = MODES[S.modeIdx].id === 'training' ? S.countdownUntil + TRAINING_SECONDS * 1000 : Infinity;
  S.nextSpawnAt = S.countdownUntil + 300;
  S._lastCount = null;
}
function stopRun() {
  // Endless ends when it's stopped; a training that's stopped isn't finished.
  if (S.running && S.log?.mode === 'endless') endRun(performance.now());
  S.log = null;
  S.running = false;
  document.body.classList.remove('running');
  usage.see('lobby', playerCount());
  S.countdownUntil = 0;
  ui.countdown.hidden = true;
  clearTargets();
}
function updateRun(now) {
  if (!S.running) { ui.timer.textContent = ''; return; }
  if (now < S.countdownUntil) {
    const n = Math.ceil((S.countdownUntil - now) / 1000);
    ui.countdown.hidden = false;
    ui.countdown.textContent = String(n);
    if (S._lastCount !== n) { S._lastCount = n; audio.tick(); }
    return;
  }
  ui.countdown.hidden = true;
  const t = (now - S.runStartedAt) / 1000;
  S.log?.team(playerCount());
  const difficulty = Math.min(1, t / (MODES[S.modeIdx].id === 'training' ? TRAINING_SECONDS : 120));
  if (now >= S.nextSpawnAt && S.flow === 'play') {
    const count = difficulty > 0.55 && Math.random() < difficulty * 0.6 ? 2 : 1;
    for (let i = 0; i < count; i++) spawnTarget(difficulty);
    const rate = 1 + SPAWN_PER_PLAYER * (playerCount() - 1);
    S.nextSpawnAt = now + THREE.MathUtils.lerp(1400, 560, difficulty) * (0.8 + Math.random() * 0.4) / rate;
  }
  if (now >= S.runEndsAt) {
    S.running = false;
    clearTargets();
    const k = bestKey();
    if (S.score > Number(localStorage.getItem(k) || 0)) localStorage.setItem(k, String(S.score));
    S.flow = 'results';
    document.body.classList.remove('running');
    usage.see('over', playerCount());
    endRun(now);
  }
  ui.timer.textContent = Number.isFinite(S.runEndsAt) ? `${Math.max(0, Math.ceil((S.runEndsAt - now) / 1000))} s` : '';
}

function setView(i) {
  if (playerCount() > 1) {
    // A team: one shared first person view, or behind the row.
    S.view = i === VIEW_BEHIND ? VIEW_BEHIND : VIEW_FIRST;
    ui.view.textContent = S.view === VIEW_BEHIND ? 'Behind the row' : 'First person · shared';
  } else {
    S.view = (i + VIEWS.length) % VIEWS.length;
    ui.view.textContent = VIEWS[S.view] + (S.pip ? ' + inset' : '');
  }
  placeRow();
}
function changeView(i) {
  if (playerCount() > 1) {
    // Either direction switches between the team's two views. The choice is saved on its own.
    setView(S.view === VIEW_FIRST ? VIEW_BEHIND : VIEW_FIRST);
    S.coopView = S.view;
    try { localStorage.setItem('blade.coopView', S.view === VIEW_BEHIND ? 'behind' : 'first'); } catch {}
    flashHint(S.view === VIEW_FIRST
      ? 'First person, shared: every player’s blade is in view, in its player’s colour.'
      : 'Behind the row. The side view is for one player.');
    return;
  }
  setView(i);
}

let _hintUntil = 0;
function flashHint(text, ms = 2200) { ui.hint.textContent = text; _hintUntil = performance.now() + ms; }

// ============================================================
// Input: gamepad buttons, keyboard, mouse
// ============================================================

/** The page's own input is the player (no controller, no phone). */
function localMode() { return players.length === 1 && players[0].local; }

function confirmAction(pad = null) {
  if (S.flow === 'results') { startRun(); return; }
  const p = pad && pad.calibrating ? pad : pads.find((q) => q.calibrating);
  if (!p) return;
  switch (p.flow) {
    case 'safety': safetyDone(); break;
    case 'bias': p.coreSlot.fusion?.cancelCalibration(); afterBias(p, false); break;
    case 'point': case 'recenter': capturePointing(p); break;
    case 'check': p.flow = 'play'; break;
  }
}
function backAction(pad = null) {
  if (S.flow === 'results') { setMode(0); return; }
  const p = pad && pad.calibrating ? pad : pads.find((q) => q.calibrating);
  if (p && (p.flow === 'check' || p.flow === 'recenter')) p.flow = 'point';
}

// Host (lab #196): the game's own choices (mode, view, inset, hilt, light, debug, the
// results screen) follow the host's controller only; the keyboard and mouse drive them
// too. A controller's own steps (its calibration, recentring, Share to calibrate again)
// stay with that controller.
function readButtons(pad, gamepads, now) {
  if (!pad.session) { pad.prev = []; pad.r2 = false; return; }
  const gp = pad.coreSlot.effectiveGamepad(gamepads);
  if (!gp) return;
  const pressed = gp.buttons.map((b) => !!(b && (b.pressed || (b.value || 0) > 0.5)));
  const edge = (i) => pressed[i] && !pad.prev[i];
  const host = manager.isHostController(pad.coreSlot.controller);
  pad.r2 = !!pressed[7];
  if (edge(0) && (host || S.flow !== 'results')) confirmAction(pad);
  if (edge(1) && (host || S.flow !== 'results')) backAction(pad);
  if (host && edge(2)) togglePip();
  if (host && edge(4)) setShowHilt(!S.showHilt);
  if (host && edge(5)) setLightMode(S.lightMode === 'latch' ? 'hold' : 'latch');
  if (host && edge(3)) toggleDebug();
  if (edge(8)) beginFlowFromMenu(pad);
  if (host && !pads.some((p) => p.calibrating)) {
    if (edge(12)) setMode(S.modeIdx + 1);
    if (edge(13)) setMode(S.modeIdx - 1);
  }
  if (host && edge(14)) changeView(S.view - 1);
  if (host && edge(15)) changeView(S.view + 1);
  // Hold Options to recenter.
  if (pressed[9]) {
    if (!pad.optionsDownAt) pad.optionsDownAt = now;
    else if (pad.optionsDownAt > 0 && now - pad.optionsDownAt >= RECENTER_HOLD_MS) { recenterNow(pad); pad.optionsDownAt = -1; }
  } else {
    pad.optionsDownAt = 0;
  }
  pad.prev = pressed;
}

function beginFlowFromMenu(pad = firstPad()) {
  if (!pad) { flashHint('Connect a controller first.'); return; }
  stopRun();
  S.modeIdx = 0; ui.mode.textContent = MODES[0].name;
  pad.grip = null;
  pad.flow = 'point';
  if (pad.controllerKey) try { localStorage.removeItem(`blade.grip.${pad.controllerKey}`); } catch {}
  beginBias(pad);
}
function togglePip() {
  if (playerCount() > 1) { flashHint('The inset is for one player.'); return; }
  S.pip = !S.pip; setView(S.view);
}
function setShowHilt(on) {
  S.showHilt = !!on;
  try { localStorage.setItem('blade.showHilt', S.showHilt ? '1' : '0'); } catch {}
  if (S.showHilt) fpCam.layers.enable(HILT_LAYER); else fpCam.layers.disable(HILT_LAYER);
  for (const p of players) p.rig.bands.visible = S.showHilt;   // the colour bands are part of the hilt; the label stays
  ui.hilt.textContent = S.showHilt ? 'Hilt: shown' : 'Hilt: hidden (blade only)';
}
function setLightMode(mode) {
  S.lightMode = mode === 'latch' ? 'latch' : 'hold';
  try { localStorage.setItem('blade.light', S.lightMode); } catch {}
  for (const pad of pads) pad.latch.reset();
  pointerLatch.reset();
  ui.light.textContent = S.lightMode === 'latch' ? 'Light: always on (tap)' : 'Light: hold';
  ui.light.classList.toggle('info', S.lightMode === 'latch');
}
function toggleDebug() { S.debug = !S.debug; ui.debug.hidden = !S.debug; }

window.addEventListener('keydown', (e) => {
  audio.unlock(); updateSoundChip();
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === 'v') changeView(S.view + 1);
  else if (k === 'm') setMode(S.modeIdx + 1);
  else if (k === 'p') togglePip();
  else if (k === 'i') setShowHilt(!S.showHilt);
  else if (k === 'l') setLightMode(S.lightMode === 'latch' ? 'hold' : 'latch');
  else if (k === 'h') toggleDebug();
  else if (k === 'r') recenterNow(firstPad());
  else if (k === 'c') beginFlowFromMenu();
  else if (k === 'q') { if (ui.join.hidden) openJoin(); else closeJoin(); }
  else if (k === 't') { if (S.recording) finishRecording(); else startRecording(); }
  else if (k === '[') setPlayerColor(players[0], players[0].colorIdx - 1);
  else if (k === ']') setPlayerColor(players[0], players[0].colorIdx + 1);
  else if (k === 'enter') confirmAction();
  else if (k === 'escape' || k === 'backspace') { if (!ui.join.hidden) closeJoin(); else backAction(); }
  else if (k === ' ') { S.spaceLit = !S.spaceLit; e.preventDefault(); }
});
// Mouse and touch. A finger anywhere lights the blade (while it stays down)
// and its position aims it; with several fingers the last one aims.
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch' && !S.touchIds.has(e.pointerId)) return;
  S.mouse.x = e.clientX / window.innerWidth; S.mouse.y = e.clientY / window.innerHeight; S.mouse.inside = true;
  if (S.tapPointers.has(e.pointerId)) pointerLatch.move(e.clientX, e.clientY);
});
canvas.addEventListener('pointerdown', (e) => {
  S.mouse.touch = e.pointerType === 'touch';
  if (S.mouse.touch) { S.touchIds.add(e.pointerId); try { canvas.setPointerCapture(e.pointerId); } catch {} }
  S.mouse.x = e.clientX / window.innerWidth; S.mouse.y = e.clientY / window.innerHeight;
  S.mouse.down = true;
  if (e.button === 0 || e.pointerType === 'touch') {
    S.tapPointers.set(e.pointerId, true);
    pointerLatch.down(e.clientX, e.clientY, performance.now());
  }
  audio.unlock(); updateSoundChip();
});
const pointerEnd = (e) => {
  // Only a press that began on the scene can tap; a chip or button press never toggles.
  if (S.tapPointers.delete(e.pointerId) && S.lightMode === 'latch' && localMode()) {
    pointerLatch.up(performance.now(), e.type === 'pointerup' && S.flow === 'play');
  }
  if (e.pointerType === 'touch') { S.touchIds.delete(e.pointerId); S.mouse.down = S.touchIds.size > 0; }
  else S.mouse.down = false;
};
window.addEventListener('pointerup', pointerEnd);
window.addEventListener('pointercancel', pointerEnd);
canvas.addEventListener('pointerleave', () => { S.mouse.inside = false; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());   // long-press menu on phones
// iOS only lets audio start from a touchend or click.
window.addEventListener('touchend', () => { audio.unlock(); updateSoundChip(); }, { passive: true });

// Pointer aim: the finger or cursor sets heading and pitch, smoothed.
let _mouseR = quat();
function mouseRotation() {
  _mouseR = qSlerp(_mouseR, aimRotation(pointerAim(S.mouse.x, S.mouse.y, S.mouse.touch)), 0.5);
  return _mouseR;
}

ui.connect.addEventListener('click', () => {
  audio.unlock(); updateSoundChip();
  const api = window.electronAPI;
  if (api && typeof api.setHeldHidDevices === 'function') { try { api.setHeldHidDevices(manager.heldHidDescriptors()); } catch {} }
  if (manager.playerControllerSlots.length >= manager.maxPlayerControllerSlots) { flashHint('There is no room for another controller.'); return; }
  // No slot is named: the controller is Available, and a press on it binds a slot.
  manager.connectHidDevice().catch((err) => flashHint(`Couldn't connect: ${err.message}`, 4000));
});
function updateSoundChip() {
  const on = audio.ready;
  ui.sound.textContent = on ? 'Sound on' : 'Sound off: click';
  ui.sound.classList.toggle('warn', !on);
}
ui.sound.addEventListener('click', () => { audio.unlock(); setTimeout(updateSoundChip, 50); });
if (window.electronAPI && window.electronAPI.quit) {
  ui.quit.hidden = false;
  ui.quit.addEventListener('click', () => { resetFeedback(); setTimeout(() => window.electronAPI.quit(), 60); });
}

// ============================================================
// Debug readout
// ============================================================

function updateDrift(pad, now, r) {
  // Heading change while the pad is at rest = yaw drift.
  const still = pad.gyroDps < 2;
  const yaw = headingPitch(r).yaw;
  if (!still) { pad.restYaw = null; return; }
  if (pad.restYaw == null) { pad.restYaw = yaw; pad.restSince = now; return; }
  const mins = (now - pad.restSince) / 60000;
  if (mins > 0.05) pad.driftDegPerMin = THREE.MathUtils.radToDeg(yaw - pad.restYaw) / mins;
}

let _debugAt = 0;
function renderDebug(now) {
  if (!S.debug || now - _debugAt < 120) return;
  _debugAt = now;
  const p0 = players[0];
  const pad = p0.pad;
  const f = pad?.coreSlot.fusion;
  const hp = headingPitch(p0.lastR);
  const deg = THREE.MathUtils.radToDeg;
  const lines = [
    `input      ${pad ? `${pad.coreSlot.hidDevice?.productName || '?'} (${pad.coreSlot.driver?.connectionType || '?'})` : p0.phone ? 'phone controller' : 'this screen'}   players ${playerCount()}`,
    `flow       ${S.flow}${pad ? ` · pad ${pad.flow}` : ''}${f?.calibrating ? ' · gyro calibrating' : ''}`,
    `heading    ${deg(hp.yaw).toFixed(1)}°   pitch ${deg(hp.pitch).toFixed(1)}°`,
    `gyro       ${pad ? pad.gyroDps.toFixed(1) : '-'} °/s   swing ${p0.speed.toFixed(1)} rad/s`,
    `reports    ${pad ? pad.reportTimes.length : '-'} Hz   age ${pad?.lastReportAt ? (now - pad.lastReportAt).toFixed(1) : '-'} ms`,
    `drift      ${pad ? pad.driftDegPerMin.toFixed(2) : '-'} °/min at rest   recentered ${pad?.recenteredAt ? ((now - pad.recenteredAt) / 1000).toFixed(0) + ' s ago' : 'never'}`,
    `bias       ${f ? `${f.bias.x.toFixed(1)}, ${f.bias.y.toFixed(1)}, ${f.bias.z.toFixed(1)} raw` : '-'}`,
    `phones     ${phones.size} (${[...phones.values()].filter(canJoin).length} available)   relay ${phoneHost.status}${phoneHost.code ? ` · ${phoneHost.code}` : ''}`,
    `targets    ${targets.length}   hits ${S.hits}   missed ${S.misses}`,
    `${S.recording ? `REC ${((now - S.recording.startedAt) / 1000).toFixed(1)} s  ${S.recording.samples.length} samples` : 'T: record a 10 s IMU trace'}`,
  ];
  ui.debug.textContent = lines.join('\n');
}

// ============================================================
// Frame loop
// ============================================================

let lastFrame = performance.now();

/** The manager unbound a Pad's slot (or its gyro went away): unbind ours, and its player is removed. */
function endPad(pad, reason = 'game') {
  if (!pad.session) return;
  pad.session = false;
  pad.grip = null;
  pad.flow = 'play';
  pad.pending.length = 0;
  table.unbindController(pad, { reason });
  if (!table.count) stopRun();
  renderJoin();
}

/** Gyro controllers whose slot was just bound (their players join), or whose gyro went away. */
function syncPads() {
  for (const pad of [...pads]) {
    if (pad.ready && !pad.session) {
      // The manager just bound a slot to a gyro controller (a press): its player joins here.
      if (!table.joinPlayerWithController(pad, { how: 'press', now: performance.now() })) {
        // Four players already: unbind the manager's slot, so the controller stays Available.
        // The press that bound it is still down: hold that controller off for the cooldown.
        manager.unbindPlayerControllerSlot(pad.coreSlot, { reason: 'game', cooldown: true });
        flashHint('The game has four players.');
        continue;
      }
      // Start its safety → calibration flow.
      pad.session = true;
      stopRun();
      S.modeIdx = 0; ui.mode.textContent = MODES[0].name;
      if (S.flow === 'results') S.flow = 'play';
      beginFlow(pad);
      // The manager sets the player colour when it binds the slot; put the blade colour back after it.
      setTimeout(() => { pad.lightbarSent = null; syncLightbar(pad); }, 700);
    } else if (pad.session && pad.available && !pad.coreSlot.fusion) {
      // The controller is Available but its gyro is gone (its WebHID side closed): its player can't play.
      // (An Unavailable controller keeps its slot, and so its player, until the manager unbinds it.)
      endPad(pad, 'game');
    }
  }
}

/** This frame's held rotation from one of a player's controllers, the samples since the last frame, and whether it wants light. */
function readController(c, p, now, dt) {
  const latch = S.lightMode === 'latch';
  if (c.kind === 'local') {
    const r = S.inputMode === 'motion' && S.motion.grip && S.motion.q ? motionRotation() : mouseRotation();
    const want = (latch ? pointerLatch.on : S.mouse.down) || S.spaceLit;
    return { r, samples: [{ t: p.lastT || now - dt * 1000, r: p.lastR }, { t: now, r }], want, canLight: S.flow === 'play' };
  }
  if (c.kind === 'pad') {
    const pad = c;
    let r, samples;
    if (pad.grip && pad.pending.length) {
      samples = [{ t: p.lastT || pad.pending[0].t, r: p.lastR }, ...pad.pending];
      r = pad.pending[pad.pending.length - 1].r;
    } else {
      r = pad.grip ? p.lastR : quat();
      samples = [];
    }
    pad.pending = [];
    pad.gate.update(pad.touching, now, pad.clicked);
    const want = (latch ? pad.latch.on : pad.gate.on) || pad.r2 || S.spaceLit || pad.flow === 'check';
    return { r, samples, want, canLight: S.flow === 'play' && (pad.flow === 'play' || pad.flow === 'check') };
  }
  const ph = c;   // a phone controller
  let r = p.lastR, samples = [];
  if (ph.pending.length) {
    samples = [{ t: p.lastT || ph.pending[0].t, r: p.lastR }, ...ph.pending];
    r = ph.pending[ph.pending.length - 1].r;
    ph.pending = [];
  }
  const want = ph.available && ph.lit && now - ph.lastAt < STALE_MS;
  return { r, samples, want, canLight: S.flow === 'play' };
}

/**
 * Input is read per player, from the controllers in its slots. With several,
 * the one that moved last swings the blade (a player has one today).
 */
function readPlayer(p, now, dt) {
  let best = null;
  for (const slot of p.playerControllerSlots) {
    const input = readController(slot.controller, p, now, dt);
    if (!best || (input.samples.length && !best.samples.length)) best = input;
  }
  return best || { r: p.lastR, samples: [], want: false, canLight: false };
}

function frame() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  const gamepads = (navigator.getGamepads && navigator.getGamepads()) || [];
  manager.ingestFrame(gamepads, now);
  pollHostPromptClose(gamepads);
  syncPads();
  for (const pad of pads) readButtons(pad, gamepads, now);

  // Touch confirms a controller's calibration steps.
  for (const pad of pads) {
    if (!pad.touchRise) continue;
    pad.touchRise = false;
    if (['safety', 'point', 'recenter', 'check'].includes(pad.flow)) confirmAction(pad);
  }

  let maxExt = 0, maxSpeed = 0;
  for (const p of players) {
    const { r, samples, want: w, canLight } = readPlayer(p, now, dt);
    const want = w && canLight;
    if (want !== p.lit) {
      p.lit = want;
      if (want) audio.ignite(); else audio.retract();
    }
    p.extension = THREE.MathUtils.clamp(p.extension + (p.lit ? dt / 0.09 : -dt / 0.16), 0, 1);

    // Swing speed (fastest pair this frame)
    let speed = 0;
    for (let i = 1; i < samples.length; i++) {
      const dts = (samples[i].t - samples[i - 1].t) / 1000;
      if (dts > 0) speed = Math.max(speed, angularSpeed(samples[i - 1].r, samples[i].r, dts));
    }
    p.speed = THREE.MathUtils.lerp(p.speed, speed, speed > p.speed ? 0.6 : 0.15);

    if (S.flow === 'play' && (!p.pad || p.pad.flow === 'play')) processHits(p, samples);
    p.lastR = r;
    p.lastT = samples.length ? samples[samples.length - 1].t : now;

    poseHilt(p.rig, r);
    updateTrail(p, samples);
    p.rig.bladeGroup.visible = p.extension > 0.001;
    p.rig.bladeGroup.scale.set(1, 1, Math.max(0.001, p.extension));
    p.rig.light.intensity = 2.2 * p.extension;
    if (p.pad) updateDrift(p.pad, now, r);
    maxExt = Math.max(maxExt, p.extension);
    maxSpeed = Math.max(maxSpeed, p.speed);
  }

  updateTargets(dt);
  updateSparks(dt);
  updateRun(now);
  audio.update(maxExt, maxSpeed);

  renderFlow(now);
  renderHud(now);
  renderDebug(now);
  draw();
  requestAnimationFrame(frame);
}

function updateTrail(p, samples) {
  const { trailHist, trailPos, trailCol, trailGeo } = p.rig;
  const lit = p.extension > 0.6;
  if (lit) {
    for (const s of samples.slice(1)) {
      const w = wristAt(s.r);
      const d = qRotate(s.r, FORWARD);
      const r1 = BLADE_R0 + BLADE_LEN * p.extension;
      trailHist.push({
        base: new THREE.Vector3(w.x + d.x * (BLADE_R0 + 0.25), w.y + d.y * (BLADE_R0 + 0.25), w.z + d.z * (BLADE_R0 + 0.25)),
        tip: new THREE.Vector3(w.x + d.x * r1, w.y + d.y * r1, w.z + d.z * r1),
      });
    }
  } else if (trailHist.length) {
    trailHist.shift();
  }
  while (trailHist.length > TRAIL_LEN) trailHist.shift();
  const c = new THREE.Color(COLORS[p.colorIdx].hex);
  const fast = Math.min(1, Math.max(0, (p.speed - 3) / 8));
  for (let i = 0; i < TRAIL_LEN; i++) {
    const h = trailHist[Math.max(0, trailHist.length - TRAIL_LEN + i)] || trailHist[trailHist.length - 1];
    const k = (i / (TRAIL_LEN - 1)) * fast * 0.7;
    for (let j = 0; j < 2; j++) {
      const pt = h ? (j ? h.tip : h.base) : null;
      const o = (i * 2 + j) * 3;
      trailPos[o] = pt ? pt.x : 0; trailPos[o + 1] = pt ? pt.y : -50; trailPos[o + 2] = pt ? pt.z : 0;
      trailCol[o] = c.r * k; trailCol[o + 1] = c.g * k; trailCol[o + 2] = c.b * k;
    }
  }
  trailGeo.attributes.position.needsUpdate = true;
  trailGeo.attributes.color.needsUpdate = true;
}

function renderHud(now) {
  ui.score.textContent = String(S.score);
  ui.combo.textContent = S.combo >= 2 ? `×${S.combo}` : '';
  const best = Number(localStorage.getItem(bestKey(S.running || S.flow === 'results' ? S.runPlayers : playerCount())) || 0);
  ui.best.textContent = MODES[S.modeIdx].id !== 'free' && best ? `best ${best}` : '';
  if (now < _hintUntil) return;
  const local = localMode();
  const room = manager.availableHidEntriesWithoutPlayerControllerSlot().length && playerCount() < MAX_PLAYERS;
  const phoneWaiting = !table.full && [...phones.values()].some(canJoin);
  let h;
  if (playerCount() > 1) {
    h = room ? 'Controller found: press ✕ on it to join · ' : '';
    if (phoneWaiting) h += 'Phone controller connected: press Join on the phone · ';
    h += 'Co-op: everyone swings at the same targets, one team score · V view: first person or behind the row · M mode · Phone as controller (Q) adds players';
  } else if (local && room) {
    h = 'Controller found: press ✕ on it to start';
  } else if (local && phoneWaiting) {
    h = 'Phone controller connected: press Join on the phone to play';
  } else if (players[0].phone) {
    h = 'Playing with a phone controller · M mode · Phone as controller (Q) adds players · press ✕ on a controller to join';
  } else if (local && S.inputMode === 'motion') {
    h = (S.lightMode === 'latch' ? 'Tap to light, tap again to put it out' : 'Hold anywhere to light') + ' · tilt the phone like a wheel to swing · Recenter: point ahead and tap it · tap the chips for view, mode and colour';
  } else if (local && COARSE) {
    h = (S.lightMode === 'latch' ? 'Tap to light, tap again to put it out' : 'Hold anywhere to light') + ' · drag to swing · tap the chips for view, mode and colour';
  } else if (local) {
    h = 'No controller: move the mouse to aim, ' + (S.lightMode === 'latch' ? 'click to light, click again to put it out,' : 'hold the button') + ' or press Space to light the blade · Connect a DualSense, or use a phone as controller (Q) · V view · M mode · P inset · I hilt · L light · H readout';
  } else if (!pads.some((p) => p.calibrating)) {
    h = (S.lightMode === 'latch' ? 'Tap the touchpad to light, tap again to put it out' : 'Touch the touchpad to light') + ' · swipe for colour · D-pad ←→ view, ↑↓ mode · hold Options: recenter · □ inset · L1 hilt · R1 light · △ readout · Create: calibrate';
  } else {
    h = 'Calibrating';
  }
  ui.hint.textContent = h;
}

function draw() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, w, h);
  renderer.clear();
  const main = CAMS[S.view];
  sizeCam(main, w, h);
  renderer.render(scene, main);
  if (S.pip) {
    const pw = Math.round(w * 0.28), ph = Math.round(pw * 0.62), m = 16;
    const x = w - pw - m, y = 60;   // y from the bottom in GL; keep clear of the hint
    const inset = S.view === 2 ? fpCam : sideCam;
    sizeCam(inset, pw, ph);
    renderer.setScissorTest(true);
    renderer.setScissor(x, y, pw, ph);
    renderer.setViewport(x, y, pw, ph);
    renderer.clear();
    renderer.render(scene, inset);
    renderer.setScissorTest(false);
    Object.assign(ui.pipFrame.style, { left: `${x}px`, bottom: `${y}px`, width: `${pw}px`, height: `${ph}px` });
    ui.pipFrame.hidden = false;
  } else {
    ui.pipFrame.hidden = true;
  }
}

// ============================================================
// The page's own phone input: Touch or Motion (one at a time)
// ============================================================

const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const MOTION_POSSIBLE = COARSE && typeof DeviceOrientationEvent !== 'undefined';

function renderInputSeg() {
  for (const b of ui.inputSeg.querySelectorAll('button')) b.classList.toggle('on', b.dataset.mode === S.inputMode);
}

/** Switch input. Called from a tap, so iOS can show its motion permission prompt. */
function setInputMode(mode) {
  if (mode === 'motion') {
    const ask = typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function'
      ? DeviceOrientationEvent.requestPermission() : Promise.resolve('granted');
    ask.then((state) => {
      if (state !== 'granted') { flashHint('Motion access was not allowed, so Touch stays on.', 4000); return; }
      listenMotion();
      S.inputMode = 'motion';
      try { localStorage.setItem('blade.input', 'motion'); } catch {}
      S.motion.grip = null;
      stopRun(); S.modeIdx = 0; ui.mode.textContent = MODES[0].name;
      S.flow = 'motion-aim';
      renderInputSeg();
    }).catch(() => flashHint('Motion is not available here, so Touch stays on.', 4000));
    return;
  }
  S.inputMode = 'touch';
  try { localStorage.setItem('blade.input', 'touch'); } catch {}
  if (S.flow === 'motion-aim') S.flow = 'play';
  renderInputSeg();
}

function listenMotion() {
  if (S.motion.listening) return;
  S.motion.listening = true;
  window.addEventListener('deviceorientation', onDeviceOrientation);
}

function onDeviceOrientation(e) {
  if (e.alpha == null || e.beta == null || e.gamma == null) return;
  const screenAngle = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
  S.motion.q = phoneQuat(e.alpha, e.beta, e.gamma, screenAngle);
  S.motion.events++;
}

function setMotionAhead() { S.motion.grip = { ...S.motion.q }; _motionR = quat(); }

/** The blade from this phone's motion, relative to "straight ahead" (blade-motion.js), smoothed. */
let _motionR = quat();
function motionRotation() {
  _motionR = qSlerp(_motionR, aimRotation(motionAim(S.motion.q, S.motion.grip)), 0.6);
  return _motionR;
}

// ============================================================
// Boot
// ============================================================

async function boot() {
  account.start();
  table.start();   // with no controller yet, the page itself is the one player
  setView(0);
  setShowHilt(S.showHilt);
  ui.hilt.addEventListener('click', () => setShowHilt(!S.showHilt));
  setLightMode(S.lightMode);
  ui.light.addEventListener('click', () => setLightMode(S.lightMode === 'latch' ? 'hold' : 'latch'));
  ui.view.addEventListener('click', () => changeView(S.view + 1));
  ui.mode.addEventListener('click', () => setMode(S.modeIdx + 1));
  ui.color.addEventListener('click', () => setPlayerColor(players[0], players[0].colorIdx + 1));
  ui.phone.addEventListener('click', () => { audio.unlock(); updateSoundChip(); if (ui.join.hidden) openJoin(); else closeJoin(); });
  ui.joinClose.addEventListener('click', closeJoin);
  for (const b of ui.inputSeg.querySelectorAll('button')) b.addEventListener('click', () => setInputMode(b.dataset.mode));
  ui.recenter.addEventListener('click', () => {
    const p0 = players[0];
    if (p0.pad) recenterNow(p0.pad);
    else if (S.motion.q) { setMotionAhead(); flashHint('Recentered: straight ahead is where the phone points now.'); }
  });
  renderInputSeg();
  if (S.inputMode === 'motion') {
    // Android needs no permission; iOS asks again from a tap (the Motion button).
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') S.inputMode = 'touch';
    else { listenMotion(); S.flow = 'motion-aim'; }
    renderInputSeg();
  }
  ui.mode.textContent = MODES[0].name;
  // A reload keeps the room: if this tab already had one, open it again. Phones that
  // had joined ask to join again when they hear from this page (no new press).
  if (sessionStorage.getItem('blade.room')) phoneHost.connect();
  if (navigator.hid) {
    await manager.autoPoolApprovedHid().catch(() => {});
    manager.wireHidHotplug();
    setInterval(() => { manager.autoPoolApprovedHid().catch(() => {}); }, 3000);
  } else {
    if (COARSE) ui.connect.hidden = true;
    else { ui.connect.textContent = 'WebHID needs Chrome or Edge'; ui.connect.disabled = true; }
  }
  requestAnimationFrame(frame);
}
boot();
