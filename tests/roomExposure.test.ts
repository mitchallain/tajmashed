import assert from 'node:assert/strict';
import test from 'node:test';
import { roomExposure, roomShare } from '../src/roomExposure.ts';
import { SHED } from '../src/scene/dimensions.ts';

const day = { doorSwing: 1, daylight: 1, bulb: 0, snow: 0 };
const doorX = SHED.door.centerX;
const at = (z: number, x: number = doorX, y = 1.55) => ({ x, y, z });

test('the yard keeps its exposure from outside', () => {
  for (const p of [at(8), at(SHED.halfD + 1.3), at(0, 4), at(-4), at(0, 0, 5)]) {
    for (const dirZ of [-1, 0, 1]) assert.equal(roomExposure(p, dirZ, day), 1);
  }
  // Right outside shut doors there is no room to see
  assert.equal(roomExposure(at(SHED.halfD + 0.05), -1, { ...day, doorSwing: 0 }), 1);
});

test('opens up for the room by day, more so with the doors shut', () => {
  const open = roomExposure(at(1.6), -0.9, day);
  const shut = roomExposure(at(0), -1, { ...day, doorSwing: 0 });
  assert.ok(open > 1.6 && open < 1.8, `${open}`);
  assert.ok(shut > 2.9 && shut < 3.1, `${shut}`);
});

test('stays near the yard exposure when looking out of the doorway or the window', () => {
  assert.ok(roomExposure(at(1.6), 1, day) < 1.05);
  const pane = at(1.5, SHED.window.centerX, (SHED.window.bottomY + SHED.window.topY) / 2);
  assert.ok(roomExposure(pane, 1, { ...day, doorSwing: 0 }) < 1.2);
});

test('opens up less over snow, but never below the yard exposure', () => {
  for (const doorSwing of [0, 1]) {
    const snowy = roomExposure(at(0), -1, { ...day, doorSwing, snow: 1 });
    assert.ok(snowy > 1 && snowy < 0.7 * roomExposure(at(0), -1, { ...day, doorSwing }), `${snowy}`);
  }
});

test('leaves the bulb and the night alone', () => {
  assert.equal(roomExposure(at(0), -1, { ...day, bulb: 1 }), 1);
  assert.equal(roomExposure(at(0), -1, { ...day, daylight: 0 }), 1);
});

test('no jumps on the way in, turning round, or as the doors swing', () => {
  const limit = 0.06;
  const steady = (f: (t: number) => number, what: string): void => {
    for (let i = 1; i <= 200; i++) {
      const step = Math.abs(f(i / 200) - f((i - 1) / 200));
      assert.ok(step < limit, `${what} at ${i / 200}: ${step}`);
    }
  };
  for (const dirZ of [-1, -0.3, 0, 0.3, 1]) steady((t) => roomExposure(at(4 - 5 * t), dirZ, day), `walking in, facing ${dirZ}`);
  steady((t) => roomExposure(at(1.6), Math.cos(t * Math.PI * 2), day), 'turning round');
  steady((t) => roomExposure(at(0.5), 0.5, { ...day, doorSwing: t }), 'doors');
  steady((t) => roomExposure(at(0), -1, { ...day, doorSwing: 0, daylight: 1 - t, bulb: t }), 'dusk');
  for (let i = 0; i <= 50; i++) {
    const s = roomShare(at(3 - i * 0.1), -1, 0.5);
    assert.ok(s >= 0 && s <= 1);
  }
});
