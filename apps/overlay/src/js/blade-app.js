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
// How the parts fit:
//  - ControllerManager (one slot) owns WebHID pooling, the driver and the
//    per-controller SensorFusion. Its 'hid-report' event arrives after the
//    fusion has ingested each report, so we keep every orientation sample
//    (250 Hz over Bluetooth) for the hit test, not one per frame.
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
// ============================================================

import * as THREE from 'three';
import { ControllerManager, identityKey } from '@usersfirst/controller-core';
import {
  FORWARD, quat, qYaw, qFromAxisAngle, qMul, qRotate, qSlerp,
  heldRotation, recenterYaw, headingPitch, sweepSegment, cutNormal, angularSpeed,
  TouchGate, SwipeDetector,
} from '@usersfirst/controller-core/swing';
import { BladeAudio } from './blade-audio.js';

// ── Tunables ──
const BLADE_R0 = 0.17;            // hilt top (blade base), metres from the wrist pivot
const BLADE_LEN = 1.3;
const BLADE_R1 = BLADE_R0 + BLADE_LEN;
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

const COLORS = [
  { name: 'Cyan', hex: 0x3fe0ff },
  { name: 'Amber', hex: 0xffa526 },
  { name: 'Magenta', hex: 0xff4fd8 },
  { name: 'Lime', hex: 0x8dff4a },
  { name: 'Violet', hex: 0x9b7bff },
  { name: 'White', hex: 0xeef3ff },
];
const VIEWS = ['First person', 'Behind', 'Side'];
const MODES = [
  { id: 'free', name: 'Free swing' },
  { id: 'training', name: 'Training · 60 s' },
  { id: 'endless', name: 'Endless' },
];
const PLAYER1_LIGHTBAR = { r: 0, g: 64, b: 255 };   // manager default for P1

// ── DOM ──
const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const ui = {
  view: $('chip-view'), mode: $('chip-mode'), input: $('chip-input'), color: $('chip-color'),
  score: $('score'), combo: $('combo'), timer: $('timer'), best: $('best'),
  hint: $('hint'), debug: $('debug'), flash: $('flash'), pipFrame: $('pip-frame'), countdown: $('countdown'),
  connect: $('btn-connect'), sound: $('btn-sound'), hilt: $('btn-hilt'), light: $('btn-light'),
  inputSeg: $('input-seg'), recenter: $('btn-recenter'), quit: $('btn-quit'),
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

// ── Controller ──
const manager = new ControllerManager({ slotIds: ['p1'] });
const slot = manager.slots[0];
window.__blade = { manager, get state() { return S; }, setInputMode: (m) => setInputMode(m) };   // DevTools

const audio = new BladeAudio();
const gate = new TouchGate({ releaseMs: 50 });
const swipe = new SwipeDetector({ distance: 520 });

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
const padLatch = new TapLatch(140);      // DualSense touchpad units (x 0..1919)
const pointerLatch = new TapLatch(14);   // CSS pixels

// ── State ──
const S = {
  view: 0,
  pip: false,
  // Setting: show the hilt in first person. Off = "blade only". The other views
  // always show it, because the figure is holding it.
  showHilt: localStorage.getItem('blade.showHilt') !== '0',
  // Setting: 'hold' lights only while touching; 'latch' (always on) flips on a tap.
  lightMode: localStorage.getItem('blade.light') === 'latch' ? 'latch' : 'hold',
  tapPointers: new Map(),   // pointerId → started on the canvas (only those can tap)
  debug: false,
  modeIdx: 0,
  colorIdx: 0,
  lit: false,
  extension: 0,
  grip: null,           // fusion orientation in the "point at the screen" pose
  yawOffset: 0,
  unitKey: null,
  // flow: 'safety' | 'bias' | 'point' | 'check' | 'recenter' | 'play' | 'results'
  // (mouse mode is always 'play' or 'results')
  flow: 'play',
  padSession: false,    // a gyro controller holds the slot
  biasStartedAt: 0,
  wasCalibrating: false,
  safetyDone: sessionStorage.getItem('blade.safety') === '1',
  // touch, from the latest report
  touching: false,
  touchRise: false,
  clicked: false,
  r2: false,
  // samples since the last frame: { t, r } held rotations
  pending: [],
  lastR: quat(),
  lastT: 0,
  speed: 0,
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
  // diagnostics
  reportTimes: [],
  lastReportAt: 0,
  gyroDps: 0,
  gyroWindow: [],
  restYaw: null,
  restSince: 0,
  driftDegPerMin: 0,
  recenteredAt: 0,
  recording: null,
  // mouse fallback
  mouse: { x: 0.5, y: 0.55, down: false, inside: false, touch: false },
  touchIds: new Set(),
  // Setting (no controller): 'touch' | 'motion'. One at a time; default touch.
  inputMode: localStorage.getItem('blade.input') === 'motion' ? 'motion' : 'touch',
  motion: { q: null, grip: null, listening: false, events: 0 },
  spaceLit: false,
  optionsDownAt: 0,
};

const gp = { prev: [] };
function bestKey() { return `blade.best.${MODES[S.modeIdx].id}`; }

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

// Mannequin (layer 1: hidden in first person)
const MANNEQUIN_LAYER = 1;
const mannequin = new THREE.Group();
const limbMat = new THREE.MeshStandardMaterial({ color: 0x6b7385, roughness: 0.7 });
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
scene.add(mannequin);

function placeLimb(mesh, a, b) {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  mesh.position.copy(mid);
  const dir = b.clone().sub(a);
  mesh.scale.set(1, dir.length(), 1);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
}

// Hilt + blade. The group's origin is the wrist pivot; the hilt runs along -Z.
// The hilt's own meshes sit on HILT_LAYER so first person can hide them
// ("blade only") while the blade, a child group on layer 0, stays visible.
const HILT_LAYER = 2;
const hilt = new THREE.Group();
scene.add(hilt);
{
  const brass = new THREE.MeshStandardMaterial({ color: 0xb08a4a, metalness: 0.85, roughness: 0.35 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a2c1c, roughness: 0.75 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.9, roughness: 0.3 });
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
}
const bladeGroup = new THREE.Group();
bladeGroup.position.z = -BLADE_R0;
hilt.add(bladeGroup);
function bladeMesh(radius, color, opacity, additive) {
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
}
const bladeCore = bladeMesh(0.011, 0xffffff, 1, false);
const bladeGlow = bladeMesh(0.03, COLORS[0].hex, 0.55, true);
const bladeHalo = bladeMesh(0.075, COLORS[0].hex, 0.16, true);
const bladeLight = new THREE.PointLight(COLORS[0].hex, 0, 4, 1.6);
bladeLight.position.z = -BLADE_LEN / 2;
bladeGroup.add(bladeLight);

// Swing trail: a ribbon between the recent base and tip positions.
const trailGeo = new THREE.BufferGeometry();
const trailPos = new Float32Array(TRAIL_LEN * 2 * 3);
const trailCol = new Float32Array(TRAIL_LEN * 2 * 3);
trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
{
  const idx = [];
  for (let i = 0; i < TRAIL_LEN - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  trailGeo.setIndex(idx);
}
const trail = new THREE.Mesh(trailGeo, new THREE.MeshBasicMaterial({
  vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
}));
trail.frustumCulled = false;
scene.add(trail);
const trailHist = [];   // [{ base: Vector3, tip: Vector3 }]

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
fpCam.position.set(0.04, 1.4, 0.3);
fpCam.lookAt(0.08, 0.95, -4);
const rearCam = new THREE.PerspectiveCamera(48, 1, 0.05, 80);
rearCam.position.set(1.7, 2.45, 2.5);
rearCam.lookAt(-0.1, 1.15, -1.8);
rearCam.layers.enable(MANNEQUIN_LAYER);
rearCam.layers.enable(HILT_LAYER);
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

/** The wrist swings on the elbow a little with the blade, so swings read naturally. */
function wristAt(r) {
  const d = bladeDir(r);
  const f = REST_DIR.clone().lerp(d, WRIST_FOLLOW).normalize();
  return { x: ELBOW.x + f.x * FOREARM, y: ELBOW.y + f.y * FOREARM, z: ELBOW.z + f.z * FOREARM };
}

function poseHilt(r) {
  const w = wristAt(r);
  hilt.position.set(w.x, w.y, w.z);
  hilt.quaternion.set(r.x, r.y, r.z, r.w);
  const wv = new THREE.Vector3(w.x, w.y, w.z);
  placeLimb(upperArm, SHOULDER, ELBOW);
  placeLimb(forearm, ELBOW, wv);
  hand.position.copy(wv);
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
  // Aim at a point the blade can reach: a shell around the wrist.
  const yaw = (Math.random() * 2 - 1) * 0.95;
  const pitch = -0.35 + Math.random() * 1.0;
  const reach = 0.6 + Math.random() * 0.75;
  const wrist = wristAt(quat());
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

function updateTargets(dt, now) {
  for (const t of targets) {
    if (!t.alive) continue;
    t.vel.addScaledVector(GRAVITY, dt);
    t.mesh.position.addScaledVector(t.vel, dt);
    t.mesh.rotation.x += t.spin.x * dt;
    t.mesh.rotation.y += t.spin.y * dt;
    if (t.mesh.position.z > 0.15 || t.mesh.position.y < -0.5) {
      // Missed: it reaches the player.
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

/** Sweep every pair of consecutive samples this frame against every target. */
function processHits(samples) {
  if (S.extension < 0.6 || targets.length === 0) return;
  const r1 = BLADE_R0 + BLADE_LEN * S.extension;
  for (let i = 1; i < samples.length; i++) {
    const qA = samples[i - 1].r, qB = samples[i].r;
    for (const t of targets) {
      if (!t.alive) continue;
      const p = t.mesh.position;
      const res = sweepSegment({
        qA, qB, pivot: wristAt, r0: BLADE_R0, r1, thickness: BLADE_THICKNESS,
        center: { x: p.x, y: p.y, z: p.z }, radius: t.radius,
      });
      if (res.hit) onHit(t, qA, qB);
    }
  }
}

function onHit(t, qA, qB) {
  const n = cutNormal(qA, qB) || { x: 0, y: 1, z: 0 };
  sliceTarget(t, n, COLORS[S.colorIdx].hex);
  S.combo++;
  S.hits++;
  S.score += 10 * (1 + Math.floor(S.combo / 5));
  audio.hit();
  rumble(0.35, 0.9, 70);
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

function rumble(strong, weak, ms) {
  const d = slot.driver;
  if (!d || typeof d.setRumble !== 'function') return;
  slot.fusion?.suppressCalibrationFor?.(ms + 80);
  d.setRumble(strong, weak, ms).catch?.(() => {});
}

let _lightbarSent = null;
function syncLightbar() {
  const d = slot.driver;
  if (!d || typeof d.setPlayerFeedback !== 'function') return;
  const c = new THREE.Color(COLORS[S.colorIdx].hex);
  const lb = { r: Math.round(c.r * 255), g: Math.round(c.g * 255), b: Math.round(c.b * 255) };
  const keyStr = `${lb.r},${lb.g},${lb.b}`;
  if (_lightbarSent === keyStr) return;
  _lightbarSent = keyStr;
  d.setPlayerFeedback({ lightbar: lb }).catch?.(() => {});
}

function resetFeedback() {
  const d = slot.driver;
  if (!d) return;
  try { d.setRumble?.(0, 0, 10); } catch {}
  try { d.setPlayerFeedback?.({ lightbar: PLAYER1_LIGHTBAR }); } catch {}
  _lightbarSent = null;
}
window.addEventListener('pagehide', resetFeedback);
window.addEventListener('beforeunload', resetFeedback);
document.addEventListener('visibilitychange', () => { if (document.hidden) { try { slot.driver?.setRumble?.(0, 0, 10); } catch {} } });

// ============================================================
// HID reports (report rate, not frame rate)
// ============================================================

function fusionQuat(f) { const o = f.orientation; return { x: o.x, y: o.y, z: o.z, w: o.w }; }

slot.on((s, reason, data) => {
  if (reason !== 'hid-report' || !data) return;
  const now = performance.now();
  const f = slot.fusion;
  if (f) f.yawReturnHalfLife = 0;   // a blade held to one side must stay there

  S.lastReportAt = now;
  S.reportTimes.push(now);
  while (S.reportTimes.length && now - S.reportTimes[0] > 1000) S.reportTimes.shift();

  // Touch (DualSense touchpad; any driver that reports `touchpad`).
  const tp = data.touchpad && data.touchpad[0];
  const touching = !!(tp && tp.active);
  if (touching && !S.touching) S.touchRise = true;
  if (touching && !S.touching) padLatch.down(tp.x, tp.y || 0, now);
  else if (touching) padLatch.move(tp.x, tp.y || 0);
  else if (S.touching && S.lightMode === 'latch') padLatch.up(now, S.flow === 'play');
  S.touching = touching;
  S.clicked = !!data.touchpadButton;
  if (S.lit && S.flow === 'play') {
    const dir = swipe.update(touching, tp ? tp.x : 0);
    if (dir) setColor(S.colorIdx + dir);
  } else {
    swipe.update(false, 0);
  }

  if (data.gyro) {
    const scale = data.gyroScale || (2000 / 32768);
    S.gyroDps = Math.hypot(data.gyro.x - (f?.bias?.x || 0), data.gyro.y - (f?.bias?.y || 0), data.gyro.z - (f?.bias?.z || 0)) * scale;
    S.gyroWindow.push(S.gyroDps);
    if (S.gyroWindow.length > 125) S.gyroWindow.shift();
    if (S.recording) recordSample(data, now);
  }

  if (f && S.grip && !f.calibrating) {
    const r = heldRotation(fusionQuat(f), S.grip, S.yawOffset);
    S.pending.push({ t: now, r });
    if (S.pending.length > SAMPLE_KEEP) S.pending.shift();
  }
});

// ============================================================
// IMU trace recording (T): the shape test/swing-imu-smoke.test.js reads
// ============================================================

function startRecording() {
  if (!slot.driver) { flashHint('Connect a controller to record a trace.'); return; }
  S.recording = { startedAt: performance.now(), samples: [], gyroScale: null, accelScale: null, conn: slot.driver.connectionType };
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
// Calibration flow + cards
// ============================================================

function unitKeyOf() {
  const d = slot.hidDevice;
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

function beginFlow() {
  S.unitKey = unitKeyOf();
  if (!S.safetyDone) { S.flow = 'safety'; return; }
  beginBias();
}
function beginBias() {
  S.flow = 'bias';
  S.biasStartedAt = performance.now();
  slot.startGyroCalibration();
  S.wasCalibrating = true;
}
function afterBias(reset = true) {
  // Lying still on the table, identity is the true pose, so start the fusion
  // fresh there. After a skip it is in the hand: keep what it has.
  if (reset) slot.fusion?.reset();
  const saved = S.unitKey ? loadGrip(S.unitKey) : null;
  if (saved) { S.grip = saved; S.flow = 'recenter'; } else { S.flow = 'point'; }
  S.touchRise = false;
}
function capturePointing() {
  const f = slot.fusion;
  if (!f) return;
  const q = fusionQuat(f);
  if (S.flow === 'point') {
    S.grip = q;
    if (S.unitKey) saveGrip(S.unitKey, q);
    S.yawOffset = recenterYaw(q, q);
    S.flow = 'check';
  } else {
    S.yawOffset = recenterYaw(q, S.grip);
    S.flow = 'play';
  }
  S.recenteredAt = performance.now();
  S.restYaw = null;
  S.pending.length = 0;
}
function recenterNow() {
  if (!S.grip || !slot.fusion) return;
  S.yawOffset = recenterYaw(fusionQuat(slot.fusion), S.grip);
  S.recenteredAt = performance.now();
  S.restYaw = null;
  S.pending.length = 0;
  flashHint('Recentered: straight ahead is where you point now.');
}

function renderFlow(now) {
  const hasPad = S.padSession;
  const conn = slot.driver?.connectionType;
  ui.input.textContent = hasPad
    ? `${slot.hidDevice?.productName || 'Controller'}${conn ? ` · ${conn === 'bluetooth' ? 'Bluetooth' : 'USB'}` : ''}`
    : (S.inputMode === 'motion' ? 'Motion' : COARSE ? 'Touch' : 'Mouse (no controller)');
  ui.connect.hidden = hasPad || !navigator.hid;
  ui.inputSeg.hidden = hasPad || !MOTION_POSSIBLE;
  ui.recenter.hidden = hasPad ? false : S.inputMode !== 'motion';

  switch (S.flow) {
    case 'safety':
      showCard({
        step: 'Before you light it',
        title: 'Clear the space around you',
        body: 'This demo is about big swings. Move away from people, screens and lamps, and keep a firm grip: a DualSense has no wrist strap.',
        actions: [{ label: 'Ready', run: () => { S.safetyDone = true; sessionStorage.setItem('blade.safety', '1'); beginBias(); } }],
        keys: '✕ or touch the touchpad: ready',
      });
      break;
    case 'bias': {
      const f = slot.fusion;
      const win = S.gyroWindow.slice(-60);
      const mean = win.reduce((a, b) => a + b, 0) / Math.max(1, win.length);
      const quiet = win.length > 20 && mean < 2.5;
      const elapsed = (now - S.biasStartedAt) / 1000;
      showCard({
        step: 'Calibrate · 1 of 3',
        title: 'Put the controller down on a table',
        body: 'Leave it still for about 2 seconds while the gyro measures its zero.',
        meter: Math.min(1, elapsed / (conn === 'bluetooth' ? 2.6 : 1.8)),
        status: !f ? 'Waiting for the gyro…' : quiet ? `Quiet (${mean.toFixed(1)}°/s)` : `Not quiet yet (${mean.toFixed(1)}°/s): let go of it`,
        statusKind: quiet ? 'ok' : 'bad',
        actions: [{ label: 'Skip', ghost: true, run: () => { slot.fusion?.cancelCalibration(); afterBias(false); } }],
        keys: '✕ skip (keeps the current gyro zero)',
      });
      if (f && S.wasCalibrating && !f.calibrating) { S.wasCalibrating = false; afterBias(); }
      break;
    }
    case 'point':
    case 'recenter':
      showCard({
        step: S.flow === 'point' ? 'Calibrate · 2 of 3' : 'Welcome back',
        title: 'Point it at the middle of the screen',
        body: S.flow === 'point'
          ? 'Hold it like a hilt, any way that feels natural, point it at the centre of the screen, and touch the touchpad.'
          : 'Your grip is saved for this controller. Point it at the centre of the screen and touch the touchpad.',
        actions: [
          { label: 'Set (✕)', run: capturePointing },
          ...(S.flow === 'recenter' ? [{ label: 'New grip', ghost: true, run: () => { S.flow = 'point'; } }] : []),
        ],
        keys: S.flow === 'point' ? 'Touch the touchpad (or ✕) while pointing' : 'Touch the touchpad (or ✕) · ○ new grip',
      });
      break;
    case 'check':
      showCard({
        step: 'Calibrate · 3 of 3',
        title: 'Swing it left, right, up and down',
        body: 'The blade should follow your hand. If it points somewhere else, set the grip again.',
        actions: [
          { label: 'Looks right (✕)', run: () => { S.flow = 'play'; } },
          { label: 'Set grip again (○)', ghost: true, run: () => { S.flow = 'point'; } },
        ],
        keys: 'Touch or ✕: done · ○: point again',
      });
      break;
    case 'motion-aim':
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
      break;
    case 'results': {
      const best = Number(localStorage.getItem(bestKey()) || 0);
      const total = S.hits + S.misses;
      showCard({
        step: 'Training over',
        title: `${S.score} points`,
        body: `${S.hits} hit, ${S.misses} missed${total ? ` (${Math.round((S.hits / total) * 100)}%)` : ''}. Best: ${best}.`,
        actions: [
          { label: 'Again (✕)', run: () => startRun() },
          { label: 'Free swing (○)', ghost: true, run: () => setMode(0) },
        ],
        keys: '',
        discord: true,
      });
      break;
    }
    default:
      hideCard();
  }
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
  if (S.flow !== 'play' && S.flow !== 'results') {
    S.modeIdx = 0; ui.mode.textContent = MODES[0].name;
    flashHint('Finish calibrating first.');
    return;
  }
  clearTargets();
  S.flow = 'play';
  S.running = true;
  S.score = 0; S.combo = 0; S.hits = 0; S.misses = 0;
  const now = performance.now();
  S.countdownUntil = now + 3000;
  S.runStartedAt = S.countdownUntil;
  S.runEndsAt = MODES[S.modeIdx].id === 'training' ? S.countdownUntil + TRAINING_SECONDS * 1000 : Infinity;
  S.nextSpawnAt = S.countdownUntil + 300;
  S._lastCount = null;
}
function stopRun() {
  S.running = false;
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
  const difficulty = Math.min(1, t / (MODES[S.modeIdx].id === 'training' ? TRAINING_SECONDS : 120));
  if (now >= S.nextSpawnAt && S.flow === 'play') {
    const count = difficulty > 0.55 && Math.random() < difficulty * 0.6 ? 2 : 1;
    for (let i = 0; i < count; i++) spawnTarget(difficulty);
    S.nextSpawnAt = now + THREE.MathUtils.lerp(1400, 560, difficulty) * (0.8 + Math.random() * 0.4);
  }
  if (now >= S.runEndsAt) {
    S.running = false;
    clearTargets();
    const k = bestKey();
    if (S.score > Number(localStorage.getItem(k) || 0)) localStorage.setItem(k, String(S.score));
    S.flow = 'results';
  }
  ui.timer.textContent = Number.isFinite(S.runEndsAt) ? `${Math.max(0, Math.ceil((S.runEndsAt - now) / 1000))} s` : '';
}

function setView(i) {
  S.view = (i + VIEWS.length) % VIEWS.length;
  ui.view.textContent = VIEWS[S.view] + (S.pip ? ' + inset' : '');
}
function setColor(i) {
  S.colorIdx = (i + COLORS.length) % COLORS.length;
  const c = COLORS[S.colorIdx];
  bladeGlow.material.color.setHex(c.hex);
  bladeHalo.material.color.setHex(c.hex);
  bladeLight.color.setHex(c.hex);
  ui.color.textContent = c.name;
  ui.color.style.borderColor = `#${c.hex.toString(16).padStart(6, '0')}`;
  syncLightbar();
}

let _hintUntil = 0;
function flashHint(text, ms = 2200) { ui.hint.textContent = text; _hintUntil = performance.now() + ms; }

// ============================================================
// Input: gamepad buttons, keyboard, mouse
// ============================================================

function mouseMode() { return !S.padSession; }
function padReady() { return slot.state === 'claimed' && !!slot.fusion; }

function confirmAction() {
  switch (S.flow) {
    case 'safety': S.safetyDone = true; sessionStorage.setItem('blade.safety', '1'); beginBias(); break;
    case 'bias': slot.fusion?.cancelCalibration(); afterBias(false); break;
    case 'point': case 'recenter': capturePointing(); break;
    case 'check': S.flow = 'play'; break;
    case 'results': startRun(); break;
  }
}
function backAction() {
  if (S.flow === 'check' || S.flow === 'recenter') S.flow = 'point';
  else if (S.flow === 'results') setMode(0);
}

function readButtons(now) {
  if (!S.padSession) { gp.prev = []; S.r2 = false; return; }
  const pads = (navigator.getGamepads && navigator.getGamepads()) || [];
  const pad = slot.effectiveGamepad(pads);
  if (!pad) return;
  const pressed = pad.buttons.map((b) => !!(b && (b.pressed || (b.value || 0) > 0.5)));
  const edge = (i) => pressed[i] && !gp.prev[i];
  S.r2 = !!pressed[7];
  if (edge(0)) confirmAction();
  if (edge(1)) backAction();
  if (edge(2)) togglePip();
  if (edge(4)) setShowHilt(!S.showHilt);
  if (edge(5)) setLightMode(S.lightMode === 'latch' ? 'hold' : 'latch');
  if (edge(3)) toggleDebug();
  if (edge(8)) beginFlowFromMenu();
  if (S.flow === 'play' || S.flow === 'results') {
    if (edge(12)) setMode(S.modeIdx + 1);
    if (edge(13)) setMode(S.modeIdx - 1);
  }
  if (edge(14)) setView(S.view - 1);
  if (edge(15)) setView(S.view + 1);
  // Hold Options to recenter.
  if (pressed[9]) {
    if (!S.optionsDownAt) S.optionsDownAt = now;
    else if (S.optionsDownAt > 0 && now - S.optionsDownAt >= RECENTER_HOLD_MS) { recenterNow(); S.optionsDownAt = -1; }
  } else {
    S.optionsDownAt = 0;
  }
  gp.prev = pressed;
}

function beginFlowFromMenu() {
  if (!S.padSession) { flashHint('Connect a controller first.'); return; }
  stopRun();
  S.modeIdx = 0; ui.mode.textContent = MODES[0].name;
  S.grip = null;
  S.flow = 'point';
  if (S.unitKey) try { localStorage.removeItem(`blade.grip.${S.unitKey}`); } catch {}
  beginBias();
}
function togglePip() { S.pip = !S.pip; setView(S.view); }
function setShowHilt(on) {
  S.showHilt = !!on;
  try { localStorage.setItem('blade.showHilt', S.showHilt ? '1' : '0'); } catch {}
  if (S.showHilt) fpCam.layers.enable(HILT_LAYER); else fpCam.layers.disable(HILT_LAYER);
  ui.hilt.textContent = S.showHilt ? 'Hilt: shown' : 'Hilt: hidden (blade only)';
}
function setLightMode(mode) {
  S.lightMode = mode === 'latch' ? 'latch' : 'hold';
  try { localStorage.setItem('blade.light', S.lightMode); } catch {}
  padLatch.reset(); pointerLatch.reset();
  ui.light.textContent = S.lightMode === 'latch' ? 'Light: always on (tap)' : 'Light: hold';
  ui.light.classList.toggle('info', S.lightMode === 'latch');
}
function toggleDebug() { S.debug = !S.debug; ui.debug.hidden = !S.debug; }

window.addEventListener('keydown', (e) => {
  audio.unlock(); updateSoundChip();
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === 'v') setView(S.view + 1);
  else if (k === 'm') setMode(S.modeIdx + 1);
  else if (k === 'p') togglePip();
  else if (k === 'i') setShowHilt(!S.showHilt);
  else if (k === 'l') setLightMode(S.lightMode === 'latch' ? 'hold' : 'latch');
  else if (k === 'h') toggleDebug();
  else if (k === 'r') recenterNow();
  else if (k === 'c') beginFlowFromMenu();
  else if (k === 't') { if (S.recording) finishRecording(); else startRecording(); }
  else if (k === '[') setColor(S.colorIdx - 1);
  else if (k === ']') setColor(S.colorIdx + 1);
  else if (k === 'enter') confirmAction();
  else if (k === 'escape' || k === 'backspace') backAction();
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
  if (S.tapPointers.delete(e.pointerId) && S.lightMode === 'latch' && mouseMode()) {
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

// Pointer aim: the finger or cursor sets heading and pitch, smoothed. A finger
// gets a wide left-right range and only a little up-down.
let _mouseR = quat();
function mouseRotation() {
  const yaw = -(S.mouse.x - 0.5) * 2.2;
  const pitch = -(S.mouse.y - 0.55) * (S.mouse.touch ? 0.9 : 1.8);
  const target = qMul(qYaw(yaw), qFromAxisAngle({ x: 1, y: 0, z: 0 }, pitch));
  _mouseR = qSlerp(_mouseR, target, 0.5);
  return _mouseR;
}

ui.connect.addEventListener('click', () => {
  audio.unlock(); updateSoundChip();
  const api = window.electronAPI;
  if (api && typeof api.setHeldHidDevices === 'function') { try { api.setHeldHidDevices(manager.heldHidDescriptors()); } catch {} }
  manager.connectHidForSlot('p1').catch((err) => flashHint(`Couldn't connect: ${err.message}`, 4000));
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

function updateDrift(now, r) {
  // Heading change while the pad is at rest = yaw drift.
  const still = S.gyroDps < 2;
  const yaw = headingPitch(r).yaw;
  if (!still) { S.restYaw = null; return; }
  if (S.restYaw == null) { S.restYaw = yaw; S.restSince = now; return; }
  const mins = (now - S.restSince) / 60000;
  if (mins > 0.05) S.driftDegPerMin = THREE.MathUtils.radToDeg(yaw - S.restYaw) / mins;
}

let _debugAt = 0;
function renderDebug(now, r) {
  if (!S.debug || now - _debugAt < 120) return;
  _debugAt = now;
  const f = slot.fusion;
  const hp = headingPitch(r);
  const deg = THREE.MathUtils.radToDeg;
  const lines = [
    `input      ${mouseMode() ? 'mouse' : `${slot.hidDevice?.productName || '?'} (${slot.driver?.connectionType || '?'})`}`,
    `flow       ${S.flow}${f?.calibrating ? ' · gyro calibrating' : ''}`,
    `heading    ${deg(hp.yaw).toFixed(1)}°   pitch ${deg(hp.pitch).toFixed(1)}°`,
    `gyro       ${S.gyroDps.toFixed(1)} °/s   swing ${S.speed.toFixed(1)} rad/s`,
    `reports    ${S.reportTimes.length} Hz   age ${S.lastReportAt ? (now - S.lastReportAt).toFixed(1) : '-'} ms`,
    `drift      ${S.driftDegPerMin.toFixed(2)} °/min at rest   recentered ${S.recenteredAt ? ((now - S.recenteredAt) / 1000).toFixed(0) + ' s ago' : 'never'}`,
    `bias       ${f ? `${f.bias.x.toFixed(1)}, ${f.bias.y.toFixed(1)}, ${f.bias.z.toFixed(1)} raw` : '-'}`,
    `targets    ${targets.length}   hits ${S.hits}   missed ${S.misses}`,
    `${S.recording ? `REC ${((now - S.recording.startedAt) / 1000).toFixed(1)} s  ${S.recording.samples.length} samples` : 'T: record a 10 s IMU trace'}`,
  ];
  ui.debug.textContent = lines.join('\n');
}

// ============================================================
// Frame loop
// ============================================================

let lastFrame = performance.now();

function frame() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  const pads = (navigator.getGamepads && navigator.getGamepads()) || [];
  manager.ingestFrame(pads, now);

  // A gyro controller just took the slot: start the safety → calibration flow.
  // When it goes, fall back to the mouse.
  if (padReady() && !S.padSession) {
    S.padSession = true;
    stopRun();
    S.modeIdx = 0; ui.mode.textContent = MODES[0].name;
    beginFlow();
    // The manager sets the player colour on claim; put the blade colour back after it.
    setTimeout(() => { _lightbarSent = null; syncLightbar(); }, 700);
  } else if (!padReady() && S.padSession && slot.state !== 'orphan') {
    S.padSession = false;
    S.grip = null;
    stopRun();
    S.flow = 'play';
  }

  readButtons(now);

  // Touch confirms the calibration steps.
  if (S.touchRise) {
    S.touchRise = false;
    if (S.flow === 'safety' || S.flow === 'point' || S.flow === 'recenter' || S.flow === 'check') confirmAction();
  }

  // ── The held rotation for this frame + the samples since the last one ──
  let samples;
  let r;
  if (mouseMode()) {
    r = S.inputMode === 'motion' && S.motion.grip && S.motion.q ? motionRotation() : mouseRotation();
    samples = [{ t: S.lastT || now - dt * 1000, r: S.lastR }, { t: now, r }];
  } else if (S.grip && S.pending.length) {
    samples = [{ t: S.lastT || S.pending[0].t, r: S.lastR }, ...S.pending];
    r = S.pending[S.pending.length - 1].r;
  } else {
    r = S.grip ? S.lastR : quat();
    samples = [];
  }
  S.pending = [];

  // ── Light the blade ──
  const canLight = S.flow === 'play' || S.flow === 'check';
  let want;
  const latch = S.lightMode === 'latch';
  if (mouseMode()) want = (latch ? pointerLatch.on : S.mouse.down) || S.spaceLit;
  else {
    gate.update(S.touching, now, S.clicked);
    want = (latch ? padLatch.on : gate.on) || S.r2 || S.spaceLit || S.flow === 'check';
  }
  want = want && canLight;
  if (want !== S.lit) {
    S.lit = want;
    if (want) audio.ignite(); else audio.retract();
  }
  S.extension = THREE.MathUtils.clamp(S.extension + (S.lit ? dt / 0.09 : -dt / 0.16), 0, 1);

  // ── Swing speed (fastest pair this frame) ──
  let speed = 0;
  for (let i = 1; i < samples.length; i++) {
    const dts = (samples[i].t - samples[i - 1].t) / 1000;
    if (dts > 0) speed = Math.max(speed, angularSpeed(samples[i - 1].r, samples[i].r, dts));
  }
  S.speed = THREE.MathUtils.lerp(S.speed, speed, speed > S.speed ? 0.6 : 0.15);

  if (S.flow === 'play') processHits(samples);
  S.lastR = r;
  S.lastT = samples.length ? samples[samples.length - 1].t : now;

  poseHilt(r);
  updateTrail(samples);
  bladeGroup.visible = S.extension > 0.001;
  bladeGroup.scale.set(1, 1, Math.max(0.001, S.extension));
  bladeLight.intensity = 2.2 * S.extension;

  updateTargets(dt, now);
  updateSparks(dt);
  updateRun(now);
  audio.update(S.extension, S.speed);
  if (!mouseMode()) updateDrift(now, r);

  renderFlow(now);
  renderHud(now);
  renderDebug(now, r);
  draw();
  requestAnimationFrame(frame);
}

function updateTrail(samples) {
  const lit = S.extension > 0.6;
  if (lit) {
    for (const s of samples.slice(1)) {
      const w = wristAt(s.r);
      const d = qRotate(s.r, FORWARD);
      const r1 = BLADE_R0 + BLADE_LEN * S.extension;
      trailHist.push({
        base: new THREE.Vector3(w.x + d.x * (BLADE_R0 + 0.25), w.y + d.y * (BLADE_R0 + 0.25), w.z + d.z * (BLADE_R0 + 0.25)),
        tip: new THREE.Vector3(w.x + d.x * r1, w.y + d.y * r1, w.z + d.z * r1),
      });
    }
  } else if (trailHist.length) {
    trailHist.shift();
  }
  while (trailHist.length > TRAIL_LEN) trailHist.shift();
  const c = new THREE.Color(COLORS[S.colorIdx].hex);
  const fast = Math.min(1, Math.max(0, (S.speed - 3) / 8));
  for (let i = 0; i < TRAIL_LEN; i++) {
    const h = trailHist[Math.max(0, trailHist.length - TRAIL_LEN + i)] || trailHist[trailHist.length - 1];
    const k = (i / (TRAIL_LEN - 1)) * fast * 0.7;
    for (let j = 0; j < 2; j++) {
      const p = h ? (j ? h.tip : h.base) : null;
      const o = (i * 2 + j) * 3;
      trailPos[o] = p ? p.x : 0; trailPos[o + 1] = p ? p.y : -50; trailPos[o + 2] = p ? p.z : 0;
      trailCol[o] = c.r * k; trailCol[o + 1] = c.g * k; trailCol[o + 2] = c.b * k;
    }
  }
  trailGeo.attributes.position.needsUpdate = true;
  trailGeo.attributes.color.needsUpdate = true;
}

function renderHud(now) {
  ui.score.textContent = String(S.score);
  ui.combo.textContent = S.combo >= 2 ? `×${S.combo}` : '';
  const best = Number(localStorage.getItem(bestKey()) || 0);
  ui.best.textContent = MODES[S.modeIdx].id !== 'free' && best ? `best ${best}` : '';
  if (now < _hintUntil) return;
  let h;
  if (mouseMode() && manager.presentablePoolEntries().length) {
    h = 'Controller found: press ✕ on it to start';
  } else if (mouseMode() && S.inputMode === 'motion') {
    h = (S.lightMode === 'latch' ? 'Tap to light, tap again to put it out' : 'Hold anywhere to light') + ' · tilt the phone like a wheel to swing · Recenter: point ahead and tap it · tap the chips for view, mode and colour';
  } else if (mouseMode() && COARSE) {
    h = (S.lightMode === 'latch' ? 'Tap to light, tap again to put it out' : 'Hold anywhere to light') + ' · drag to swing · tap the chips for view, mode and colour';
  } else if (mouseMode()) {
    h = 'No controller: move the mouse to aim, ' + (S.lightMode === 'latch' ? 'click to light, click again to put it out,' : 'hold the button') + ' or press Space to light the blade · Connect a DualSense for the real thing · V view · M mode · P inset · I hilt · L light · H readout';
  } else if (S.flow === 'play') {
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
// Phone input: Touch or Motion (one at a time)
// ============================================================

const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const MOTION_POSSIBLE = COARSE && typeof DeviceOrientationEvent !== 'undefined';
const MOTION_GAIN = 1.5;   // you have to keep the screen in view, so small turns swing far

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

// deviceorientation (alpha, beta, gamma) → a Y-up world quaternion, the same
// construction as three's old DeviceOrientationControls, corrected for the
// screen's rotation.
const _euler = new THREE.Euler();
const _q = new THREE.Quaternion();
const _qScreen = new THREE.Quaternion();
const _qBack = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));   // look out of the back, not the top
const _zAxis = new THREE.Vector3(0, 0, 1);
function onDeviceOrientation(e) {
  if (e.alpha == null || e.beta == null || e.gamma == null) return;
  const d = THREE.MathUtils.degToRad;
  const screenAngle = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
  _euler.set(d(e.beta), d(e.alpha), -d(e.gamma), 'YXZ');
  _q.setFromEuler(_euler).multiply(_qBack).multiply(_qScreen.setFromAxisAngle(_zAxis, -d(screenAngle)));
  S.motion.q = { x: _q.x, y: _q.y, z: _q.z, w: _q.w };
  S.motion.events++;
}

function setMotionAhead() { S.motion.grip = { ...S.motion.q }; _motionR = quat(); }

/**
 * Roll of a phone pose: how far the screen is tilted like a steering wheel.
 * 0 when the screen's right edge is level; negative when tilted clockwise.
 */
function phoneRoll(q) {
  const right = qRotate(q, { x: 1, y: 0, z: 0 });
  const up = qRotate(q, { x: 0, y: 1, z: 0 });
  return Math.atan2(right.y, up.y);
}

/**
 * The blade from the phone, relative to "straight ahead", amplified:
 * tilting it like a steering wheel (roll) swings left / right,
 * tipping the top toward or away from you (pitch) swings up / down.
 */
let _motionR = quat();
function motionRotation() {
  const hp = headingPitch(heldRotation(S.motion.q, S.motion.grip, 0));
  let roll = phoneRoll(S.motion.q) - phoneRoll(S.motion.grip);
  roll = Math.atan2(Math.sin(roll), Math.cos(roll));   // wrap to ±π
  const yaw = THREE.MathUtils.clamp(roll * MOTION_GAIN, -1.35, 1.35);
  const pitch = THREE.MathUtils.clamp(hp.pitch * MOTION_GAIN, -0.9, 1.0);
  const target = qMul(qYaw(yaw), qFromAxisAngle({ x: 1, y: 0, z: 0 }, pitch));
  _motionR = qSlerp(_motionR, target, 0.6);
  return _motionR;
}

// ============================================================
// Boot
// ============================================================

async function boot() {
  setView(0);
  setColor(0);
  setShowHilt(S.showHilt);
  ui.hilt.addEventListener('click', () => setShowHilt(!S.showHilt));
  setLightMode(S.lightMode);
  ui.light.addEventListener('click', () => setLightMode(S.lightMode === 'latch' ? 'hold' : 'latch'));
  ui.view.addEventListener('click', () => setView(S.view + 1));
  ui.mode.addEventListener('click', () => setMode(S.modeIdx + 1));
  ui.color.addEventListener('click', () => setColor(S.colorIdx + 1));
  for (const b of ui.inputSeg.querySelectorAll('button')) b.addEventListener('click', () => setInputMode(b.dataset.mode));
  ui.recenter.addEventListener('click', () => { if (S.padSession) recenterNow(); else if (S.motion.q) { setMotionAhead(); flashHint('Recentered: straight ahead is where the phone points now.'); } });
  renderInputSeg();
  if (S.inputMode === 'motion') {
    // Android needs no permission; iOS asks again from a tap (the Motion button).
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') S.inputMode = 'touch';
    else { listenMotion(); S.flow = 'motion-aim'; }
    renderInputSeg();
  }
  ui.mode.textContent = MODES[0].name;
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
