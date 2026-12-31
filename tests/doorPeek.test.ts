import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDogBehavior, type BallSnapshot, type BehaviorCallbacks } from '../src/scene/dogBehavior.ts';
import { createDogGaitEngine, type GaitCommand } from '../src/scene/dogGait.ts';
import { createDogSkeleton } from '../src/scene/dogSkeleton.ts';
import { ASIDE_POS, canWalkInShed, getShedSurface } from '../src/scene/yard.ts';

const CAM = new THREE.Vector3(-0.3, 1.55, 11.8);

function rig(seed = 11, dt = 1 / 60, idleAfter: [number, number] | null = [1e6, 1e6]) {
  let s = seed;
  const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const beh = createDogBehavior(rng, { expressive: true, idleAfter: idleAfter ?? undefined, napSpot: () => ({ x: 1.6, z: 5.2 }) });
  const gait = createDogGaitEngine();
  const skel = createDogSkeleton();
  const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-1.35, 0.068, 4.33), vel: new THREE.Vector3() };
  const cb: BehaviorCallbacks = {
    onCatchBall() { ball.state = 'carried'; },
    onDropBall(p) { ball.state = 'free'; ball.pos.copy(p).setY(0.068); },
    onStartJump(spec) { gait.startJump(spec); },
  };
  gait.resetFeetToWorld(beh.position, beh.yaw);
  const phases: string[] = [];
  const prev = beh.position.clone();
  let t = 0;
  let last: GaitCommand | null = null;
  const run = (seconds: number, until: (cmd: GaitCommand) => boolean = () => false): boolean => {
    for (let i = 0; i < seconds / dt; i++) {
      const cmd = beh.update(dt, t, ball, gait.isJumping, CAM, cb, gait.poseWeight);
      gait.setShedFooting(beh.shedFooting);
      const diag = gait.update(dt, t, beh.position, beh.yaw, cmd, skel);
      t += dt;
      const p = beh.position;
      assert.ok(Number.isFinite(p.x + p.y + p.z + beh.yaw));
      if (!gait.isJumping) assert.ok(Math.hypot(p.x - prev.x, p.z - prev.z) < 0.35, `jumped in ${beh.activity}`);
      prev.copy(p);
      if (beh.shedFooting) {
        assert.ok(beh.holdsDoors);
        assert.ok(canWalkInShed(p, p, 0.17, 1), `off cleared walk at ${p.x},${p.z}`);
        for (let c = 0; c < 4; c++) {
          const f = diag.footWorldPos[c];
          const g = getShedSurface(f.x, f.z);
          if (diag.groundedFeet[c] && g) {
            assert.ok(Math.abs(f.y - 0.012 - g.y) < 0.02, `paw ${c} off by ${(f.y - 0.012 - g.y).toFixed(3)} in ${beh.activity}`);
          }
        }
      }
      const a = beh.activity;
      if (a.startsWith('shed:') && phases.at(-1) !== a.slice(5)) phases.push(a.slice(5));
      last = cmd;
      if (until(cmd)) return true;
    }
    return false;
  };
  return { beh, ball, phases, run, cmd: () => last! };
}

describe('Peeking round the doorframe', () => {
  it('startActivity("peek") requires full door swing, peeks left/right with lean, perked ears and tilt, then hops off', () => {
    const { beh, phases, run } = rig(3);
    assert.equal(beh.startActivity('peek'), false);
    beh.setDoorsOpen(true);
    assert.ok(run(20, () => beh.state === 'IDLE_STOOP'));
    beh.setDoorSwing(0.85);
    assert.equal(beh.startActivity('peek'), false);
    beh.setDoorSwing(1);

    assert.ok(beh.startActivity('peek'));
    let lookedLeft = false;
    let lookedRight = false;
    let tilted = false;
    let leaned = false;
    let perked = false;
    let sniffed = false;
    assert.ok(
      run(30, (cmd) => {
        if (beh.activity === 'shed:peek') {
          if (cmd.headLookWorld && cmd.headLookWorld.x < -1.5) lookedLeft = true;
          if (cmd.headLookWorld && cmd.headLookWorld.x > 0.8) lookedRight = true;
          if (Math.abs(cmd.headTilt ?? 0) > 0.05) tilted = true;
          if ((cmd.stalkWeight ?? 0) > 0.2) leaned = true;
          if ((cmd.earPerk ?? 0) > 0.8) perked = true;
          if ((cmd.sniffWeight ?? 0) > 0.3) sniffed = true;
        }
        return beh.state === 'IDLE_STOOP';
      }),
      phases.join()
    );
    assert.equal(phases.join(), 'go,climb,up,face,peek,off');
    assert.ok(lookedLeft && lookedRight, 'did not look both ways inside');
    assert.ok(tilted && leaned && perked && sniffed, 'missing peek expression');
    assert.ok(Math.hypot(beh.position.x - ASIDE_POS.x, beh.position.z - ASIDE_POS.z) < 0.12);
    assert.ok(!beh.holdsDoors);
  });

  it('automatically peeks round the doorframe the first time the doors open on a dry day (idle on)', () => {
    let entered = 0;
    let turnedBack = 0;
    for (const seed of [17, 131, 409, 997, 2053, 4099, 8191, 16411]) {
      const { beh, phases, run } = rig(seed);
      beh.setDoorsOpen(true);
      assert.ok(run(20, () => beh.state === 'IDLE_STOOP'));
      assert.ok(run(15, () => beh.activity === 'shed:peek'), `seed ${seed} did not peek (${phases.join()})`);
      assert.ok(run(6, () => beh.activity === 'shed:in' || beh.activity === 'shed:off'), `seed ${seed}: ${phases.join()}`);
      if (beh.activity === 'shed:in') entered++;
      else turnedBack++;
    }
    assert.ok(entered >= 1 && turnedBack >= 1, `expected mix of enter/hop-off, got ${entered}/${turnedBack}`);

    // Doesn't auto-peek when idle activities are off
    const off = rig(2, 1 / 60, null);
    off.beh.setDoorsOpen(true);
    assert.ok(off.run(20, () => off.beh.state === 'IDLE_STOOP'));
    assert.equal(off.run(8, () => off.beh.state === 'SHED_VISIT'), false);
  });

  it('breaks off a peek immediately for doors closing, a thrown ball, a whistle, or turning idle off', () => {
    // Doors closing
    {
      const { beh, run } = rig(4);
      beh.setDoorsOpen(true);
      assert.ok(run(20, () => beh.state === 'IDLE_STOOP'));
      assert.ok(beh.startActivity('peek'));
      assert.ok(run(15, () => beh.activity === 'shed:peek'));
      beh.setDoorsOpen(false);
      assert.ok(run(0.1, () => beh.activity === 'shed:off'));
      assert.ok(run(15, () => !beh.holdsDoors));
    }
    // Thrown ball
    {
      const { beh, ball, run } = rig(5);
      beh.setDoorsOpen(true);
      assert.ok(run(20, () => beh.state === 'IDLE_STOOP'));
      assert.ok(beh.startActivity('peek'));
      assert.ok(run(15, () => beh.activity === 'shed:peek'));
      ball.pos.set(1.5, 0.068, 5.5);
      beh.onBallReleased(ball.pos);
      assert.ok(run(0.1, () => beh.activity === 'shed:off'));
      assert.ok(run(5, () => beh.state === 'CHASING'));
    }
    // Whistle
    {
      const { beh, run } = rig(6);
      beh.setDoorsOpen(true);
      assert.ok(run(20, () => beh.state === 'IDLE_STOOP'));
      assert.ok(beh.startActivity('peek'));
      assert.ok(run(15, () => beh.activity === 'shed:peek'));
      assert.ok(beh.call({ x: 1.5, z: 4.5 }));
      assert.ok(run(0.1, () => beh.activity === 'shed:off'));
      assert.ok(run(12, () => beh.state === 'CALLED'));
    }
    // Idle off
    {
      const { beh, run } = rig(7);
      beh.setDoorsOpen(true);
      assert.ok(run(20, () => beh.state === 'IDLE_STOOP'));
      assert.ok(beh.startActivity('peek'));
      assert.ok(run(15, () => beh.activity === 'shed:peek'));
      beh.setIdleActivities(false);
      assert.ok(run(0.1, () => beh.activity === 'shed:off'));
      assert.ok(run(15, () => beh.state === 'IDLE_STOOP'));
    }
  });

  it('peeks out round the doorframe from inside before heading out into rain, and springs out if a ball is thrown', () => {
    // Unhurried rainy exit: pauses in peekOut, looks left and right, then continues out
    {
      const { beh, phases, run } = rig(3, 1 / 60, [10, 20]);
      beh.setDoorsOpen(true);
      assert.ok(run(20, () => beh.state === 'IDLE_STOOP'));
      beh.setRaining(true);
      assert.ok(run(30, () => beh.activity === 'shed:rest'));
      let outLeft = false;
      let outRight = false;
      assert.ok(
        run(160, (cmd) => {
          if (beh.activity === 'shed:peekOut') {
            if (cmd.headLookWorld && cmd.headLookWorld.x < -2) outLeft = true;
            if (cmd.headLookWorld && cmd.headLookWorld.x > 1) outRight = true;
          }
          return phases.includes('peekOut') && beh.activity === 'shed:off';
        }),
        phases.join()
      );
      assert.ok(outLeft && outRight, 'peekOut did not look both ways');
    }
    // Interrupted during peekOut by a ball throw: springs out immediately
    {
      const { beh, ball, run } = rig(3, 1 / 60, [10, 20]);
      beh.setDoorsOpen(true);
      assert.ok(run(20, () => beh.state === 'IDLE_STOOP'));
      beh.setRaining(true);
      assert.ok(run(30, () => beh.activity === 'shed:rest'));
      assert.ok(run(160, () => beh.activity === 'shed:peekOut'));
      ball.pos.set(1.5, 0.068, 5.5);
      beh.onBallReleased(ball.pos);
      assert.ok(run(0.1, () => beh.activity === 'shed:leap'));
      assert.ok(run(4, () => beh.state === 'CHASING'));
    }
  });
});
