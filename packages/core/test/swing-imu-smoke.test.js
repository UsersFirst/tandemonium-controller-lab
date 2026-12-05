// lab #165 · headless smoke: an IMU trace through SensorFusion, the grip
// calibration and the swept hit test, the same way blade.html runs them.
//
// The trace is synthesized: 250 Hz (DualSense over Bluetooth), 2 s at rest for
// the bias, then a fast swing out to one side, across to the other and back,
// peaking above 10 rad/s. Small targets sit on the arc on BOTH sides, so the
// test does not depend on the fusion's sign convention. The page's "record
// trace" key (T) saves a real trace in the same shape; drop one into
// test/fixtures/swing-*.json and it is checked here too.
import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { heldRotation, recenterYaw, sweepSegment, segmentAt, segmentPointDistance, qRotate, FORWARD } from '../src/swing.js';

// SensorFusion needs three, which this package's CI deliberately does not install.
let SensorFusion = null;
try { ({ SensorFusion } = await import('../src/sensor-fusion.js')); } catch { /* no three */ }
const test = (name, fn) => nodeTest(name, { skip: !SensorFusion && 'needs three' }, fn);

const HZ = 250, DT_MS = 1000 / HZ;
const GYRO_SCALE = 2000 / 32768;       // deg/s per raw unit
const ACCEL_SCALE = 1 / 8192;          // g per raw unit (DualSense)
const RAW_PER_RAD = (180 / Math.PI) / GYRO_SCALE;

let seed = 7;
const rnd = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647 - 0.5; };

/** A swing profile: heading (rad) over time, smooth, out to +A, across to -A, back to 0. */
function synthTrace() {
  const samples = [];
  const A = 1.15;                 // ±66°
  const T = 0.62;                 // seconds for the whole there-and-back (peak ~11.7 rad/s)
  const rest = 2 * HZ;
  for (let i = 0; i < rest; i++) samples.push({ g: [rnd() * 6, rnd() * 6, rnd() * 6], a: [0, 8192, 0] });
  const n = Math.round(T * HZ);
  let prev = 0;
  for (let i = 1; i <= n; i++) {
    const h = A * Math.sin((2 * Math.PI * i) / n);   // 0 → +A → 0 → -A → 0
    const rate = (h - prev) * HZ;                     // rad/s about world up
    prev = h;
    samples.push({ g: [rnd() * 6, rate * RAW_PER_RAD + rnd() * 6, rnd() * 6], a: [0, 8192, 0] });
  }
  for (let i = 0; i < HZ / 2; i++) samples.push({ g: [rnd() * 6, rnd() * 6, rnd() * 6], a: [0, 8192, 0] });
  return { hz: HZ, gyroScale: GYRO_SCALE, accelScale: ACCEL_SCALE, restSamples: rest, samples };
}

/** Run a trace the way the page does. Returns hits per target for swept and per-frame tests. */
function play(trace, targets, { pivot, r0, r1, thickness }) {
  const f = new SensorFusion();
  f.yawReturnHalfLife = 0;
  f.startCalibration('bluetooth');
  const dt = 1000 / trace.hz;
  let t = 1000;
  let grip = null, yawOffset = 0;
  let prevR = null;
  const swept = new Set(), perFrame = new Set();
  let peak = 0, frameAcc = 0, lastFrameR = null;
  trace.samples.forEach((s, i) => {
    t += dt;
    f.ingest(s.g[0], s.g[1], s.g[2], s.a[0], s.a[1], s.a[2], trace.gyroScale, trace.accelScale, t);
    if (i === trace.restSamples - 1) {
      assert.equal(f.calibrating, false, 'bias calibration finished during the rest');
      // The player points at the screen and touches the pad: that pose is the grip.
      grip = { x: f.orientation.x, y: f.orientation.y, z: f.orientation.z, w: f.orientation.w };
      yawOffset = recenterYaw(grip, grip);
    }
    if (!grip) return;
    const q = { x: f.orientation.x, y: f.orientation.y, z: f.orientation.z, w: f.orientation.w };
    const r = heldRotation(q, grip, yawOffset);
    if (prevR) {
      const a = qRotate(prevR, FORWARD), b = qRotate(r, FORWARD);
      peak = Math.max(peak, Math.acos(Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z)) * trace.hz);
      targets.forEach((c, k) => {
        if (!swept.has(k) && sweepSegment({ qA: prevR, qB: r, pivot, r0, r1, thickness, center: c.center, radius: c.radius }).hit) swept.add(k);
      });
    }
    prevR = r;
    // A per-frame test at 60 fps, for comparison.
    frameAcc += dt;
    if (frameAcc >= 1000 / 60) {
      frameAcc -= 1000 / 60;
      const [p0, p1] = segmentAt(r, pivot, r0, r1);
      targets.forEach((c, k) => { if (segmentPointDistance(p0, p1, c.center) <= c.radius + thickness) perFrame.add(k); });
      lastFrameR = r;
    }
  });
  return { swept, perFrame, peak, lastFrameR };
}

const RIG = { pivot: { x: 0, y: 0, z: 0 }, r0: 0.18, r1: 1.18, thickness: 0.02 };

function arcTargets(radius) {
  const out = [];
  for (const deg of [-58, -44, -31, -17, 17, 31, 44, 58]) {
    const h = (deg * Math.PI) / 180;
    // On the arc near the tip.
    out.push({ center: { x: -Math.sin(h) * 1.12, y: 0, z: -Math.cos(h) * 1.12 }, radius, deg });
  }
  return out;
}

test('synthetic fast swing through SensorFusion hits every small target on the arc', () => {
  const trace = synthTrace();
  const targets = arcTargets(0.035);
  const r = play(trace, targets, RIG);
  assert.ok(r.peak > 10, `peak swing ${r.peak.toFixed(1)} rad/s is a fast one`);
  assert.equal(r.swept.size, targets.length, `swept test hit ${r.swept.size}/${targets.length}`);
  assert.ok(r.perFrame.size < targets.length,
    `a per-frame test should tunnel through some (hit ${r.perFrame.size}/${targets.length}); otherwise this trace proves nothing`);
});

test('a target off the arc is never hit', () => {
  const trace = synthTrace();
  const r = play(trace, [{ center: { x: 0, y: 0.5, z: -1.0 }, radius: 0.05 }], RIG);
  assert.equal(r.swept.size, 0);
});

// Recorded traces from the page's T key, when present.
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const recorded = fs.existsSync(fixtures) ? fs.readdirSync(fixtures).filter((n) => /^swing-.*\.json$/.test(n)) : [];
for (const name of recorded) {
  test(`recorded trace ${name}: the blade sweeps and stays finite`, () => {
    const trace = JSON.parse(fs.readFileSync(path.join(fixtures, name), 'utf8'));
    const r = play(trace, arcTargets(0.05), RIG);
    assert.ok(Number.isFinite(r.peak));
    if (trace.expectHits != null) assert.ok(r.swept.size >= trace.expectHits, `hits ${r.swept.size} < ${trace.expectHits}`);
  });
}
