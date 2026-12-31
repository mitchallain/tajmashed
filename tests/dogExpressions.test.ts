import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDogBehavior, type BallSnapshot, type BehaviorCallbacks, type DogBehaviorOptions } from '../src/scene/dogBehavior.ts';
import { createDogGaitEngine, type GaitCommand, type JumpSpec } from '../src/scene/dogGait.ts';
import { createDogSkeleton } from '../src/scene/dogSkeleton.ts';
import { createBirds } from '../src/scene/birds.ts';
import { createButterflies } from '../src/scene/butterflies.ts';
import { createButterflyFlight } from '../src/scene/butterflyFlight.ts';

function makeRng(seed = 777): () => number {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const CAM = new THREE.Vector3(-0.3, 1.55, 11.8);
const DT = 1 / 60;

/** Behaviour + gait + skeleton together, with a ball and callbacks that log what happened. */
function rig(opts: DogBehaviorOptions = {}, seed = 11) {
  const beh = createDogBehavior(makeRng(seed), { expressive: true, expressiveRng: makeRng(seed * 7 + 3), ...opts });
  const gait = createDogGaitEngine();
  const skel = createDogSkeleton();
  const ball: BallSnapshot = { state: 'free', pos: new THREE.Vector3(-1.35, 0.068, 4.33), vel: new THREE.Vector3() };
  const log = { barks: [] as { t: number; muffled: boolean; carrying: boolean; asleep: boolean }[], yawns: 0, scratches: 0, growls: 0 };
  let t = 0;
  const cb: BehaviorCallbacks = {
    onCatchBall() { ball.state = 'carried'; },
    onDropBall(p: THREE.Vector3) { ball.state = 'free'; ball.pos.copy(p).setY(0.068); ball.vel.set(0, 0, 0); },
    onStartJump(spec: JumpSpec) { gait.startJump(spec); },
    onBark(_i, _p, muffled) { log.barks.push({ t, muffled, carrying: beh.carryingBall, asleep: beh.activity === 'nap:sleep' }); },
    onYawn() { log.yawns++; },
    onScratch() { log.scratches++; },
    onGrowl() { log.growls++; },
  };
  gait.resetFeetToWorld(beh.position, beh.yaw);
  let last: GaitCommand | null = null;
  let diag: ReturnType<typeof gait.update> | null = null;
  const step = (n = 1, each?: (cmd: GaitCommand) => void): void => {
    for (let i = 0; i < n; i++) {
      const cmd = beh.update(DT, t, ball, gait.isJumping, CAM, cb, gait.poseWeight);
      diag = gait.update(DT, t, beh.position, beh.yaw, cmd, skel);
      t += DT;
      last = cmd;
      each?.(cmd);
    }
  };
  return { beh, gait, skel, ball, log, step, get t() { return t; }, get cmd() { return last!; }, get diag() { return diag!; } };
}

describe('Watching a cardinal', () => {
  it('tracks the first pass while seated but immediately yields to fetch', () => {
    const birds = createBirds();
    const r = rig({ idleAfter: [100, 100], bird: birds.bird });
    const sky = { season: 'winter' as const, sunny: 1, threats: [{ ...r.beh.position, r: 0.75 }, { ...r.ball.pos, r: 0.3 }] };
    let watched = 0;
    for (let i = 0; i < 6 * 60 && watched < 24; i++) {
      birds.update(DT, sky);
      r.step();
      if (r.beh.expression !== 'bird') continue;
      assert.ok(r.cmd.headLookWorld!.equals(birds.bird.at));
      assert.ok(r.cmd.earPerk! > 0.5 && !r.cmd.earRelax);
      assert.equal(r.cmd.sitWeight, 1);
      assert.equal(r.cmd.speed, 0);
      watched++;
    }
    assert.equal(watched, 24);
    r.ball.state = 'dragging';
    r.beh.onBallDragStart(r.ball.pos);
    r.step();
    assert.equal(r.beh.state, 'ANTICIPATING');
    assert.notEqual(r.beh.expression, 'bird');
    assert.ok(!r.cmd.headLookWorld?.equals(birds.bird.at));
  });
});

describe('Watching a butterfly', () => {
  function seated() {
    const { flyers } = createButterflyFlight(makeRng());
    const r = rig({ idleAfter: [100, 100], butterflies: flyers });
    r.step(180);
    const [near, far] = flyers;
    near.state = far.state = 'fly';
    near.scale = far.scale = 1;
    Object.assign(near.at, { x: -1.4, y: 1, z: 3.5 });
    Object.assign(far.at, { x: -2.2, y: 0.6, z: 4 });
    return { r, near, far };
  }

  it('tracks the same flyer even as another comes closer, then looks away without getting up', () => {
    const { r, near, far } = seated();
    r.step();
    assert.ok(r.cmd.headLookWorld!.equals(near.at));
    assert.ok(r.cmd.earPerk! > 0.5 && !r.cmd.earRelax);
    near.at.x = -3.5;
    far.at.z = 3.2;
    r.step(100, cmd => {
      assert.ok(cmd.headLookWorld!.equals(near.at));
      assert.equal(cmd.sitWeight, 1);
      assert.equal(cmd.speed, 0);
    });
    r.step(160);
    assert.notEqual(r.beh.expression, 'butterfly');
    assert.ok(!r.cmd.headLookWorld!.equals(far.at));
    assert.equal(r.beh.state, 'IDLE_STOOP');
  });

  it('ignores distant, hidden, perched or departing butterflies and respects idle off', () => {
    const { r, near, far } = seated();
    far.at.z = 7;
    near.at.z = 0;
    r.step();
    assert.notEqual(r.beh.expression, 'butterfly');
    near.at.z = 3.5;
    near.scale = 0;
    r.step();
    assert.notEqual(r.beh.expression, 'butterfly');
    near.scale = 1;
    near.state = 'perch';
    r.step();
    assert.notEqual(r.beh.expression, 'butterfly');
    near.state = 'fly';
    r.beh.setIdleActivities(false);
    r.step();
    assert.notEqual(r.beh.expression, 'butterfly');
    r.beh.setIdleActivities(true);
    r.step();
    assert.equal(r.beh.expression, 'butterfly');
    near.state = 'leave';
    r.step();
    assert.notEqual(r.beh.expression, 'butterfly');
  });

  function interrupt(action: (r: ReturnType<typeof rig>) => void) {
    const { r, near } = seated();
    r.step();
    assert.equal(r.beh.expression, 'butterfly');
    action(r);
    r.step();
    assert.notEqual(r.beh.expression, 'butterfly');
    assert.ok(!r.cmd.headLookWorld?.equals(near.at));
    return r;
  }

  it('yields to a hover, a stroke, a grab or the whistle', () => {
    const pointer = new THREE.Vector3(-0.4, 0.6, 2.5);
    const hover = interrupt(r => r.beh.setAttention(pointer));
    assert.ok(hover.cmd.headLookWorld!.equals(pointer));
    const stroke = interrupt(r => r.beh.setPetting({ hand: pointer, onHead: true, rub: 0 }));
    assert.ok(stroke.cmd.headLookWorld!.equals(CAM));
    const grab = interrupt(r => {
      r.ball.state = 'dragging';
      r.beh.onBallDragStart(r.ball.pos);
    });
    assert.equal(grab.beh.state, 'ANTICIPATING');
    const call = interrupt(r => r.beh.call({ x: 1, z: 5 }));
    assert.equal(call.beh.state, 'CALLED');
  });

  it('stops watching in bad weather or for a nap', () => {
    interrupt(r => r.beh.setRaining(true));
    interrupt(r => r.beh.setSnowing(true));
    const nap = interrupt(r => r.beh.startActivity('nap'));
    nap.step(1000, () => assert.notEqual(nap.beh.expression, 'butterfly'));
    assert.equal(nap.beh.activity, 'nap:sleep');
  });

  it('notices a real spring arrival from the step and lets it go at dusk', () => {
    const { flight } = createButterflies();
    const r = rig({ idleAfter: [100, 100], butterflies: flight.flyers });
    const sky = { season: 'spring' as const, sunny: 1, threats: [{ ...r.beh.position, r: 0.75 }, { ...r.ball.pos, r: 0.3 }] };
    for (let i = 0; i < 60 * 30 && r.beh.expression !== 'butterfly'; i++) {
      flight.update(DT, sky);
      r.step();
    }
    assert.equal(r.beh.expression, 'butterfly');
    assert.ok(flight.flyers.some(f => f.state === 'fly' && r.cmd.headLookWorld!.equals(f.at)));
    flight.update(DT, { ...sky, sunny: 0 });
    r.step();
    assert.notEqual(r.beh.expression, 'butterfly');
  });
});

describe('Whistling for Tuck', () => {
  const spot = { x: 1, z: 5.8 };
  const near = (r: ReturnType<typeof rig>) => Math.hypot(r.beh.position.x - spot.x, r.beh.position.z - spot.z) < 0.24;

  it('perks, tilts, barks once, trots over, stays for petting and goes home', () => {
    const r = rig();
    r.step(60);
    assert.ok(r.beh.call(spot));
    assert.ok(!r.beh.call(spot));
    r.step(25);
    assert.equal(r.cmd.earPerk, 1);
    assert.ok(Math.abs(r.cmd.headTilt!) > 0.2);
    assert.equal(r.cmd.sitWeight, 1);
    let top = 0;
    r.step(360, cmd => { top = Math.max(top, cmd.speed); });
    assert.equal(r.log.barks.length, 1);
    assert.ok(top > 1.5 && top <= 2);
    assert.ok(near(r));
    assert.equal(r.cmd.sitWeight, 1);
    assert.ok(r.beh.canPet);
    r.beh.setPetting({ hand: r.beh.position, rub: 0, onHead: true });
    r.step(900);
    assert.equal(r.beh.activity, 'call:here');
    r.beh.setPetting(null);
    r.beh.setDoorsOpen(true);
    r.step(1200);
    assert.equal(r.beh.state, 'IDLE_STOOP');
  });

  for (const activity of ['nap', 'wander', 'zoomies'] as const) {
    it(`answers from ${activity === 'nap' ? 'sleep' : activity}, including mid-hop`, () => {
      const r = rig();
      r.step(60);
      assert.ok(r.beh.startActivity(activity));
      for (let i = 0; i < 1800 && (activity === 'nap' ? r.beh.activity !== 'nap:sleep' : !r.gait.isJumping); i++) r.step();
      assert.ok(activity === 'nap' ? r.beh.activity === 'nap:sleep' : r.gait.isJumping);
      assert.ok(r.beh.call(spot));
      r.step(480);
      assert.ok(near(r));
      assert.equal(r.beh.activity, 'call:here');
      r.step(1200);
      assert.equal(r.beh.state, 'IDLE_STOOP');
    });
  }

  for (const carrying of [false, true]) {
    it(`brings the ball when called ${carrying ? 'with it' : 'mid-chase'}`, () => {
      const r = rig();
      r.step(60);
      r.beh.onBallReleased(r.ball.pos);
      if (carrying) for (let i = 0; i < 600 && !r.beh.carryingBall; i++) r.step();
      assert.equal(r.beh.carryingBall, carrying);
      assert.ok(r.beh.call(spot));
      r.step(540);
      assert.equal(r.beh.state, 'BEGGING');
      assert.ok(Math.hypot(r.ball.pos.x - spot.x, r.ball.pos.z - spot.z) < 0.6);
      assert.ok(!r.log.barks.some(b => b.carrying));
      assert.ok(r.beh.call(spot));
      r.step(120);
      assert.equal(r.beh.activity, 'call:here');
      r.step(1500);
      assert.equal(r.beh.state, 'IDLE_STOOP');
    });
  }

  it('clears the doors if they open during the whistle, then continues over', () => {
    const r = rig();
    r.step(60);
    assert.ok(r.beh.call(spot));
    r.step(12);
    r.beh.setDoorsOpen(true);
    r.step(420);
    assert.equal(r.beh.activity, 'call:here');
    assert.ok(near(r));
  });

  it('gives a new grab priority over a call', () => {
    const r = rig();
    assert.ok(r.beh.call(spot));
    r.step(10);
    r.beh.onBallDragStart(r.ball.pos);
    r.ball.state = 'dragging';
    r.step(150);
    assert.equal(r.beh.call(spot), false);
    assert.equal(r.beh.state, 'ANTICIPATING');
  });
});

describe('dog expressions (barking, tilts, scratches, dreams)', () => {
  it('leaves the gait untouched when the new command fields are absent or zero', () => {
    const run = (extra: Partial<GaitCommand>): number[] => {
      const gait = createDogGaitEngine();
      const skel = createDogSkeleton();
      const root = new THREE.Vector3(0, 0, 4);
      gait.resetFeetToWorld(root, 0);
      const out: number[] = [];
      for (let i = 0; i < 240; i++) {
        const speed = i < 120 ? 1.4 : 0;
        root.z += speed * DT;
        const d = gait.update(DT, i * DT, root, 0.1, { speed, yawRate: 0, sitWeight: i > 180 ? 1 : 0, playBowWeight: 0, tippyTapWeight: 0, excitement: 0.7, headLookWorld: null, jawOpenRad: 0, pantAmount: 0.3, ...extra }, skel);
        out.push(...skel.boneMatrices[4].elements, ...skel.headBoneMatrices[1].elements, d.earRotL.x, d.earRotR.z);
      }
      return out;
    };
    const zeros: Partial<GaitCommand> = { barkWeight: 0, earPerk: 0, earBack: 0, earRelax: 0, earAsym: 0, earFlickL: 0, earFlickR: 0, scratchWeight: 0, airScentWeight: 0, yawnWeight: 0, twitchWeight: 0, headShakeWeight: 0, stalkWeight: 0, tailStill: 0 };
    assert.deepEqual(run(zeros), run({}));
  });

  it('barks in short bursts with a cooldown, popping the jaw open in time with each bark', () => {
    const r = rig();
    r.step(60);
    assert.ok(r.beh.express('bark'));
    let maxJawBark = 0;
    r.step(90, (cmd) => (maxJawBark = Math.max(maxJawBark, cmd.barkWeight ?? 0)));
    assert.ok(r.log.barks.length >= 1 && r.log.barks.length <= 2, `${r.log.barks.length} barks`);
    assert.ok(maxJawBark > 0.9, 'bark pulse reaches the gait');
    for (let i = 1; i < r.log.barks.length; i++) assert.ok(r.log.barks[i].t - r.log.barks[i - 1].t > 0.3, 'gap between barks');
    // Asked again straight after the burst: still cooling down (express skips the cooldown, the
    // behaviour's own requests don't), so shaking the ball now gets no bark
    const n = r.log.barks.length;
    r.ball.state = 'dragging';
    r.ball.pos.set(-0.4, 1.0, 4.5);
    r.beh.onBallDragStart(r.ball.pos);
    for (let i = 0; i < 40; i++) {
      r.ball.pos.x = -0.4 + Math.sin(i * 0.6) * 0.15;
      r.step(1);
    }
    assert.equal(r.log.barks.length, n, 'no bark during the cooldown');
  });

  it('never barks with the ball in its mouth or asleep (only a muffled dream "wuff")', () => {
    const r = rig({ idleAfter: [2, 3], napSpot: () => ({ x: 1.5, z: 5 }), selfFetchAfter: 1e9 }, 5);
    // A round of fetch, then a nap
    r.ball.pos.set(1.0, 0.068, 6.0);
    r.beh.onBallReleased(r.ball.pos);
    for (let i = 0; i < 60 * 40 && r.beh.state !== 'IDLE_STOOP'; i++) {
      r.step(1);
      if (r.beh.carryingBall) assert.equal(r.beh.express('bark'), false, 'no bark while carrying');
    }
    r.beh.startActivity('nap');
    let asleep = false;
    for (let i = 0; i < 60 * 90 && !(asleep && r.beh.activity !== 'nap:sleep'); i++) {
      r.step(1);
      if (r.beh.activity === 'nap:sleep') {
        asleep = true;
        assert.equal(r.beh.express('bark'), false, 'no bark asleep');
      }
    }
    assert.ok(asleep, 'fell asleep');
    for (const b of r.log.barks) {
      assert.equal(b.carrying, false, 'bark while carrying');
      if (b.asleep) assert.equal(b.muffled, true, 'only muffled barks asleep');
    }
  });

  it('tilts its head (and pricks the upper ear) at a pointer hovering nearby', () => {
    const r = rig();
    r.step(60);
    let maxTilt = 0;
    let asym = 0;
    for (let i = 0; i < 150; i++) {
      r.beh.setAttention(new THREE.Vector3(r.beh.position.x + 0.3, r.beh.position.y + 0.4, r.beh.position.z + 0.3));
      r.step(1);
      if (Math.abs(r.cmd.headTilt ?? 0) > maxTilt) {
        maxTilt = Math.abs(r.cmd.headTilt ?? 0);
        asym = r.cmd.earAsym ?? 0;
      }
    }
    assert.ok(maxTilt > 0.2 && maxTilt < 0.5, `tilt ${maxTilt.toFixed(2)} rad`);
    assert.ok(Math.abs(asym) > 0.4, 'ears asymmetric in the tilt');
    assert.ok(r.cmd.earPerk! > 0.4, 'ears pricked');
  });

  it('scratches an ear sitting at rest: one hind paw up near the head, the other paws stay put', () => {
    const r = rig({ idleAfter: [1e6, 1e6] });
    r.step(200);
    assert.ok(r.beh.express('scratch'));
    const start = r.diag.footWorldPos.map((p) => p.clone());
    let maxW = 0;
    let maxUp = 0;
    let slide = 0;
    const side = () => r.cmd.scratchSide ?? 1;
    r.step(100, (cmd) => {
      maxW = Math.max(maxW, cmd.scratchWeight ?? 0);
      const leg = side() > 0 ? 0 : 2;
      maxUp = Math.max(maxUp, r.diag.footWorldPos[leg].y - start[leg].y);
      for (const c of [0, 1, 2, 3]) if (c !== leg) slide = Math.max(slide, Math.hypot(r.diag.footWorldPos[c].x - start[c].x, r.diag.footWorldPos[c].z - start[c].z));
    });
    assert.equal(r.log.scratches, 1);
    assert.ok(maxW > 0.95, 'scratch weight');
    assert.ok(maxUp > 0.12, `scratching paw up ${maxUp.toFixed(3)} m`);
    assert.ok(slide < 0.005, `other paws slid ${slide.toFixed(4)} m`);
    // ...and it ends
    r.step(120);
    assert.equal(r.cmd.scratchWeight ?? 0, 0);
  });

  it('twitches in its sleep and wakes with a yawn', () => {
    const r = rig({ idleAfter: [1e6, 1e6], napSpot: () => ({ x: 1.5, z: 5 }) }, 21);
    r.step(30);
    assert.ok(r.beh.startActivity('nap'));
    let twitched = 0;
    let yawnMax = 0;
    for (let i = 0; i < 60 * 120 && r.beh.state === 'NAPPING'; i++) {
      r.step(1);
      if ((r.cmd.twitchWeight ?? 0) > 0.5) twitched++;
      yawnMax = Math.max(yawnMax, r.cmd.yawnWeight ?? 0);
      assert.ok([r.beh.position.x, r.beh.position.z].every(Number.isFinite));
    }
    assert.ok(twitched > 0, 'dream twitches');
    // (wakeYawn is drawn with p 0.85: this seed yawns)
    assert.equal(r.log.yawns, 1);
    assert.ok(yawnMax > 0.9, 'yawn pose');
  });

  it('stalks a ball held still, gives the caught ball a prey-shake, and still finishes the round', () => {
    // (expressive rng 0.1: always the prey-shake)
    const r = rig({ expressiveRng: () => 0.1 }, 5);
    r.ball.state = 'dragging';
    r.ball.pos.set(0.6, 1.0, 5.0);
    r.beh.onBallDragStart(r.ball.pos);
    let stalk = 0;
    r.step(60 * 4, (cmd) => (stalk = Math.max(stalk, cmd.stalkWeight ?? 0)));
    assert.ok(stalk > 0.9, `stalk ${stalk.toFixed(2)}`);
    r.ball.state = 'free';
    r.ball.pos.set(0.6, 0.068, 6.0);
    r.beh.onBallReleased(r.ball.pos);
    let shook = 0;
    let caught = false;
    for (let i = 0; i < 60 * 40 && !(caught && r.beh.state === 'IDLE_STOOP'); i++) {
      r.step(1);
      if (r.beh.carryingBall) caught = true;
      shook = Math.max(shook, r.cmd.headShakeWeight ?? 0);
    }
    assert.ok(caught, 'caught the ball');
    assert.ok(shook > 0.9, 'prey-shake');
    assert.equal(r.beh.state, 'IDLE_STOOP', 'home again');
  });
});
