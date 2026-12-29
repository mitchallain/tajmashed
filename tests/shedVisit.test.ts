import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDogBehavior, type BallSnapshot, type BehaviorCallbacks } from '../src/scene/dogBehavior.ts';
import { createDogGaitEngine, type GaitCommand } from '../src/scene/dogGait.ts';
import { createDogSkeleton } from '../src/scene/dogSkeleton.ts';
import { DOOR_MAT } from '../src/scene/interiorLayout.ts';
import { ASIDE_POS, STEP_POS, canWalkInShed, getShedSurface } from '../src/scene/yard.ts';

const CAM = new THREE.Vector3(-0.3, 1.55, 11.8);

/** Behaviour + gait, at rest beside the steps with the doors fully open. */
function rig(seed = 11, dt = 1 / 60) {
  let s = seed;
  const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const beh = createDogBehavior(rng, { expressive: true, idleAfter: [1e6, 1e6] });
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
  const prev = new THREE.Vector3().copy(beh.position);
  let t = 0;
  let last: GaitCommand | null = null;
  const run = (seconds: number, until: () => boolean = () => false): boolean => {
    for (let i = 0; i < seconds / dt; i++) {
      const cmd = beh.update(dt, t, ball, gait.isJumping, CAM, cb, gait.poseWeight);
      gait.setShedFooting(beh.shedFooting);
      const diag = gait.update(dt, t, beh.position, beh.yaw, cmd, skel);
      t += dt;
      const p = beh.position;
      assert.ok(Number.isFinite(p.x + p.y + p.z + beh.yaw));
      if (!gait.isJumping) assert.ok(Math.hypot(p.x - prev.x, p.z - prev.z) < 0.35, `jumped at ${beh.activity}`);
      prev.copy(p);
      if (beh.shedFooting) {
        assert.ok(beh.holdsDoors);
        assert.ok(canWalkInShed(p, p, 0.17, 1), `off the cleared walk ${p.x},${p.z}`);
        for (let c = 0; c < 4; c++) {
          const f = diag.footWorldPos[c];
          const g = getShedSurface(f.x, f.z);
          if (diag.groundedFeet[c] && g) assert.ok(Math.abs(f.y - 0.012 - g.y) < 0.02, `paw ${c} off by ${(f.y - 0.012 - g.y).toFixed(3)} in ${beh.activity}`);
        }
      }
      const a = beh.activity;
      if (a.startsWith('shed:') && phases.at(-1) !== a.slice(5)) phases.push(a.slice(5));
      last = cmd;
      if (until()) return true;
    }
    return false;
  };
  beh.setDoorsOpen(true);
  assert.ok(run(20, () => beh.state === 'IDLE_STOOP'));
  return { beh, ball, phases, run, cmd: () => last!, pose: () => gait.poseWeight, time: () => t };
}

describe('A visit to the shed (started by hand only)', () => {
  it('climbs in, sits on the mat, and comes back out to his spot by the steps', () => {
    for (const [seed, dt] of [[1, 1 / 120], [2, 1 / 60], [3, 1 / 60], [4, 1 / 20]]) {
      const { beh, phases, run } = rig(seed, dt);
      assert.ok(beh.startActivity('shed'));
      assert.ok(run(25, () => beh.activity === 'shed:rest'), phases.join());
      assert.ok(run(5, () => beh.canPet) && run(3) === false);
      assert.ok(Math.hypot(beh.position.x - DOOR_MAT.x, beh.position.z - DOOR_MAT.z) < 0.01);
      assert.ok(run(60, () => beh.state === 'IDLE_STOOP'), phases.join());
      assert.equal(phases.join(), 'go,climb,up,face,in,rest,turn,out,off');
      assert.ok(Math.hypot(beh.position.x - ASIDE_POS.x, beh.position.z - ASIDE_POS.z) < 0.1);
      assert.ok(!beh.holdsDoors);
    }
  });

  it('needs the doors fully open', () => {
    const { beh } = rig();
    beh.setDoorSwing(0.9);
    assert.equal(beh.startActivity('shed'), false);
    beh.setDoorsOpen(false);
    assert.equal(beh.startActivity('shed'), false);
  });

  it('walks out before the doors may close, whatever he was doing, then sits on the step', () => {
    for (const at of ['climb', 'face', 'in', 'rest', 'turn', 'out']) {
      const { beh, run } = rig();
      beh.startActivity('shed');
      assert.ok(run(60, () => beh.activity === 'shed:' + at), at);
      beh.setDoorsOpen(false);
      assert.ok(beh.holdsDoors);
      assert.ok(run(15, () => !beh.holdsDoors), at);
      assert.ok(beh.position.z > 3, `${at}: clear of the leaves, z ${beh.position.z}`);
      beh.setDoorSwing(0);
      assert.ok(run(25, () => beh.state === 'IDLE_STOOP'), at);
      assert.ok(Math.hypot(beh.position.x - STEP_POS.x, beh.position.z - STEP_POS.z) < 0.15, at);
    }
  });

  it('comes out for a thrown ball, a held ball and a whistle', () => {
    for (const kind of ['throw', 'hold', 'call'] as const) {
      const { beh, ball, run } = rig();
      beh.startActivity('shed');
      assert.ok(run(30, () => beh.activity === 'shed:rest'));
      run(2);
      if (kind === 'call') assert.ok(beh.call({ x: 1, z: 6 }));
      else {
        ball.state = 'dragging';
        beh.onBallDragStart(ball.pos);
        if (kind === 'throw') {
          run(0.3);
          ball.state = 'free';
          ball.pos.set(2, 0.068, 6);
          beh.onBallReleased(ball.pos);
        }
      }
      const want = { throw: 'CHASING', hold: 'ANTICIPATING', call: 'CALLED' }[kind];
      assert.ok(run(12, () => beh.state === want), `${kind}: ${beh.state} ${beh.activity}`);
      assert.ok(beh.position.z > 2.5);
    }
  });

  it('springs over the sill for a thrown ball, and is after it within 3 s even lying down', () => {
    for (const lying of [false, true]) {
      let checked = 0;
      for (let seed = 1; seed <= 8; seed++) {
        const { beh, ball, phases, run, cmd, time } = rig(seed);
        beh.startActivity('shed');
        assert.ok(run(30, () => beh.activity === 'shed:rest' && cmd().sitWeight > 0));
        if (!run(9, () => !lying || cmd().lieWeight! > 0) || (!lying && run(2, () => cmd().lieWeight! > 0))) continue;
        run(lying ? 2 : 0);
        ball.pos.set(2, 0.068, 6);
        beh.onBallReleased(ball.pos);
        const t0 = time();
        assert.ok(run(5, () => beh.state === 'CHASING'), beh.activity);
        assert.ok(time() - t0 < 3, `took ${(time() - t0).toFixed(2)} s`);
        assert.equal(phases.slice(-3).join(), 'turn,leap,off');
        checked++;
      }
      assert.ok(checked > 1, `${checked} visits lying ${lying}`);
    }
  });

  it('walks out at his own pace when nobody wants him', () => {
    const { beh, phases, run } = rig();
    beh.startActivity('shed');
    assert.ok(run(90, () => beh.state === 'IDLE_STOOP' && phases.length > 1));
    assert.ok(phases.includes('out') && !phases.includes('leap'));
  });

  it('shakes once on the mat when he comes in wet, then sits', () => {
    const { beh, phases, run, cmd } = rig();
    beh.startActivity('shed');
    beh.setCoatWet(0.9);
    assert.ok(run(30, () => beh.activity === 'shed:shake'));
    let shook = 0;
    assert.ok(run(4, () => ((shook = Math.max(shook, cmd().shakeWeight ?? 0)), beh.activity === 'shed:rest')));
    assert.ok(shook > 0.95);
    assert.ok(run(1, () => cmd().sitWeight === 1));
    beh.setCoatWet(0);
    run(60, () => beh.activity === 'shed:out');
    assert.equal(phases.filter((p) => p === 'shake').length, 1);
  });

  it('breaks off the shake for a ball', () => {
    const { beh, ball, run } = rig();
    beh.startActivity('shed');
    beh.setCoatWet(0.9);
    assert.ok(run(30, () => beh.activity === 'shed:shake'));
    run(0.4);
    beh.onBallReleased(ball.pos);
    assert.ok(run(0.1, () => beh.activity === 'shed:turn'));
  });

  it('lies down straight from the sit, and gets up to leave', () => {
    let lay = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const { beh, run, cmd, pose } = rig(seed);
      beh.startActivity('shed');
      assert.ok(run(30, () => beh.activity === 'shed:rest'));
      if (!run(40, () => (cmd().lieWeight ?? 0) > 0 || beh.activity !== 'shed:rest') || !cmd().lieWeight) continue;
      lay++;
      let low = 1;
      run(2, () => ((low = Math.min(low, pose())), false));
      assert.ok(low > 0.45, `half standing on the way down: ${low}`);
      assert.ok(beh.canPet);
      assert.ok(run(60, () => beh.state === 'IDLE_STOOP'));
    }
    assert.ok(lay >= 2 && lay < 8, `${lay}/8 visits lying down`);
  });
});
