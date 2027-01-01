// Tandemonium #822 · reports keep arriving but the motion in them has stopped changing (Steam does this to
// a controller it has taken over). The lean read from it is stale, and a calibration taken from it is wrong.
import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import { HidEntry } from '../src/manager.js';

let SensorFusion = null;
try { ({ SensorFusion } = await import('../src/sensor-fusion.js')); } catch { /* no three in this package's CI */ }
const withThree = (name, fn) => nodeTest(name, { skip: !SensorFusion && 'needs three' }, fn);

let seed = 7;
const noise = (sd) => { seed = seed * 16807 % 2147483647; return Math.round((seed / 2147483647 - 0.5) * sd * 3.46); };

/** A streaming controller at 250 Hz on a clock the test owns. */
function rig(fusion) {
  const real = performance.now;
  let t = 1000, next = null;
  performance.now = () => t;
  const device = { productName: 'pad', addEventListener() {}, removeEventListener() {} };
  const driver = { connectionType: 'usb', entry: { name: 'Pad' }, parseReport: () => next };
  const e = new HidEntry(device, driver, fusion);
  const report = (gyro, accel) => { t += 4; next = { buttons: {}, gyro, accel, gyroScale: 2000 / 32768, accelScale: 1 / 16384 }; e._onReport({ reportId: 1, data: null }); };
  const at = (rollDeg, still = 3) => {
    const r = rollDeg * Math.PI / 180;
    return [{ x: noise(still), y: noise(still), z: noise(still) }, { x: 16384 * Math.sin(r) + noise(still), y: 16384 * Math.cos(r) + noise(still), z: noise(still) }];
  };
  const live = (n, roll = 0, still = 3) => { for (let i = 0; i < n; i++) report(...at(roll, still)); };
  const same = (n, [g, a] = at(0)) => { for (let i = 0; i < n; i++) report({ ...g }, { ...a }); };
  return { e, live, same, at, done: () => { performance.now = real; } };
}
const stub = () => ({ fed: 0, calibrations: 0, calibrating: false, resumed: 0, startCalibration() { this.calibrations++; }, ingest() { this.fed++; }, resumeFrom() { this.resumed++; } });

nodeTest('a controller at rest is never frozen: its values still have noise', () => {
  const f = stub(), r = rig(f);
  try { r.live(2000); assert.equal(r.e.motionFrozen, false); assert.equal(f.fed, 2000); } finally { r.done(); }
});

nodeTest('the same values for a quarter of a second are frozen motion, and are not fed on', () => {
  const f = stub(), r = rig(f);
  try {
    r.live(100);
    r.same(30); assert.equal(r.e.motionFrozen, false, 'a few repeats are only a slower sensor');
    r.same(60, [{ x: 900, y: 0, z: 0 }, { x: 0, y: 16384, z: 0 }]); r.same(100, [{ x: 900, y: 0, z: 0 }, { x: 0, y: 16384, z: 0 }]);
    assert.equal(r.e.motionFrozen, true);
    const fed = f.fed; r.same(200, [{ x: 900, y: 0, z: 0 }, { x: 0, y: 16384, z: 0 }]);
    assert.equal(f.fed, fed, 'nothing more goes into the fusion');
    r.live(1); assert.equal(r.e.motionFrozen, false); assert.equal(f.resumed, 1);
  } finally { r.done(); }
});

withThree('a calibration that runs into frozen motion does not learn the frozen value', () => {
  const r = rig(new SensorFusion()), f = r.e.fusion;
  try {
    r.live(151, 0, 4); assert.equal(f.calibrating, false);
    const before = f.bias.x;
    f.startCalibration('usb');                       // a ride starts while Steam holds the sensor
    r.same(400, [{ x: 600, y: 0, z: 0 }, { x: 0, y: 16384, z: 0 }]);
    assert.equal(f.calibrating, true, 'still waiting for real samples');
    assert.equal(f.bias.x, before);
    r.live(200, 0, 4);
    assert.equal(f.calibrating, false);
    assert.ok(Math.abs(f.bias.x) < 5, `bias ${f.bias.x}`);
  } finally { r.done(); }
});

withThree('when motion returns, the roll is how the controller is held now, at once', () => {
  const r = rig(new SensorFusion()), f = r.e.fusion;
  const deg = () => f.gravityRollRadians() * 180 / Math.PI;
  try {
    r.live(600, 0, 4);
    assert.ok(Math.abs(deg()) < 2);
    r.same(200, [{ x: 0, y: 0, z: 0 }, { x: 5, y: 16384, z: 0 }]);
    r.live(3, 30, 4);                                // turned to 30 degrees meanwhile
    assert.ok(Math.abs(Math.abs(deg()) - 30) < 3, `roll ${deg().toFixed(1)}`);
  } finally { r.done(); }
});
