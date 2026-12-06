// ============================================================
// BLADE-MOTION.JS — phone aim for the energy blade (lab #165)
// ============================================================
//
// Shared by the blade page (playing on the phone itself) and the phone
// controller page (blade-pad.html), so a phone swings the blade the same way in
// both. No imports, so it also runs in Node tests and on a phone page that does
// not load three.js or controller-core.
//
// A blade aim is { yaw, pitch } in radians: yaw positive to the left, pitch
// positive up, both relative to straight into the screen.

const SQRT_HALF = Math.sqrt(0.5);

/** Hamilton product a·b (the same order as three's Quaternion.multiply). */
export function qMul(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}
const qConj = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
const axisAngle = (x, y, z, a) => ({ x: x * Math.sin(a / 2), y: y * Math.sin(a / 2), z: z * Math.sin(a / 2), w: Math.cos(a / 2) });

/** Rotate vector v by unit quaternion q. */
export function qRotate(q, v) {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/**
 * A phone's pose from a deviceorientation event (degrees) as a Y-up world
 * quaternion looking out of the back of the phone, corrected for the screen's
 * rotation: the construction of three's old DeviceOrientationControls
 * (Euler YXZ of beta, alpha, -gamma; then -90° about X; then the screen angle).
 */
export function phoneQuat(alpha, beta, gamma, screenAngle = 0) {
  const d = Math.PI / 180;
  const qy = axisAngle(0, 1, 0, alpha * d);
  const qx = axisAngle(1, 0, 0, beta * d);
  const qz = axisAngle(0, 0, 1, -gamma * d);
  let q = qMul(qMul(qy, qx), qz);
  q = qMul(q, { x: -SQRT_HALF, y: 0, z: 0, w: SQRT_HALF });
  return qMul(q, axisAngle(0, 0, 1, -screenAngle * d));
}

/** How far the screen is tilted like a steering wheel: 0 level, negative clockwise. */
export function phoneRoll(q) {
  const right = qRotate(q, { x: 1, y: 0, z: 0 });
  const up = qRotate(q, { x: 0, y: 1, z: 0 });
  return Math.atan2(right.y, up.y);
}

export const MOTION_GAIN = 1.5;   // the screen must stay in view, so small turns swing far
export const YAW_LIMIT = 1.35;
export const PITCH_MIN = -0.9;
export const PITCH_MAX = 1.0;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * The blade aim from a phone pose, relative to `ahead` (the pose when the
 * player set straight ahead): tilting it like a steering wheel swings left and
 * right, tipping the top toward or away from you swings up and down.
 */
export function motionAim(q, ahead) {
  const rel = qMul(q, qConj(ahead));
  const f = qRotate(rel, { x: 0, y: 0, z: -1 });
  const pitch = Math.asin(clamp(f.y, -1, 1));
  let roll = phoneRoll(q) - phoneRoll(ahead);
  roll = Math.atan2(Math.sin(roll), Math.cos(roll));
  return {
    yaw: clamp(roll * MOTION_GAIN, -YAW_LIMIT, YAW_LIMIT),
    pitch: clamp(pitch * MOTION_GAIN, PITCH_MIN, PITCH_MAX),
  };
}

/**
 * The blade aim from a point on a surface, x and y from 0 to 1 (0.5, 0.55 is
 * straight ahead). A finger gets a wide left-right range and a little up-down.
 */
export function pointerAim(x, y, finger) {
  return { yaw: -(x - 0.5) * 2.2, pitch: -(y - 0.55) * (finger ? 0.9 : 1.8) };
}

/** The held rotation for an aim: yaw about Y, then pitch about X. */
export function aimRotation({ yaw, pitch }) {
  return qMul(axisAngle(0, 1, 0, yaw), axisAngle(1, 0, 0, pitch));
}
