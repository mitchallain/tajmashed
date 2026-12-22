# Yard Ball Fetch & Canine Gaits

Design reference for the interactive ball fetch and the skinned, walking/galloping dog. This
consolidates the original design spec, the implementation plan, and the decisions taken while
building and reviewing it (merged to `master` 2026-12-21).

## Intent

Click and hold the yard ball to lift it to a fixed height and drag it anywhere in the yard (with
a ground-projection guide); release it and the pup leaps off the stoop, chases and catches it,
tears around in random zoomies, drops it somewhere new, and runs back to sit.

Two qualities make it work:
1. **Organic randomness** – anticipation style, gait choice, speed bursts, zoomie paths, hops,
   drop spots and return cadence vary every round.
2. **Lifelike locomotion** – a quadruped gait/IK engine tuned to this dog's short-legged,
   long-backed corgi/terrier build, continuous across sit, stand, play bow, walk, trot, canter,
   rotary gallop and jumps, without losing the photo-matched scruffy coat or laptop performance.

**Non-goals:** physics engines, audio, the dog entering the shed, camera follow (the camera stays
user-controlled; OrbitControls only pauses while the ball is being dragged).

**Anti-goals (treat as bugs):** stiff-backed "wind-up toy" running, foot sliding or paws through
the steps, fur swimming / joint seams, a ball stuck in the shed / behind the fence / under the
steps, draw-call regressions or static T-pose shadows.

## Modules

| File | Role |
|------|------|
| `src/scene/yard.ts` | Surface heights, bounds, obstacle collision, shed/steps/liriope/door visibility-graph router, step approach, random visible-yard points |
| `src/scene/ball.ts` | `BallController` (`'free' \| 'dragging' \| 'carried'`), drag-plane projection, flick/tap handling, analytic bounce/roll physics, drop guide meshes |
| `src/scene/dogSkeleton.ts` | 25 body + 2 head/jaw bones, rest landmarks, analytic skin weights, FK + bone matrices, two-bone leg IK (`solveLeg`), sit / stand / play-bow poses, head landmarks (`EYE_CENTER`, `NOSE_CENTER`, `BALL_SOCKET`, `JAW_HINGE`) |
| `src/scene/dogGait.ts` | Gait oscillator (walk/trot/canter/rotary gallop), stance foot locking + swing arcs, jumps, tippy-taps, tail/ear/tag springs, jaw/pant |
| `src/scene/dogBehavior.ts` | Fetch AI state machine with injectable RNG; petting, pointer attention, fetching by itself |
| `src/scene/dog.ts` | Standing SDF dog → marching cubes, GPU-skinned skin / fur shells / tufts / harness, skinned `customDepthMaterial`, wiring behavior → gait → skeleton |
| `src/main.ts` | Pointer capture + OrbitControls handoff (ball drag, petting), dog ↔ ball ↔ doors frame sync, offer-spot picker, `?debug` harness |

Pure modules (`yard`, `ball`, `dogSkeleton`, `dogGait`, `dogBehavior`) import each other with
explicit `.ts` extensions so `node --test` runs them directly. Tests: `tests/*.test.ts`
(`nix develop --command npm test`, 50 tests across all suites).

## World facts (Y-up, metres)

- Lawn `y = 0`, brick apron `y = 0.045` (`x ∈ [-1.98, 2.75]`, `z ∈ [1.78, 2.52]`), lower step
  `y = 0.16`, top step `y = 0.30`. Ball radius `0.068`; drag lift above the surface
  `0.55 × camera height`, clamped to `[BALL_DRAG_MIN_LIFT = 0.45, BALL_DRAG_Y = 1.15]`.
- Drag / physics bounds `YARD_BOUNDS`: `x ∈ [-6.8, 7.6]`, `z ∈ [-4.6, 10.5]`. Zoomies and drops
  stay in `VISIBLE_YARD_BOUNDS` (`x ∈ [-5.0, 5.2]`, `z ∈ [2.7, 8.6]`) so they're visible from the
  front/quarter cameras.
- Homes: `STEP_POS` (top step, yaw −0.82) with doors closed, `ASIDE_POS` `(0.68, 0.045, 2.22)`
  (bricks right of the steps, yaw −1.27) with doors open.
- Open doors swing out 0.62π; their keep-outs are circles `r = 0.62` at `(hinge x, halfD + 0.42)`
  and they cover the front of the steps. While the doors move, collisions use the eased swing
  `a` (`shed.doorSwing`, `DoorState = boolean | number` in `yard.ts`): the circles grow from the
  hinges (`r = 0.62a`, centre `halfD + 0.42a`), so the dog and the ball are pushed aside over the
  swing instead of in one step. Planning (router, drop spots, drag clamps) still uses the
  requested open/closed state.
- `inDoorSweep(x, z, margin)`: the sector each leaf sweeps between closed and fully open.

## Ball

- **Grab:** decided in a window capture-phase `pointerdown` (so `controls.enabled = false` is set
  before OrbitControls sees the event); pointer capture on the canvas, `grab`/`grabbing` cursors.
- **Drag:** x/z follow the yard spot under the pointer (`projectRayToYard`: the first terrace,
  top step → low step → bricks → lawn, whose ball-centre plane the ray crosses above that
  terrace), plus the grab offset taken at `pointerdown` (≤ 0.5 m), clamped to the yard and pushed
  off obstacles. The ball floats `lift` above the surface (lower for low cameras, see World facts)
  and the drop-guide ring sits at the spot under the cursor. Picking the ball up therefore lifts
  it straight up (the old fixed 1.15 m plane moved it 2–5.5 m toward the low front camera), and
  the drag gain from the front camera is ~3–4× lower than with that plane. Shallow / upward rays
  fall back to a horizontal projection (never NaN or behind the camera).
- **Tap vs drag:** the ball only follows the pointer once the press moves ≥ `TAP_MAX_PX` (6 px) or
  lasts ≥ `TAP_MAX_SEC` (0.18 s). A tap therefore lifts and pops the ball (`vy = 2.2`, small random
  nudge) where it lies, and still starts a fetch.
- **Release:** flicked within the last 80 ms → keeps smoothed horizontal velocity (≤ 4.2 m/s);
  paused → drops straight down.
- **Cancel** (`pointercancel`, `lostpointercapture`, window `blur`): one idempotent handler
  restores controls, hides the guide, drops the ball, and sends the dog home (a lost pointer is
  not a throw).
- **Guide:** dashed vertical line + soft contact shadow + ring at the surface under the ball, plus
  a faint `depthTest: false` ghost ring so the spot reads through tall grass (+1 draw while
  dragging). All `noAO`, non-shadow-casting, non-raycastable.
- **Physics:** gravity 9.81; lawn restitution 0.48 / roll damping 3.2 s⁻¹, brick & steps 0.64 /
  1.1 s⁻¹; walls 0.6; rolling spin from velocity; step risers handled by height comparison so a
  ball can land on treads. Carried ball locks to the mouth socket.
- **Opening doors** push a ball out of the growing keep-outs and give it that push as velocity
  (≤ 1.5 m/s), so it rolls clear (largest one-frame move ~0.1 m; was up to 0.4 m).
- **Dog collision:** the dog's body is a `BallBlocker` (`dog.ballBlocker`, refreshed each frame):
  a vertical pill around the pelvis → neck bones (radius 0.085 m) from 0.2 m below the body to
  0.09 m above it, moving with the body's measured velocity. The free ball is pushed out of it
  and bounces off with restitution 0.35 plus the dog's velocity (≤ 4.5 m/s), so a running dog
  nudges a resting ball ahead and a jumping dog passes over it. The head is left out so a ball
  dropped from the mouth isn't kicked; catches happen before the body reaches the ball.
- **Picking:** when the dog's hit box is hit first, a ball hit ≤ 0.3 m behind it still wins
  (`hitInteractive` in `main.ts`), so a ball lying right beside the dog can be grabbed.
- **Impacts:** `BallPhysics.onImpact(speed, surface)` fires on each ground bounce (the surface
  kind), riser / wall / fence hit (`'wall'`, closing speed > 0.2 m/s) and dog hit (`'dog'`,
  > 0.3 m/s). `BallController.onImpact` adds the position; `main.ts` feeds it to the soundscape.

## Dog rig

- Standing rest pose (withers ~0.245 m), separated limbs for clean armpits/groin. 25 body bones:
  pelvis, lumbar, thorax, neck, head anchor, tail0–3, four 4-bone legs; head + jaw as a 2-bone
  skinned head mesh. Tail and harness straps are folded into single skinned draws.
- Analytic 4-weight skinning from bone capsules with region affinity (legs never pull across,
  harness only thorax + neck, tufts weighted at their root).
- Skinning is injected into skin, fur-shell, tuft, harness and depth materials. **`vFurRest` stays
  the unskinned rest position** so the Worley fur pattern never swims. Every skinned caster has a
  skinned `customDepthMaterial`. GTAO's normal pre-pass draws the scene with one override
  material that can't skin (it drew a rest-pose ghost), so the skin and harness meshes carry a
  skinned `MeshNormalMaterial` as `userData.aoMaterial` (`allowOverride = false`); `quality.ts`
  swaps it in around GTAO's `_overrideVisibility` / `_restoreVisibility`. Leaving them out of the
  pre-pass (`noAO`, as before) let the AO of whatever is behind the dog show through it. Fur
  shells and tufts stay `noAO`.
- Coat markings are baked by carrying each standing vertex through the sit-pose skinning into the
  original seated bake, so the page-load sit matches the photo-tuned coat exactly.
- **Ball carry:** `BALL_SOCKET = (0, -0.026, 0.132)` head-local with the jaw at `JAW_CARRY = 0.6`
  rad. The ball (much bigger than the gape) sits ahead of the muzzle, the nose resting on it, both
  jaws gripping its rear, its top below the eyes (unit-tested in `dogSkeleton.test.ts`).

## Gait engine

Speed regimes (`REGIMES` in `dogGait.ts`, interpolated continuously):

| Gait | m/s | Stride Hz | Footfalls (LH, LF, RH, RF) | Duty β (table) |
|------|-----|-----------|----------------------------|----------------|
| Walk | 0.15–0.85 | 1.7–2.3 | 0, .25, .5, .75 (4-beat lateral) | 0.68 → 0.56 |
| Trot | 0.85–2.15 | 2.3–3.3 | 0, .5, .5, 0 (diagonal) | 0.54 → 0.38 |
| Canter | 2.15–3.05 | 3.3–3.9 | right lead 0, .28, .28, .58 | 0.38 → 0.30 |
| Rotary gallop | 3.05–4.70 | 3.9–4.8 | right lead 0, .62, .14, .48 | 0.30 → 0.21 |

- Inside-lead switching on curves; ±4% per-stride jitter.
- **Effective duty factor = min(β, stance sweep · f / v)** with stance sweeps fore 0.19 m / hind
  0.165 m: the table's speeds imply ~0.28 m sweeps for 0.19 m legs, which would force foot
  sliding. Consequence: canter/gallop show more airborne time than the table. Measured stance slip:
  0 at walk/trot, ≤ 0.025 m canter/gallop.
- Gait regime comes from the commanded speed; landing prediction from measured root velocity.
- Stance feet are locked in world space; swings follow asymmetric arcs; landing targets are
  clamped to leg reach; pastern/metatarsus pendulum rotation; bounce lowest at mid-stance.
- Stopping (speed < 0.12 m/s): planted paws stay put; a paw caught mid-swing finishes its step
  on a timer (same arc, lift and carpal fold, toward its predicted landing) instead of planting
  in one frame. Idle re-centring steps share that time-based swing (a diagonal pair may step
  together); if the dog sets off again mid-step, the step continues as a stride swing from where
  the paw is. A planted paw stretched past its reach steps out instead of being dragged.
- **Turning on the spot steps:** the stride cycle, `moving` and the duty factor are driven by
  `stepSpeed = max(speed, |yaw rate| × TURN_STEP_RADIUS 0.3 m)`, and landing prediction leads the
  yaw by half a stance, so a pivot is walked round instead of dragging planted paws.
- **Poses (sit / play bow):** `gait.poseWeight` reports how folded the body is. While posed and
  standing, paws are not slip-clamped; they glide toward their posed spots at most
  `POSE_GLIDE_SPEED` (0.3 m/s) with a small lift arc, and a paw finishing a step lands on its
  posed spot. Tippy-tap lifts are applied after the pose blend and never written back to the
  planted paws (writing them back ratcheted the body upward, ~20 cm).
- **Jumps:** hind push-off ends at u = 0.25; airborne paws ease out from where each left the
  ground (`jumpLiftU`); paws that were mid-step when the jump began stay up (`jumpFromAir`);
  reach and tuck settle by touchdown (u = 0.84) and paws stay where they touch down (no skid back
  along the model frame).
- Ballistic jumps from exact `from → to` targets (stoop leaps, step hops, pounces). Springs are
  sub-stepped (≤ 16 ms) and NaN-guarded; everything stays finite at `dt = 0.05` with 180° turns.
- **Petting inputs** (optional `GaitCommand` fields): `petWeight` sweeps the ears back (+0.5 rad
  on the ear spring), `headTilt` rolls the head toward the hand, and `kickWeight` / `kickSide`
  drive the scratch reflex: one hind paw lifts ~5 cm and paddles forward at 7 Hz. Like the tippy
  taps it rides on top of the posed / planted paw and is never written back. `dog.ts` squints the
  eyes with `petWeight` (the eyes are flattened in their sockets; the same trick blinks them every
  2–7 s).
- **Footfall events:** `dog.onFootfall(pos, hind, speed)` fires when a paw's `groundedFeet` flag
  goes false → true (not in debug poses), `dog.onLand(pos)` when a hop ends.

## Fetch behavior (`dogBehavior.ts`)

```
IDLE_STOOP ─grab→ ANTICIPATING ─release→ LEAP_OFF_STOOP → CHASING ─catch→ ZOOMIES (2.5–6.5 s)
     ▲                                                                       │
     └──────────── RETURNING ◄──────────── DROP_BALL ◄───────────────────────┘

IDLE_STOOP ─left alone 40 s→ [LEAP_OFF_STOOP →] CHASING ─catch→ DROP_BALL (offer spot) → BEGGING
     ▲                                                                                  │
     └───────────────────── RETURNING (slow amble) ◄── 18–28 s, or ball > 2 m away ─────┘
```

- Grabbing a free ball during IDLE, CHASING or RETURNING goes straight to ANTICIPATING; a release
  mid-jump is deferred until touchdown.
- **Turning and getting up:** `turnToward` is acceleration-limited (`YAW_ACCEL` 30 rad/s²,
  decelerating into the target heading). `update(..., poseWeight)` (7th argument, from
  `gait.poseWeight`) sets `mobility = 1 − smoothstep(0.03, 0.3, poseWeight)`, which scales turning
  and speed, so a sitting or bowing pup gets up before it moves (forced to 1 in flight). The idle
  sit has hysteresis: it sits once within 0.04 rad of the resting heading and gets up past 0.35.
- **ANTICIPATING:** per-grab personality (tippy-taps, play bow, bouncy weight shifts, hop down to
  the lower step); trots toward a far-away ball's shadow but keeps ~2.6 m off. Bows and taps
  happen only once stopped and facing the ball (`posing`: starts at heading error < 0.12 with
  turn rate < 0.15, holds until error > 0.9 or speed > 0.3); the zoomies bow tease and the idle
  happy bow are gated on heading the same way.
- **CHASING:** lead-predicts a rolling ball; catch when the mouth point (0.24 m ahead, 0.26 m up)
  is within 0.28 m and the ball is < 0.42 m above the ground under the dog. Mini-pounces at a
  still-bouncing ball.
  - *Ball resting on a step tread:* the steps block a ground-level reach, so the dog runs to a
    clear approach (front of the steps; the doorway gap `(door.centerX, halfD + 1.32)` when the
    doors are open, so the hop passes between the open leaves), hops onto the treads at a perch one
    mouth-length from the ball, catches it, and hops down before the zoomies.
  - *Unreachable ball:* after 10 s a near-miss (< 0.6 m) counts as a catch; after 12 s the dog
    gives up and goes home (grab the ball again to restart).
- **ZOOMIES:** arc sprints, jukes, proud trots, joy hops, play-bow teases; clicking the dog adds a
  hop / speed burst.
- **DROP_BALL:** random visible-yard spot ≥ 1.5 m from the steps; slows, dips head, releases.
- **RETURNING:** gallop or bouncy trot home. With the doors closed it steers to `CLIMB_FROM` on
  the bricks off the steps' right end, hops diagonally onto the low step (`CLIMB_MID`), pauses
  0.14 s, hops up to `STEP_POS` (landing heading ≈ −2.2), steps round on the spot to the resting
  heading −0.82, then sits. In flight the behaviour only turns after take-off (24 % of the hop).
- **Doors opening while the pup is in a leaf's way** (e.g. sitting on the top step, under the
  right leaf): `main.ts` holds the doors (`doorOpenWait`) until `dog.inDoorSweep()` is false for
  the pelvis, neck and head bones (0.16 m margin), or 1.2 s at most. The step-aside hop to
  `ASIDE_POS` is brisk (turn 9 rad/s, ≤ 0.3 s, 0.42 s hop), so the doors start ~0.4–0.5 s after
  the click and the leaf never passes through the pup. `ASIDE_POS` lies behind the open right
  leaf, outside its sweep.
- **Petting** (`setPetting({ hand, onHead, rub })` every frame while stroking, `null` to end):
  only at rest (`canPet`: IDLE_STOOP or BEGGING, not mid-hop, not carrying). `petWeight` eases in
  (4 s⁻¹) and out (2.5 s⁻¹); the pup keeps its sit, gazes up at the camera, pants (≥ 0.5 · petW)
  and wags at excitement 0.65. Brisk body rubbing (`rub > 0.35`, not on the head) for 1.1 s sets
  off the scratch reflex on the hand's side; head scratches never kick. A stroke longer than
  1.2 s ends in a short happy wiggle. In `main.ts` a press on the resting pup disables orbiting;
  held 0.18 s or moved ≥ 6 px it becomes a stroke (rub = pointer speed / 700 px/s, smoothed), a
  quick tap stays a click (`triggerHappy`). "On the head" = the pointer ray passes within 0.11 m
  of `getHeadPosition()`.
- **Attention:** `setAttention(point)` (the pointer moving within 0.8 m of the head, hover only)
  makes the idle / begging pup watch that point for 2.2 s.
- **Fetching by itself** (opt-in: `createDogBehavior(rng, { selfFetchAfter, offerSpot })`; `dog.ts`
  passes 40 s and `dog.setOfferSpotProvider`). Time at rest without interaction (petting,
  clicks, grabs and attention reset it) past `selfFetchAfter` sends the pup after a still, free
  ball that isn't on the steps, at a trot (eagerness 0.42), if `offerSpot()` returns a spot more
  than 1.2 m from the ball; otherwise it looks again 16 s later. On the catch it carries the ball
  to the offer spot (re-picked at the catch), turns to face the camera, drops it so it rolls
  toward the viewer, then BEGGING: sits facing the camera, glances between you and the ball,
  tippy-taps or bows every 4–8 s. A grab starts a normal round; ignored for 18–28 s (or the ball
  ends up > 2 m away) it ambles home. `main.ts` picks the spot: the nearest lawn / brick-apron
  point that shows in the lower middle of the frame (NDC y −0.66 … −0.22, |x| ≤ 0.6), clear of
  obstacles, off the steps, 1.4–10 m from the camera; none from inside / behind the shed, above
  7 m, in photo mode or in attract mode. From the close pup camera there is no such spot.
- Routing: `nextWaypointAroundShed` is a visibility graph over padded corners of the shed, steps,
  liriope bed and (doors open) door zone; endpoints inside a padded margin are tested against the
  bare obstacle (250-seed fuzz: no stuck dogs).

## Debug & verification

- `?debug` exposes `window.__tj` (`renderer, scene, camera, controls, quality, dog, environment, shed`,
  `getSettings()`, `attract`, `photo`, `sound`, `fireflies`, `setCycling(on)`, `setTimeOfDay(t)`,
  `pickOfferSpot()`; `dog.lastCommand` shows the gait command, incl. the petting fields)
  and `window.__tj.fetch`: `getState()`, `dropBallAt(x, z)`, `startDrag(x, z)`, `moveDrag(x, z)`,
  `release()`, `setDebugPose(pose, speed?, phase?)` (`sit|stand|playBow|walk|trot|canter|gallop|jump`),
  `getDrawCalls()`.
- Budgets measured on RTX/ANGLE at quality=high: 412 draws idle, ≤ 422 while dragging (≤ 460
  budget); full fetch cycle 9–12 s; clean console.
- Local-only tooling (git-ignored): `doglab.html` dog-only lab (see `HANDOFF.md`).

## Known limitations / follow-ups

- While dragging, the ball floats above the cursor (the cursor marks the drop spot); from the
  front camera that is ~100–150 px.
- The door keep-outs are circles, not the leaves: a ball (or dog) is pushed by an expanding
  circle rather than touched by the leaf itself, and nothing is pushed while the doors close.
  The leaves swing fast (most of the way in ~0.3 s), so a ball in the way can move ~0.1 m in a
  frame.
- Doors wait for the pup only when opening; closing doesn't check (the pup heads for the step
  and arrives after the leaves have closed).
- Only the dog's body blocks the ball (no legs / head / tail colliders).
- The skinned AO pre-pass materials compile two extra programs on the first frame (like GTAO's
  own normal programs).
- The 2016 MacBook Pro experience is unmeasured. Rig + AI CPU cost (`dog.update`, target
  < 0.4 ms/frame) measured 0.14–0.17 ms/frame on the RTX/ANGLE box at quality=high.
