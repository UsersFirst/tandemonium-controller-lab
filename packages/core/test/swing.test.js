// lab #165 · swing building blocks: grip calibration, swept hit test, touch gate, swipes.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FORWARD, quat, qMul, qConj, qRotate, qFromAxisAngle, qYaw, qSlerp, qAngle,
  heldRotation, recenterYaw, headingPitch, segmentPointDistance, segmentAt,
  sweepSegment, cutNormal, angularSpeed, TouchGate, SwipeDetector,
} from '../src/swing.js';

const close = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) <= eps, msg || `${a} ≉ ${b}`);
const closeVec = (a, b, eps = 1e-6) => { close(a.x, b.x, eps); close(a.y, b.y, eps); close(a.z, b.z, eps); };
const X = { x: 1, y: 0, z: 0 }, Y = { x: 0, y: 1, z: 0 }, Z = { x: 0, y: 0, z: 1 };

test('qRotate matches a quarter turn about each axis', () => {
  closeVec(qRotate(qFromAxisAngle(Y, Math.PI / 2), FORWARD), { x: -1, y: 0, z: 0 });
  closeVec(qRotate(qFromAxisAngle(X, Math.PI / 2), FORWARD), { x: 0, y: 1, z: 0 });
  closeVec(qRotate(qFromAxisAngle(Z, Math.PI / 2), X), { x: 0, y: 1, z: 0 });
});

test('qSlerp halfway is half the angle, and takes the short path', () => {
  const a = quat(), b = qFromAxisAngle(Y, 1.2);
  close(qAngle(a, qSlerp(a, b, 0.5)), 0.6, 1e-9);
  const negB = { x: -b.x, y: -b.y, z: -b.z, w: -b.w };
  close(qAngle(a, qSlerp(a, negB, 0.5)), 0.6, 1e-9);
});

test('heldRotation is identity in the calibration pose, whatever the grip', () => {
  // A sideways, tipped-over grip: the controller itself is nowhere near "forward".
  const grip = qMul(qFromAxisAngle(Z, 1.9), qFromAxisAngle(X, -0.7));
  closeVec(qRotate(heldRotation(grip, grip), FORWARD), FORWARD);
});

test('heldRotation follows a world-frame swing 1:1 for any grip', () => {
  const grip = qMul(qFromAxisAngle(X, 1.3), qFromAxisAngle(Z, -0.4));
  // The player swings 40° to the left (a world-frame yaw) from the calibration pose.
  const swing = qFromAxisAngle(Y, 0.7);
  const now = qMul(swing, grip);
  const hp = headingPitch(heldRotation(now, grip));
  close(hp.yaw, 0.7, 1e-9);
  close(hp.pitch, 0, 1e-9);
  // ...then raises it 30°.
  const up = qMul(qFromAxisAngle({ x: Math.cos(0.7), y: 0, z: -Math.sin(0.7) }, 0.5), now);
  close(headingPitch(heldRotation(up, grip)).pitch, 0.5, 1e-9);
});

test('recenterYaw removes a new session heading but keeps the pitch', () => {
  const grip = qFromAxisAngle(X, 0.9);
  // Next session: the fusion's heading zero is 2 rad away, and the player points
  // a little high at the screen.
  const sessionYaw = qYaw(2.0);
  const pointing = qMul(sessionYaw, qMul(qFromAxisAngle(X, 0.15), grip));
  const off = recenterYaw(pointing, grip);
  const hp = headingPitch(heldRotation(pointing, grip, off));
  close(hp.yaw, 0, 1e-9);
  close(hp.pitch, 0.15, 1e-9);
});

test('recenterYaw survives an object pointed straight up', () => {
  const grip = quat();
  const up = qFromAxisAngle(X, Math.PI / 2);
  assert.ok(Number.isFinite(recenterYaw(up, grip)));
});

test('segmentPointDistance: interior, ends, and degenerate segment', () => {
  const a = { x: 0, y: 0, z: 0 }, b = { x: 0, y: 0, z: -1 };
  close(segmentPointDistance(a, b, { x: 0.3, y: 0, z: -0.5 }), 0.3);
  close(segmentPointDistance(a, b, { x: 0, y: 0, z: 0.4 }), 0.4);
  close(segmentPointDistance(a, b, { x: 0, y: 0.2, z: -1.2 }), Math.hypot(0.2, 0.2));
  close(segmentPointDistance(a, a, { x: 3, y: 4, z: 0 }), 5);
});

test('segmentAt accepts a pivot function (a wrist on an elbow)', () => {
  const [p0, p1] = segmentAt(quat(), (r) => ({ x: 1, y: 2, z: 3 }), 0.2, 1.2);
  closeVec(p0, { x: 1, y: 2, z: 2.8 });
  closeVec(p1, { x: 1, y: 2, z: 1.8 });
});

// The tunnelling case from the issue: a 10 rad/s swing at 60 fps moves a 1 m
// tip about 16 cm per frame, past a 5 cm target sitting between two frames.
test('sweepSegment catches a fast swing that a per-frame test tunnels through', () => {
  const pivot = { x: 0, y: 0, z: 0 };
  const frame = 1 / 60, rate = 10;
  const qA = qYaw(0.05);
  const qB = qYaw(0.05 - rate * frame);
  // A target at the tip, at a heading between the two frames.
  const mid = qRotate(qYaw(0.05 - rate * frame / 2), FORWARD);
  const center = { x: mid.x * 1.1, y: 0, z: mid.z * 1.1 };
  const radius = 0.05;

  const perFrame = (q) => { const [a, b] = segmentAt(q, pivot, 0.1, 1.1); return segmentPointDistance(a, b, center) <= radius; };
  assert.equal(perFrame(qA) || perFrame(qB), false, 'precondition: both frame ends miss');

  const r = sweepSegment({ qA, qB, pivot, r0: 0.1, r1: 1.1, center, radius });
  assert.equal(r.hit, true);
  assert.ok(r.u > 0 && r.u < 1);
  assert.ok(r.steps >= 3, `sub-stepped (${r.steps})`);
});

test('sweepSegment does not hit a target off the arc', () => {
  const r = sweepSegment({
    qA: qYaw(0.5), qB: qYaw(-0.5), pivot: { x: 0, y: 0, z: 0 }, r0: 0.1, r1: 1.1,
    center: { x: 0, y: 0.6, z: -0.8 }, radius: 0.1,
  });
  assert.equal(r.hit, false);
});

test('sweepSegment counts blade thickness', () => {
  const base = { qA: quat(), qB: quat(), pivot: { x: 0, y: 0, z: 0 }, r0: 0, r1: 1, center: { x: 0.12, y: 0, z: -0.5 }, radius: 0.1 };
  assert.equal(sweepSegment(base).hit, false);
  assert.equal(sweepSegment({ ...base, thickness: 0.03 }).hit, true);
});

test('cutNormal is perpendicular to the blade and the swing, null when still', () => {
  const n = cutNormal(qYaw(0.2), qYaw(-0.2));
  close(Math.abs(n.y), 1, 1e-9);
  assert.equal(cutNormal(qYaw(0.2), qYaw(0.2)), null);
});

test('angularSpeed', () => {
  close(angularSpeed(quat(), qYaw(0.04), 0.004), 10, 1e-9);
  assert.equal(angularSpeed(quat(), qYaw(0.04), 0), 0);
});

test('TouchGate: on at once, off only after the release window', () => {
  const g = new TouchGate({ releaseMs: 50 });
  assert.equal(g.update(true, 0), true);
  assert.equal(g.on, true);
  g.update(false, 10);        // brushed thumb: lifted for 30 ms
  g.update(false, 40);
  g.update(true, 41);
  assert.equal(g.on, true, 'a short lift does not retract');
  g.update(false, 100);
  g.update(false, 149);
  assert.equal(g.on, true);
  assert.equal(g.update(false, 150), true);
  assert.equal(g.on, false);
});

test('TouchGate toggle mode flips on a click and ignores touches', () => {
  const g = new TouchGate({ toggle: true });
  g.update(true, 0, false);
  assert.equal(g.on, false);
  g.update(true, 10, true);
  assert.equal(g.on, true);
  g.update(true, 20, true);   // held click: no repeat
  assert.equal(g.on, true);
  g.update(false, 30, false);
  g.update(true, 40, true);
  assert.equal(g.on, false);
});

test('SwipeDetector fires once per distance, either way, and resets on lift', () => {
  const s = new SwipeDetector({ distance: 500 });
  assert.equal(s.update(true, 100), 0);
  assert.equal(s.update(true, 400), 0);
  assert.equal(s.update(true, 650), 1);
  assert.equal(s.update(true, 700), 0);
  assert.equal(s.update(true, 140), -1);
  assert.equal(s.update(false, 0), 0);
  assert.equal(s.update(true, 1800), 0);
  assert.equal(s.update(true, 1500), 0);
});

test('qConj undoes a rotation', () => {
  const q = qFromAxisAngle({ x: 1, y: 2, z: 3 }, 0.8);
  closeVec(qRotate(qConj(q), qRotate(q, X)), X);
});
