// The phone-controller wire format and the phone aim maths (blade-net.js, blade-motion.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeFrame, decodeFrame, isNewerSeq, padLink, parsePadLink, makeCode, makeSecret, isCode, isSecret, socketUrl, FRAME_BYTES } from '../src/js/blade-net.js';
import { phoneQuat, motionAim, pointerAim, aimRotation, qRotate, qMul, YAW_LIMIT } from '../src/js/blade-motion.js';

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('a frame round-trips, and the relay limit (64 bytes) holds', () => {
  const f = { seq: 300, yaw: -1.2345, pitch: 0.5, lit: true, valid: true, color: 4 };
  const buf = encodeFrame(f);
  assert.equal(buf.length, FRAME_BYTES);
  assert.ok(buf.length <= 64);
  const withSeat = new Uint8Array([3, ...buf]);
  const d = decodeFrame(withSeat, 1);
  assert.equal(d.seq, 300 & 0xff);
  near(d.yaw, -1.2345, 1e-4);
  near(d.pitch, 0.5, 1e-4);
  assert.equal(d.lit, true);
  assert.equal(d.valid, true);
  assert.equal(d.color, 4);
  assert.equal(decodeFrame(new Uint8Array([0x50, 0, 0, 0, 0, 0, 0, 0])), null, 'a Tandemonium pad frame is not a blade frame');
});

test('newer sequence numbers wrap', () => {
  assert.ok(isNewerSeq(255, 0));
  assert.ok(!isNewerSeq(5, 5));
  assert.ok(!isNewerSeq(10, 3));
});

test('the QR link carries the code in the query and the secret only in the fragment', () => {
  const code = makeCode(), secret = makeSecret();
  assert.ok(isCode(code) && isSecret(secret));
  const link = padLink('https://lab.housetandem.com/overlay/blade-pad.html?x=1', code, secret);
  const u = new URL(link);
  assert.equal(u.searchParams.get('pad'), code);
  assert.ok(!u.search.includes(secret));
  assert.deepEqual(parsePadLink(link), { code, secret });
  assert.equal(parsePadLink('https://x/blade-pad.html?pad=bad!'), null);
  assert.ok(socketUrl(code, 'pad-2', secret).startsWith('wss://'));
});

test('a phone held still at "straight ahead" aims straight ahead', () => {
  const q = phoneQuat(30, 70, 5, 0);
  const a = motionAim(q, q);
  near(a.yaw, 0); near(a.pitch, 0);
});

test('tilting the phone like a steering wheel swings the blade sideways, and is limited', () => {
  const ahead = phoneQuat(0, 80, 0, 0);
  // Turn the phone about the axis out of its screen (its own z): a steering-wheel tilt.
  const wheel = (deg) => qMul(ahead, { x: 0, y: 0, z: Math.sin((deg * Math.PI) / 360), w: Math.cos((deg * Math.PI) / 360) });
  const left = motionAim(wheel(20), ahead);
  const right = motionAim(wheel(-20), ahead);
  assert.ok(left.yaw > 0.2 && right.yaw < -0.2, `${left.yaw} ${right.yaw}`);
  near(left.pitch, 0, 0.05);
  assert.ok(Math.abs(motionAim(wheel(80), ahead).yaw) <= YAW_LIMIT + 1e-9);
});

test('an aim of zero points the blade into the screen; pointer centre is straight ahead', () => {
  const f = qRotate(aimRotation({ yaw: 0, pitch: 0 }), { x: 0, y: 0, z: -1 });
  near(f.x, 0); near(f.y, 0); near(f.z, -1);
  const c = pointerAim(0.5, 0.55, true);
  near(c.yaw, 0); near(c.pitch, 0);
  const up = qRotate(aimRotation({ yaw: 0, pitch: 0.5 }), { x: 0, y: 0, z: -1 });
  assert.ok(up.y > 0.4);
  const left = qRotate(aimRotation({ yaw: 0.5, pitch: 0 }), { x: 0, y: 0, z: -1 });
  assert.ok(left.x < -0.4, 'positive yaw turns left');
});
