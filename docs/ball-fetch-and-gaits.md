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
| `src/scene/dogBehavior.ts` | Fetch AI state machine with injectable RNG; petting, pointer attention, fetching by itself, idle activities (strolls, naps, zoomies, leaf chases, snowflake play & shake-off), sheltering and shaking off in the rain |
| `src/scene/blowingLeaves.ts` | Dead oak leaves and loose camellia petals that the pup may chase and pounce on |
| `src/scene/trample.ts` | Interactive grass and snow footprints: a top-down field of where the lawn is pressed flat or snow is dented, read by the grass and snow shaders |
| `src/scene/santaHat.ts` | Christmas-mode Santa hat mounted on `dog.headAttachment` with a damped-pendulum floppy tip |
| `src/scene/dog.ts` | Standing SDF dog → marching cubes, GPU-skinned skin / fur shells / tufts / harness, skinned `customDepthMaterial`, wiring behavior → gait → skeleton |
| `src/audio/vocalClips.ts` | The pup's recorded voice (CC0 barks, yawn, growl in the `tuck-vocals.mp3` sprite, see `src/audio/CREDITS.md`) and how each play varies (`barkPlay` / `yawnPlay` / `growlPlay`), played by `soundscape.ts` |
| `src/main.ts` | Pointer capture + OrbitControls handoff (ball drag, petting), dog ↔ ball ↔ doors ↔ leaf frame sync, offer-spot and nap-spot pickers, grass/snow stamping, `?debug` harness |

Pure modules (`yard`, `ball`, `dogSkeleton`, `dogGait`, `dogBehavior`) import each other with
explicit `.ts` extensions so `node --test` runs them directly. Tests: `tests/*.test.ts`
(`nix develop --command npm test`, 77 tests across all suites; the expressions are in
`tests/dogExpressions.test.ts`).

## World facts (Y-up, metres)

- Lawn `y = 0`, brick apron `y = 0.045` (`x ∈ [-1.98, 2.75]`, `z ∈ [1.78, 2.52]`), lower step
  `y = 0.16`, top step `y = 0.30`. Ball radius `0.068`; drag lift above the surface
  `0.55 × camera height`, clamped to `[BALL_DRAG_MIN_LIFT = 0.45, BALL_DRAG_Y = 1.15]`.
- Drag / physics bounds `YARD_BOUNDS`: `x ∈ [-6.8, 7.6]`, `z ∈ [-4.6, 10.5]`. Dog-only bounds
  `DOG_YARD_BOUNDS` (`x ∈ [-6.8, 11.36]`, `z ∈ [-6.26, 10.5]`) reach ~0.35 m off the back
  (`z = -6.4`) and right (`x = 11.5`) cedar fence runs while leaving ball physics unchanged; the
  hero pecan's twin trunks (bridged as one obstacle) and the right tree at `(8.4, -4.2)` are
  blocked in collision and `routerObstacles`. Zoomies and drops stay in `VISIBLE_YARD_BOUNDS`
  (`x ∈ [-5.0, 5.2]`, `z ∈ [2.7, 8.6]`) so they're visible from the front/quarter cameras.
- Homes: `STEP_POS` (top step, yaw −0.82) with doors closed, `ASIDE_POS` `(0.68, 0.045, 2.22)`
  (bricks right of the steps, yaw −1.27) with doors open.
- Open doors swing out 0.62π; their keep-outs are circles `r = 0.62` at `(hinge x, halfD + 0.42)`
  and they cover the front of the steps. While the doors move, collisions use the eased swing
  `a` (`shed.doorSwing`, `DoorState = boolean | number` in `yard.ts`): the circles grow from the
  hinges (`r = 0.62a`, centre `halfD + 0.42a`), so the dog and the ball are pushed aside over the
  swing instead of in one step. Planning (router, drop spots, drag clamps) still uses the
  requested open/closed state.
- `inDoorSweep(x, z, margin)`: the sector each leaf sweeps between closed and fully open.

### Indoor walk geometry (used only by the shed visit)

Keep the ball and normal outdoor steering on `getYardSurface` / `resolveYardCollision`: the shed
stays solid there. From the top tread, check each leg with `canWalkInShed(from, to, radius,
shed.doorSwing)` instead. It tests the entire segment including the endpoints. Use `STEP_POS` ↔
`DOOR_MAT` (centre, from `interiorLayout.ts`) ↔ clear floor, turning on the mat rather than
cutting a corner across a jamb. Only a **fully open** swing permits the crossing; the leaves then
flare out beyond the jambs. There's no tread under the left half of the opening. Walls and low
furniture use conservative box clearances; the bed is an obstacle, not a nap target.

`getShedSurface(x, z)` samples footing only, **not** clearance: tread 0.300 m, sill 0.344 m
(including its 15 mm overlap with the tread), plank floor 0.342 m, mat 0.354 m, `null` off this
footprint. The heights and furniture positions are shared with the meshes via `interiorLayout.ts`.

Paw sounds use `getPawSurface(x, z, shed.doorSwing)` for both pad contacts and hop landings.
The projecting sill wins over the tread only at full swing. The sill has a short bright tap,
the click-vinyl a lower hollow knock and claw ticks, the woven mat a soft scuff. All use the
usual position-based room acoustics; the roof keeps the contacts dry even in rain or snow.
Listened to on a live shed visit (user, session 53): good.

`gait.setShedFooting(true)` lets the paws land on that footing (off by default,
when the gait is unchanged; `dog.ts` turns it on during a shed visit). `placePawInShed` keeps each landing spot out of the
walls, on the tread and clear of the sill's riser. A paw commits to its spot at 35 % of the swing,
rises early to step up and drops late to step down, so it neither clips the lip nor changes level
at the last moment; the body's height eases over the 44 mm. **Cross at about 0.3 m/s.** Faster, the
short legs run out of reach at the riser: at 0.45-0.6 m/s a trailing pad can lift 1.5-4 cm while
it still counts as planted. Turn it on only for a crossing `canWalkInShed` has cleared, with the
doors fully open. The root height still has to come from `getShedSurface`.

The **Pup** follow camera (`pupFollowCam.ts`) uses the actual leaf swing. At full swing, selecting
Pup while he's between the leaves or inside leaves the doors open. From the top step inward the
lens stays in the yard, beyond the leaves, looking through the opening. It projects the jambs
and leaf tips from Tuck onto the camera plane to limit an orbit, including a preset flight's
endpoint. The original offset returns when he comes out. This covers the mat and nearby floor;
not every spot around the corner inside the room is visible from outside.

Photo mode's **Portrait** (`G`, `pupPortrait.ts`) can instead cut to a shot inside. For a subject
on the mat, on clear floor or making the fully open crossing, it checks both the head and body.
Inside, the sightlines use `canWalkInShed` up to the sill. Past it they can pass between the
flared leaves even where there's no tread. Closed or moving doors keep the shot inside. The
planner prefers the usual 28° lens but can go wider to fit a profile between walls on a tall
screen. These shots have been checked with staged positions, not a live crossing.

### Shed visit (`SHED_VISIT`)

Needs the doors fully open. He goes by himself when the idle activities are on (or by hand:
`startActivity('shed')`, from rest):

- Dry: one of the idle choices (weight 1.2 against 3 for a stroll), 14-24 s, longer lying down or napping.
- Rain: 2.5 s after coming to rest, and at the end of any walk home (`headIn`, set in `beginReturn`),
  so also straight after a fetch, without the shake and sit beside the steps. Stays 70-120 s and sleeps
  (`visitSleepAfter`), then a short outing (`startIdleActivity(ball, true)`), and in again.
- Snow: after a fetch, after half his other outings, and a likelier idle choice; stays 45-95 s.
- The weather turning while he's inside lengthens or shortens the stay (`weatherTurned`). A walk to the
  steps that fails sets `shedWait`, 20 s before he tries again.
- Coats dry in 60 s inside against 180 s under the eaves (`wetCoat.ts`), snow melts in 50 s against 150 s.

Phases: `go` (round to the gap between the leaves) → `climb` / `up` (hop to the low step, then the
top one) → `face` → [`peek` →] `in` (straight to `DOOR_MAT` at 0.3 m/s) → `rest` (sits looking out, can be petted)
→ `turn` → [`peekOut` →] `out` → `off` (hops down between the leaves). `shedFooting` is on from `face` to `out`;
the hops land on the yard's ground, so it's off for them.

- `peek` / `peekOut` (doorframe peeking, `startActivity('peek')`): when the doors first open from
  shut on a dry day (with idle activities on), 1.4 s after settling he climbs up, leans in at the
  doorframe (`stalkWeight` ~0.36, `earPerk` 1), looks left then right round the jamb with a head
  tilt, sniffs, and either walks in or hops back off. Dry-day idle visits also peek ~40 % of the
  time. Before an unhurried exit into rain or snow he pauses just inside the sill (`peekOut`) to
  check both ways first. Any interruption (`visitLeave` / `visitRush` / `visitClose`) breaks either
  peek off at once.
- `shake`: in with a coat wetter than `WET_SHAKE` (rain or snow), he shakes once on the mat before sitting.
- Lying down: on ~60 % of visits, after 5-8 s undisturbed, and those visits last 16 s longer. The sit is
  released as fast as the gait eases the lie in, so he goes straight down without half standing.
- `leap`: a ball or a whistle (`visitRush`) makes him spring from the mat to the top step instead of
  walking `out`. After a thrown ball in ~1.5 s, sitting or lying. Closing doors and an ordinary end still walk.

From the first hop until he's back down nothing else may move him: the yard's shed is solid and its
collision would throw him out through the wall. A ball picked up or thrown, a whistle or closing doors
only bring him out (he turns on the mat, never on the sill), then take effect. `holdsDoors` tells
`main.ts` to keep the leaves open meanwhile.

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

- Standing rest pose (withers ~0.245 m), separated limbs for clean armpits/groin. 27 body bones:
  pelvis, lumbar, thorax, neck, head anchor, tail0–3, four 4-bone legs, two shoulder blades (ids 25–26,
  parents of the fore limbs, so `UPDATE_ORDER` visits them before the legs); head + jaw as a 2-bone
  skinned head mesh. Tail and harness straps are folded into single skinned draws.
- Analytic 4-weight skinning from bone capsules with region affinity (legs never pull across,
  tufts weighted at their root). The thigh and shoulder muscle over the trunk moves with the femur /
  scapula + humerus (`thighZone`, `shoulderZone`). `mask: 'harness'` is the coat's own weighting minus
  the free legs, so straps never sink into a moving shoulder; `mask: 'coat'` leaves the sliding muscle
  out and is what the saddle markings and strap layout are baked with.
- **Limbs:** the point of the shoulder sits forward, the elbow back under the withers, the forearm
  vertical; stifle forward, hock back, metatarsus upright. `aimScapula` turns the blade with its paw
  (60 % of the limb's swing, −0.5…+0.36 rad; it gives some back at full forward reach so the paw stays
  down), and `hindDistalDir` treats thigh + metatarsus as one rigid link, so stifle and hock fold together.
- Skinning is injected into skin, fur-shell, tuft, harness and depth materials. **`vFurRest` stays
  the unskinned rest position** so the Worley fur pattern never swims. Every skinned caster has a
  skinned `customDepthMaterial`. GTAO's normal pre-pass draws the scene with one override
  material that can't skin (it drew a rest-pose ghost), so the skin and harness meshes carry a
  skinned `MeshNormalMaterial` as `userData.aoMaterial` (`allowOverride = false`); `quality.ts`
  swaps it in around GTAO's `_overrideVisibility` / `_restoreVisibility`. Leaving them out of the
  pre-pass (`noAO`, as before) let the AO of whatever is behind the dog show through it. Fur
  shells, guard hairs and tufts stay `noAO`: they write opaque RGB but zero alpha per covered
  sample. The resolved scene alpha masks the GTAO blend so door trim and bare ears don't show
  through the coat. The output pass restores opaque alpha.
- Coat markings are baked by carrying each standing vertex through the sit-pose skinning into the
  original seated bake, so the page-load sit matches the photo-tuned coat exactly.
- Coat shading (fur shells): strands sit in **locks**, cells stretched ~3× along each part's
  dominant comb direction (`BODY_FUR_FLOW` / `HEAD_FUR_FLOW` / `EAR_FUR_FLOW`, a constant
  linear map, so the comb's noise can't distort it). Each strand takes the colour of the lock its
  root falls in (jittered, so lock edges are ragged): black to charcoal per lock, and a
  `furGrizzle`-weighted share of locks fading to taupe / silver toward the tips (faint grey
  ticking on white). No per-strand binary grizzle (it read as static). Dark fur, shells and
  hair cards alike, gets a Kajiya-Kay strand highlight: `RE_Direct` is wrapped
  (`FUR_SHEEN_GLSL`), so it is shadowed and masked like the rest of the direct light; it is
  skipped on white fur, where it barely shows (≈ +0.1 ms at `cam=pup` High).
- In close views on Medium and up, tapered guard hairs grow over a shorter shell undercoat.
  `dogHair.ts` samples the rest mesh by area, skipping bare patches. Each ribbon follows its
  root's skinning and comb; distance LOD thins the same seeded set rather than resampling.
- Hair cards use a feathery multi-lock texture with an alpha boost per mip level (distant cards
  keep their wisps under the alpha test). Scruff cards lie close to the coat (`lift`), thin out on
  the legs and belly (`lowDamp`), and no card may pass within `STRAP_CLEARANCE` of a harness
  strap.
- Mouth: the head SDF's mouth slit is open geometry. The bake colours a black lip band for the
  first ~6 mm inside the lips, then teeth at the front and gums / palate, and flags the interior
  with a **negative `furLength`**; the head skin material darkens it by `uMouthShut` (from the jaw
  angle), so the closed mouth shows only a dark lip line and the pink appears as the jaw opens.
- **Ball carry:** `BALL_SOCKET = (0, -0.026, 0.132)` head-local with the jaw at `JAW_CARRY = 0.6`
  rad. The ball (much bigger than the gape) sits ahead of the muzzle, the nose resting on it, both
  jaws gripping its rear, its top below the eyes (unit-tested in `dogSkeleton.test.ts`).

## Gait engine

Speed regimes (`REGIMES` in `dogGait.ts`, interpolated continuously):

| Gait | m/s | Stride Hz | Footfalls (LH, LF, RH, RF) | Duty β (table) |
|------|-----|-----------|----------------------------|----------------|
| Walk | 0.15–0.85 | 1.7–2.5 | 0, .25, .5, .75 (4-beat lateral) | 0.68 → 0.57 |
| Trot | 0.85–2.15 | 2.5–3.6 | 0, .5, .5, 0 (diagonal) | 0.55 → 0.40 |
| Canter | 2.15–3.05 | 3.6–4.0 | right lead 0, .28, .28, .58 | 0.40 → 0.31 |
| Rotary gallop | 3.05–4.70 | 4.0–4.8 | right lead 0, .62, .14, .48 | 0.31 → 0.22 |

- Inside-lead switching on curves; ±4% per-stride jitter.
- **Effective duty factor = min(β, stance sweep · f / v)** with stance sweeps of
  0.195 m: the table's speeds imply ~0.28 m sweeps for 0.19 m legs, which would force foot
  sliding. Consequence: canter/gallop show more airborne time than the table. Hind stride spots
  sit 2 cm (fore: 0.8 cm) behind the standing spots, so the hind paws push off well behind the hip. A trailing
  planted paw lifts when it leaves the leg's reach **or** reaches the slip clamp's radius (fore
  0.12 m / hind 0.13 m from its stride spot): otherwise a paw that is the only one down (gallop)
  was dragged by the clamp. Measured slip (`/tmp/tjsim/fetchslide.ts`, 8 seeds of fetches):
  p99 2.8 mm, worst 3.0 cm (it was 7.1 mm / 6.0 cm).
- **Torso:** lumbar flexion follows `flex = cos(2π(phase − 0.94))` (gathered at 0.94, extended at
  0.44) scaled by the regime's spine amplitude: the pelvis tucks (−0.65 · A), the loin rounds
  (+0.95 · A) and rises (4 cm · A), the trunk shortens gathered / lengthens extended (lumbar and
  thorax slide 2.2 / 1.2 cm · A), extension 0.75 × flexion. The gallop also pitches the whole
  body ±0.055 rad (`GALLOP_BODY_PITCH`: nose up off the hind push-off, down over the fore stance).
  At walk and trot the body shifts ≤ 9 mm toward the supporting paws (`WEIGHT_SHIFT_X`, the sum of
  each paw's pull toward its side around mid-stance: walk only in practice, the trot's diagonal
  pairs cancel).
- **Girdles:** hips and shoulders each yaw toward their reaching leg (`GIRDLE_YAW_*`) and ride high on
  the stance side (`GIRDLE_ROLL_*`); the loin takes up the difference, so a walk ripples along the
  back and a trot bends it from side to side. Walking, each end also vaults over its supporting leg
  in turn (`VAULT`, 3 mm) from a carriage 6 mm lower than standing (`WALK_DIP`): **the short fore leg
  has ~1.3 cm of reach to spare**, so more vault or blade lift pulls it taut and cuts the stance short.
  Turning curves the whole spine along the arc (`TURN_CURVE`), and standing about, his weight drifts
  from hip to hip.
- **Head carriage:** walking and trotting the neck comes 0.26–0.3 rad forward off its standing carriage
  (`NECK_WALK`, `NECK_TROT`) with the head held level, then further into the gallop. It dips
  twice a stride with fore stance at a walk, but in suspension at a trot to absorb the larger
  bounce. At canter / gallop the neck reaches out with the extended suspension (`neckNod`).
  The head counter-pitches to steady the gaze.
- **Momentum lean:** forward acceleration along the heading (from the measured root velocity,
  smoothed, ignored in jumps and 0.35 s after one) pitches the body 0.014 rad per m/s²: up to
  0.09 nose-down launching (haunches crouch 8 mm, neck reaches), up to 0.1 nose-up braking,
  pivoting about the withers (the haunches drop, the chest stays over the bracing fore legs; a
  pivot about the pelvis lifted the shoulders out of the fore legs' reach). Off while posed.
- **Fore swing:** the carpus folds quickly after lift-off, holds, and opens out by 82 % of the
  swing. Short steps use less fold (56 % at 0.45 m/s to full at 1.5 m/s) so the toes clear the
  ground. At a trot and faster the paw reaches up to 2.2 cm past its landing spot in late swing and is drawn
  back onto it as it comes down (swing-leg retraction, `foreReach`).
- **Debug treadmill** (`setDebugPose` gaits) runs on flat ground: the terrain pitch used to sample
  the yard under the swinging paws wherever the pup stood (the stoop's step edge pitched the
  `doglab.html` phase strips).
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
- **Ordinary jumps:** hind push-off ends at u = 0.25; airborne paws ease out from where each left the
  ground (`jumpLiftU`); paws that were mid-step when the jump began stay up (`jumpFromAir`);
  reach and tuck settle by touchdown (u = 0.84) and paws stay where they touch down (no skid back
  along the model frame).
- **Return climb** (`JumpSpec.stairYaw`): two short bounds with separate world-space paw arcs.
  A forepaw already in swing reaches straight for the tread; planted forepaws lift at u = 0.13.
  The last stride flows into the crouch, with the hind paws gathering under the hips and pushing
  off at 0.28. The chest rises first, then dips to catch the next tread (fore contacts 0.72 / 0.735,
  hind 0.86 / 0.875). The hind paws land 4 cm forward of neutral so both pads fit on the tread.
  The landing crouch carries into the next push. During the turn into the sit, predicted and
  idle steps stay inside the upper tread's depth rather than reaching off the edge.
  `tests/dogBehavior.test.ts` checks the actual IK pads and toe tips, footfall sequence and turn.
- Other jumps use ballistic arcs between exact `from → to` targets (stoop leaps, pounces). Springs are
  sub-stepped (≤ 16 ms) and NaN-guarded; everything stays finite at `dt = 0.05` with 180° turns.
- **Tail:** a travelling wave down `TAIL0`–`TAIL3` (springs 5 + 0.8 i Hz, damping 0.5). The wag
  rate is `lerp(WAG_HZ_CALM 1.25, WAG_HZ_EXCITED 3.8, excitement)` Hz (×0.65 galloping), eased,
  and its **phase is accumulated** (`wagPhase`): `sin(time × rate)` jumped the phase by
  `time × Δrate` whenever the excitement moved, so a wag that should have been 1–4 Hz buzzed at
  8–14 Hz once the page had run a while (`tests/dogGait.test.ts`). Amplitude 0.14–0.5 rad. The base
  pitch rises with excitement (less in the play bow, whose high rump already lifts it) and the
  later segments curl up (`curl`, 0.05–0.2 rad each, less at speed), so the tail is carried in a
  sickle arc rather than as a stick. At excitement > 0.55 the whole rump wiggles with the wag
  (`WIGGLE_YAW` 0.075 / `WIGGLE_ROLL` 0.04 rad on the pelvis, mostly taken back by the loin;
  less sitting, none lying or moving).
- **Petting inputs** (optional `GaitCommand` fields): `petWeight` sweeps the ears back (+0.5 rad
  on the ear spring), `headTilt` rolls the head toward the hand, and `kickWeight` / `kickSide`
  drive the scratch reflex: one hind paw lifts ~5 cm and paddles forward at 7 Hz. Like the tippy
  taps it rides on top of the posed / planted paw and is never written back. `dog.ts` squints the
  eyes with `petWeight` (the eyes are flattened in their sockets; the same trick blinks them every
  2–7 s).
- **Lying, sleeping, sniffing** (optional `GaitCommand` fields):
  - `lieWeight` blends in a third pose, `createLiePose()` (sphinx: belly down, elbows down with
    the forearms flat, the fore paws a little uneven and toed out, hind legs folded beside the
    flanks, tail along the ground curled round toward the left hind foot), next to the sit
    and the play bow. It eases in slowly (2.4 s⁻¹) and out quickly (4.5 s⁻¹); `poseWeight` is
    `max(sit, bow, lie)`, so a lying pup gets up before it moves. Paws shuffle onto the lying spots
    like onto the sit's.
  - `sleepWeight` (only while lying): chest tipped 0.12, neck +0.95 and head +0.38 rad so the chin
    rests on the fore paws, head rolled a little, ears relaxed, no wag, slower and deeper breaths.
    `dog.ts` closes the eyes with it (they droop shut over ~1 s, open fast).
  - `sniffWeight` (standing or ambling): the rig's neck is short, so the chest dips 0.28 rad and the
    base of the neck slides 7 cm down / 4.2 cm forward (the cervical spine stretching) before the
    neck (+1.15) and head (−0.2) bring the nose to ~5 cm off the ground just ahead of the fore
    paws. `sniffing` adds quick 5.5 Hz nose bobs.
  - `lungeWeight` (standing or on the run; eases in at 16 s⁻¹, out at 9 s⁻¹): the chest dives
    0.55 rad, the body dips 2.2 cm and the base of the neck slides 4 cm down / 8 cm forward; the neck
    pitches only +0.2 and the head tips back −0.25 against it, so the open mouth (not the nose)
    meets the ground ahead: the ball socket sits ~5 cm up, ~0.30 m ahead of the root at any speed
    (the gallop's neck carriage and the look-at's pitch fade out under it), just ahead of the
    chest's ball-blocker capsule.
  - Measured (`tests/dogGait.test.ts`): lying lowers the chest > 8 cm; asleep and sniffing the nose
    is < 8 cm off the ground. Debug poses `lie`, `sleep`, `sniff` (also in `doglab.html`).
- **Drinking, stretching, rolling** (optional `GaitCommand` fields):
  - `drinkWeight` + `lap` 0..1: chest dipped, nose ~8 cm up and 0.26 m ahead (over the bowl's rim), the
    head nodding and the tongue out with each lap.
  - `stretchFore` on top of the play bow (rump back, head low between long fore legs), then
    `stretchHind` standing (body forward over the planted paws, loin hollow, one hind leg trailing and then the other).
  - `rollWeight` / `rollSide` / `wriggleWeight`, only from the lie: the legs are posed in the unrolled body
    frame, then the finished skeleton is turned about its long axis at the pelvis. `poseWeight` includes it.
- **Ears hang:** past ±0.25 rad of head pitch they swing forward (head down) or trail (head up).
- **Shake-off** (optional `GaitCommand` field `shakeWeight` 0..1, standing still): rolls the spine
  about the body's long axis at 4.6 Hz (`SHAKE_HZ`) with a travelling phase lag from `HEAD_ANCHOR`
  (0.5 rad, lag 0) through `NECK` (0.26, 0.45), `THORAX` (0.3, 0.95), `LUMBAR` (0.2, 1.5) to
  `PELVIS` (0.1, 2.1) and out into the tail (lag 2.6 + 0.5 · i), crouching 1 cm over planted paws.
  The head's roll rate flings the ear springs sideways (`side * shakeRollRate * 2.2`). `shakeWeight`
  eases in fast (18 s⁻¹) and out (10 s⁻¹).
- **Expressions** (optional `GaitCommand` fields, all no-ops when absent or 0, tested bit-identical):
  - `barkWeight` / `barkIntensity`: the behaviour's ~0.2 s pulse. The jaw pops open to 0.4–0.56 rad
    **without** the jaw smoothing (so it is in time with the sound), the neck jerks up (0.13 rad)
    and its base thrusts 1.2 cm forward, the chest lifts 0.045 rad and pushes back 6 mm, the
    shoulders get an upward kick on the spring at the onset (the front-end bounce), the ears flare.
  - `scratchWeight` / `scratchSide`: seated ear-scratch. The hind paw on that side reaches
    19 cm up / 7 cm forward / 4.5 cm out from its posed spot and paddles at 5.5 Hz (on top of the
    posed spot, never written back; marked not grounded, so it gets a footfall when it comes down),
    while the neck pitches down 0.45, yaws 0.42 and rolls 0.45 toward it, the head tips the scratched
    ear down (roll 0.42) and bumps with each stroke, the chest curls toward it and the pelvis shifts
    off that haunch. The paw ends ~10 cm from the ear root (the leg can't reach further).
  - `airScentWeight` (nose up 0.3 + neck 0.22, with 5.5 Hz nose bobs while `sniffing`), `yawnWeight`
    (jaw 0.66 rad, head back 0.3; `dog.ts` screws the eyes shut and curls the tongue up),
    `stalkWeight` (body down 3 cm, chest 0.16 rad, neck base forward / low, tail low and still),
    `tailStill`, `headShakeWeight` (prey-shake: the head yaws ±0.42 rad at 7.2 Hz with the neck a
    beat behind and a roll; the shake's yaw feeds the ears' head-yaw-rate fling).
  - Ears: `earPerk` (forward), `earBack`, `earRelax` (wide), `earAsym` (+ perks the left ear, the
    right falls back: used in head tilts), `earFlickL/R` (a force pulse on one ear's springs).
  - `twitchWeight` / `twitchPart` (dreams): a paw jerks 1.2 cm up / 1.6 cm forward, an ear flicks,
    the tail flips, or all four paws paddle (3.2 Hz); eased at 30 s⁻¹ so a twitch cut short relaxes.
  - `headTilt` now clamps at ±0.5 rad (was ±0.4) for the curiosity tilt.
- **Footfall and activity events:** `dog.onFootfall(pos, hind, speed)` fires when a paw's
  `groundedFeet` flag goes false → true (not in debug poses), `dog.onLand(pos)` when a hop ends,
  `dog.onSniff(nose)` when a burst of sniffs starts, `dog.onLieDown(head)` when it lies down (a
  contented sigh), `dog.onSnap(mouth, caught)` when the jaws shut on a snowflake, and
  `dog.onShake(body)` when a shake-off begins. `dog.shakeAmount` exposes the current `shakeWeight`
  (used for snow spray particles).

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
- **Jump-snap & tug-of-war (`TUGGING`):** when the dragged ball is held close to Tuck on the ground
  (not on the steps, in the shed, in attract mode, or while paused), `ball.setTeaseDip` smoothly
  lowers the drag lift toward 0.36 m. Holding it within 0.85 m and slow for 0.75 s triggers either
  a playful jump-snap (`snap:crouch` → `snap:hop`, jaws open wide, `onSnap` clack at the apex,
  occasionally catching or latching into tug, rate-limited) or a direct tug grip (`TUGGING`,
  `ball.setTugging(true)`). During tug the ball stays in his mouth while the pointer still updates
  `ball.dragTarget`: he braces low (`stalkWeight` 0.72), shakes his head with play growls, and
  steps back gently (idle re-centring steps, no skating). Pulling hard away or waiting 2–4 s makes
  him let go back to normal dragging; releasing mid-tug lets him win the ball into celebratory
  zoomies. Quick taps, normal flicks and drag cancels stay clean and always re-enable OrbitControls.
- **CHASING:** lead-predicts a rolling ball. Mini-pounces at a still-bouncing ball.
  - *Lunge* (a ball on the ground: < 9 cm up, rolling < 2.2 m/s, not on the steps): once it is
    within ~26° of the heading and about a quarter second out (`0.52 + 0.22 × speed` m, 0.55–1.3 m),
    the pup commits: it turns hard at the ball, surges (9 m/s², target up to 3.2 m/s) and brakes hard
    (8 m/s²) so the mouth arrives still moving at ~0.6 m/s (the measured-acceleration lean makes
    that a nose-down drive and a haunches-down brake), with `lungeWeight` 1 and the jaws opening
    wide (0.2 → 0.58 rad). It catches the ball in a window around the diving mouth (`LUNGE_REACH`
    0.30 m ahead, +5 / −9 cm along the heading, ±7.5 cm across) once the head is down (or the chest
    is about to bump it), then holds the head down 0.12 s (`LUNGE_SCOOP`) and brings it up with the
    ball. A miss (rolled on, blocked, bounced, > 1 s) brings the head up and the chase goes on,
    with the plain catch below as the fallback. No RNG.
  - *Plain catch* (a bouncing ball, the steps, after a missed lunge, or a ball already under the
    chin): the mouth point (0.24 m ahead, 0.26 m up) within 0.28 m and the ball < 0.42 m above the
    ground under the dog.
  - The ball eases into the mouth socket from where it was caught (`syncCarriedTransform(…, dt)`,
    35 ms time constant) instead of jumping there. Measured over 24 static throws (node sim):
    lunge catches move the ball 1.5–9 cm into the socket (the plain catch: 29–39 cm).
  - *Ball resting on a step tread:* the steps block a ground-level reach, so the dog runs to a
    clear approach (front of the steps; the doorway gap `(door.centerX, halfD + 1.32)` when the
    doors are open, so the hop passes between the open leaves), hops onto the treads at a perch one
    mouth-length from the ball, catches it, and hops down before the zoomies.
  - *Unreachable ball:* after 10 s a near-miss (< 0.6 m) counts as a catch; after 12 s the dog
    gives up and goes home (grab the ball again to restart).
- **Running speed:** `steerTo` leaves walk and trot speeds alone. From 2.15 to 4.2 m/s it eases
  into a 20% reduction in requested speed. The 4.1 m/s ceiling includes eagerness and click
  bursts. The gait oscillator uses the resulting speed, so cadence slows with the run.
- **ZOOMIES:** arc sprints, jukes, proud trots and play-bow teases. Clicking adds a brief burst
  of speed, not a jump. At rest a happy click produces a wiggle or bow.
- **DROP_BALL:** random visible-yard spot ≥ 1.5 m from the steps; slows, dips head, releases.
- **RETURNING:** canter, gallop or trot home. With the doors closed it steers straight at the
  lower tread from either side or the front. The landing splits the lateral distance to `STEP_POS`
  between two bounds, keeping 16 cm clear of the tread ends. Takeoff follows the approach
  without a fixed waypoint or pause. Each bound's duration follows the distance, and the dog
  turns in flight rather than pivoting on the narrow lower tread. It steps round on top to
  the resting heading −0.82, then sits.
- **Doors opening while the pup is in a leaf's way** (e.g. sitting on the top step, under the
  right leaf): `main.ts` holds the doors (`doorOpenWait`) until `dog.inDoorSweep()` is false for
  the pelvis, neck and head bones (0.16 m margin), or 1.2 s at most. The step-aside hop to
  `ASIDE_POS` is brisk (turn 9 rad/s, ≤ 0.3 s, 0.42 s hop), so the doors start ~0.4–0.5 s after
  the click and the leaf never passes through the pup. `ASIDE_POS` lies behind the open right
  leaf, outside its sweep.
- **Petting** (`setPetting({ hand, onHead, rub })` every frame while stroking, `null` to end):
  only at rest (`canPet`: IDLE_STOOP, BEGGING, lying down or greeting the caller, not mid-hop, not carrying). `petWeight` eases in
  (4 s⁻¹) and out (2.5 s⁻¹); the pup keeps its sit, gazes up at the camera, pants (≥ 0.5 · petW)
  and wags at excitement 0.65. Brisk body rubbing (`rub > 0.35`, not on the head) for 1.1 s sets
  off the scratch reflex on the hand's side; head scratches never kick. A stroke longer than
  1.2 s ends in a short happy wiggle. In `main.ts` a press on the resting pup disables orbiting;
  held 0.18 s or moved ≥ 6 px it becomes a stroke (rub = pointer speed / 700 px/s, smoothed), a
  quick tap stays a click (`triggerHappy`). "On the head" = the pointer ray passes within 0.11 m
  of `getHeadPosition()`.
- **Attention:** `setAttention(point)` (the pointer moving within 0.8 m of the head, hover only)
  makes the idle / begging pup watch that point for 2.2 s.
- **Watching a butterfly or cardinal:** with idle activities and expressions on, the pup sitting quietly at
  home can notice a butterfly flying within 3 m or an incoming cardinal within 5.5 m in front of him. He perks his ears and follows
  the same flyer with his head for up to 4 s, even if another passes closer. He looks away if it
  settles, flies away or slips out of view. Watches start at least 9 s apart during a sit; they
  never reset the idle timers or take precedence over interactions or other activities. `main.ts`
  passes `butterflies.flight.flyers` and `birds.bird` to `createDog`; the pup sees the previous
  frame's positions, then the flyers steer clear of his new position.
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
- **Idle activities** (opt-in: `createDogBehavior(rng, { idleAfter: [min, max], napSpot })`;
  `dog.ts` passes `[14, 32]` s; `dog.setIdleActivities(on)`, on by default in the app, off with
  `?debug` unless `?idle=on`). After `boredFor` (time at rest without interaction: petting, clicks,
  grabs and attention reset it) passes a random threshold in that range, the pup picks one of:
  - *Fetching the ball by itself* (weight 3, only once `ignoredFor` > `selfFetchAfter` and the
    usual conditions hold).
  - *A stroll* (`WANDERING`, weight 3): 3–5 stops, each the nearest of three random picks from
    `SNIFF_SPOTS` in `yard.ts` (the liriope bed, the shed's corners and walls, the apron's end, the
    fallen blooms) or, 22 %, a random lawn spot to look about or sit at. Walks at 0.5–0.8 m/s with
    the nose going down over the last 0.8 m (`sniffStance`: 0.22 m back from the spot, pushed clear of
    obstacles), sniffs 2–5.5 s in bursts (0.45–0.95 s on, 0.3–1.2 s off) with the head sweeping,
    or looks about / sits facing the camera. A click: it turns to you and wiggles, then carries on.
    20 % of strolls end in a nap.
  - *Fence patrol* (`WANDERING`, `startActivity('fence')`, weight 0.9 dry, 2.5 when Pup camera is
    active; skipped in rain): walks out to one of `FENCE_STRETCHES` along the right (`x = 11.5`) or
    back (`z = -6.4`, clearing the pecan trunks and right tree) cedar runs using `DOG_YARD_BOUNDS`,
    tracks nose-down along the pickets (`fence:patrol`, `sniffWeight` 0.85) between 2–3 sniffing
    stops (`fence:sniff`, occasionally pausing with ears perked to listen past the fence), then
    ambles home. `pupFollowCam.ts` follows him out to both fences on the yard side, and
    `trample.ts` covers x −7.6 … 12.0, z −6.8 … 12.8 so grass presses and snow prints reach the
    pickets.
  - *A nap* (`NAPPING`, weight 1.2 + 4 × `tired`): to `napSpot()` (main.ts: a sunny patch in view,
    see below; null → the right end of the brick apron), turns round on the spot 0.9–1.8 times
    with the nose down, lies down (`lieWeight`) and looks about for 2.5–6 s, sleeps 22–52 s, wakes
    (1.6 s), stretches (a 1.7 s play bow) and ambles home. Lying awake or asleep it can be stroked
    (`canPet`): asleep, a stroke half-wakes it (`sleepWeight` 0.35) and it sleeps on afterwards.
    A click wakes it (wake → stretch → home); a grab sends it straight into a round of fetch.
    `tired` builds up while running faster than 2.5 m/s (0.045/s) and wears off (0.004/s).
  - *Zoomies for the fun of it* (weight 1, not when tired): the usual zoomies maneuvers for 4–8 s
    without the ball, then a puffed-out gallop home (`tired` + 0.35, panting).
  - *Chasing a leaf or petal* (`LEAF_CHASE`, event-driven): `setLeaf(leaf)` every frame with the target
    blowing about (`blowingLeaves.ts`). A new leaf within 8 m, inside the yard, is decided on once
    (chased with p = 0.65 at rest, 0.8 strolling, 0.35 lying awake): it watches for 0.35–0.85 s,
    then runs at it (1.3–3.4 m/s, leading its drift), pounces when the mouth is within 0.5 m and
    the leaf below 0.3 m (`cb.onPounceLeaf(id)` → `leaves.pin(id, 2.5)`), sniffs it 1.4–2.8 s, and
    chases again (up to 3 pounces) if the wind takes it, else ambles home. Gives up after 14 s or
    if the leaf leaves the yard.
  - *Playing in the snow* (`SNOW_PLAY`, weight 3.5 while `setSnowing(true)` in Christmas mode):
    trots out to a visible-yard spot (`go`), then repeats 3–6 times: spawns a virtual snowflake
    drifting toward the mouth (`snowFlake`, drawn in the snowfall puff buffer's last slot), shuffles
    under it watching and tippy-tapping (`watch`), snaps as it passes the nose (`snap`, opening the
    jaw 0.6 rad for 0.11 s and firing `onSnap(caught)` with p = 0.65), then licks/looks up
    (`savour`) or sniffs the snow where a missed flake landed (`sniff`), and finishes with a
    full-body shake (`shake`, `SHAKE_DUR = 1.3 s`, `shakeWeight` envelope) before ambling home.
    Naps out in the open (`!underRoof`) and 45 % of fetches dropped out in the open also end in a
    shake while snowing; in snow `pickNapSpot` returns null so naps default to the dry bricks.
    Switching snow off mid-activity sends the pup home once not mid-jump or shaking.
  - *In the rain* (`setRaining(true)` from rain mode, `src/rain.ts`): the idle choices lean to a
    nap (weight 3 + 4 × tired; `pickNapSpot` returns null in the rain or on the wet lawn, so it naps
    on the dry bricks under the eaves), strolls drop to weight 1 and free zoomies to 0.4. With the
    doors open its resting spot is `ASIDE_DRY_POS` (beside the steps, tucked in to z = halfD + 0.24,
    under the overhang) instead of `ASIDE_POS`; switching the rain on or off while it rests there
    moves it. Rain mode tracks the coat (`setCoatWet(w)`: +fall / 9 per s out in the rain,
    −1 / 180 per s otherwise); `settle()` with a coat wetter than `WET_SHAKE` (0.3) starts a
    shake-off on the spot (`startShake()`: `SNOW_PLAY`'s `shake` phase with no flakes, activity
    `snow:shake`) and settles after it. `dog.onShake` → `rain.shookOff()` sheds 70 % of the water
    and throws the spray. No RNG is used for any of this, and `raining` / `coatWet` stay 0 without
    rain mode, so the old paths are bit-identical.
  - Outings from the step start with a calm hop down toward where they're heading (`hopOff`).
    Each ends with `RETURNING` (an amble; a gallop after zoomies) and `settle()` re-rolls the
    threshold (unless the coat is soaked: a shake first). Debug: `startActivity('wander' | 'fence' | 'nap' | 'zoomies' | 'snow' | 'shake' | 'shed' | 'peek')`, `activity`
    (e.g. `fence:patrol`, `shed:peek`, `tug`, `nap:sleep`, `snow:watch`).
  - **Nap spots** (`pickNapSpot` in `main.ts`): 48 random visible-yard points; in the sun (a ray
    toward the sun misses the shed's box and the tree crowns modelled as 7 spheres), scored by
    distance from the pup plus noise, +20 if off screen (NDC |x| < 0.75, y −0.7 … 0.45). None when
    the sun is weak or low (dusk / night).
- **Expressions** (opt-in: `createDogBehavior(rng, { expressive: true, expressiveRng? })`; `dog.ts`
  turns them on). Every random draw for them goes through `expressiveRng` (default: the main rng)
  and none of the code runs without `expressive`, so the old tests and node sims are bit-identical
  (checked: `idleR.ts`, `snowR.ts`, `fetchslide.ts`). `expression` reports what's showing, and
  `express(kind)` forces one for debugging (`__tj.fetch.express`).
  - *Barking:* `requestBark(n, intensity)` starts a burst of 1–3 barks (0.16–0.22 s each, 0.16–0.33 s
    apart, each a touch lower), then a 2.8–6.3 s cooldown. Never with the ball in the mouth (a
    catch cancels a burst) or asleep. `cb.onBark(intensity, pitch, muffled)` fires as each bark
    starts; the burst runs every frame, mid-hop too. Triggers: the ball shaken over the pup
    (`ANTICIPATING`, 1–2 barks, and it switches to tippy-taps or a bow), held still for > 3.2 s
    (now and then a demanding bark), a grab (p 0.3), a click at rest (p 0.5, 1–2) or while begging
    / strolling (p 0.5 / 0.3), a beg pose starting (p 0.45), a play-bow tease in zoomies without
    the ball (p 0.6), a leaf noticed (p 0.45), the end of a listening freeze (p 0.18). Asleep, the
    paddling dream twitch sometimes gives one or two muffled "wuffs" (`muffled`, the jaw barely
    moving).
  - *Curiosity tilts:* 0.26–0.42 rad of head roll, alternating sides, with the upper ear pricked
    (`earAsym`): after the pointer hovers near the resting pup for 0.6 s (again every 1.4–3 s while
    it stays), over a ball held still for 2.2 s, on noticing a leaf, and in half the listening
    freezes.
  - *Ear moods:* pricked forward with the pointer near, chasing, begging, noticing a leaf,
    listening, stalking; back when happy (clicked) or racing about (zoomies, the gallop home);
    relaxed and wide sitting calm or lying awake. At rest an ear flicks every 3–11 s.
  - *Stalking:* a ball held still (< 0.12 m/s) over the posed pup for 1.2 s: it drops into the
    stalking crouch (no tippy-taps or bow), mouth shut, tail still.
  - *Prey-shake:* after a lunge catch (p 0.6; not on the steps, not when bringing the ball to the
    viewer) the head stays down for the scoop, then shakes the ball for 0.36–0.52 s, standing, with
    a play growl through it half the time (`cb.onGrowl`), before the zoomies.
  - *Strolls:* the walk to each stop weaves (a yaw bias of `0.3 sin(3.6 s) + 0.12 sin(1.3 s)` over
    the distance walked `s`, only on a clear run to the stop and fading out over the last 1.5 m:
    `steerTo`'s `yawBias`), the nose sweeping side to side ahead and dipping to a scent now and
    then; every 5–19 s of walking it freezes for 1.2–1.9 s to listen (head up toward a point 4 m
    off, ears pricked, tail still).
  - *At rest on the step* (sitting settled, `poseWeight > 0.85`, idle activities on, nothing going
    on): every 9–25 s an ear-scratch (1.6–2.5 s, `cb.onScratch`), a sniff of the breeze (1.8–3.2 s,
    nose up into the wind, `UPWIND`, with sniff bursts) or a yawn (1.6 s, `cb.onYawn`). Petting,
    a click or the pointer cut it short.
  - *Naps:* dream twitches every 1.5–6.5 s while asleep (a paw, an ear, the tail, or 1.2–2.2 s of
    paddling); waking by itself (not when clicked) it yawns first (p 0.85; the wake phase grows
    from 1.6 to 2.15 s).
  - *Sounds* (`soundscape.ts` via `dog.onBark` / `onYawn` / `onGrowl` / `onScratch` in `main.ts`):
    recorded clips (`vocalClips.ts`; session 18's source–filter synth sounded fake and was
    replaced): 4 barks of one small dog, never the same one twice running, at playback rate
    pitch × ±2 % (the behaviour's pitch: a burst steps down, harder barks higher), low-passed at
    3.2 + 12.8 × intensity kHz (soft barks duller), peak level `BARK_LEVEL` 0.4 × (0.55 + 0.45 ×
    intensity). Each clip starts ~15 ms before its onset, so it lands with the jaw pop. The dream
    "wuff" is a bark at rate 0.84, cut to 0.2 s, low-passed at 520 Hz, at 0.3× the level. Played
    at the mouth with `at(pos, EVENT_REF)` (muffled indoors like the rest); silent until the sprite
    (125 KB, fetched on the first enable) has decoded. Measured with the analyser tap: bark peak
    0.12 from the front camera (ambience 0.07), ~0.3 from the pup camera, no clipping. The yawn: a
    recorded 1.36 s yawn 0.2 s after it starts (rate ±5 %, `YAWN_LEVEL` 0.12); the growl: one of
    3 recorded phrases cut to the prey-shake (`GROWL_LEVEL` 0.2, 3 kHz low-pass: through the ball);
    the scratch (still synthesised): paw thumps at 5.5 Hz with the tag jingling.
- Routing: `nextWaypointAroundShed` is a visibility graph over padded corners of the shed, steps,
  liriope bed and (doors open) door zone; endpoints inside a padded margin are tested against the
  bare obstacle (250-seed fuzz: no stuck dogs).

### Drinking, watching the rain, rolling, stretching

- **Drink** (`shed:toBowl` → `drink` → `fromBowl`): from the mat round the dog bed by `BOWL_CORNER` to
  `BOWL_SPOT` at 0.5 m/s, 5–9 s of laps at 3.4 Hz with a pause to lick his chops. `thirst` builds with
  running; visits he chooses himself may include it. Wanted outside, he walks back to the mat at 1 m/s first.
- **Watch** (`shed:toDoor` → `watch` → `back`): sheltering from rain or snow, he often gets up from the mat to
  stand with his fore paws on the sill, looks at the eaves, puddles and yard, sniffs, and shakes his head at
  a drip on the nose; then he backs in without turning.
- **Roll** (`ROLLING`: `go`, `sniff`, `down`, `roll`, `up`, `shake`): on the lawn on dry days, likelier in snow. While
  he's over he can be stroked (a belly rub keeps him there); a grab or a throw breaks it off.
- **Stretch:** `applyStretch`, after naps in the yard and (when he slept) on the mat.
- An explicit `startActivity('shed')` is a plain visit with no errands; `'drink'` and `'watch'` ask for one.

### Whistling for Tuck

`W` or the whistle in the top toolbar calls the pup even when muted. `callTuck()` picks a place in
view as for self-fetch, falling back to the apron from inside the shed or a point toward the camera.
`call(spot)` snapshots it (no chasing the follow camera) and allows one call per 1.6 s.

- `CALLED`: `hear` (ears up, tilt, a bark subject to cooldown) → `come` (hop off if necessary,
  trot at 2 m/s) → `here` (turn, tap and sit looking up; petting holds him there) → `RETURNING`.
- A jump, shake or return climb finishes first. During fetch he brings the ball to the spot via
  `DROP_BALL` and `BEGGING` instead. A new grab takes priority and cancels a pending call.
- The two-part whistle is at the listener, not the dog: `callWhistle()` uses the room or yard
  bus without a panner. The reply uses the normal bark animation and recorded voice.

## Interactive grass and blowing leaves

- **Trample / footprint field** (`trample.ts`): a 512² HalfFloat target over x −7.6 … 12.0,
  z −6.8 … 12.8 (~3.8 cm texels; 1.9 cm at 1024² in snow), covering both fence runs. R = how flat, GB = push direction × R. Each frame (only while something
  stamped in the last ~56 s) a full-screen multiply fades it (`exp(−dt / 7 s)`, batched to ≤ 30 Hz
  so half-float steps don't stall) and instanced elliptical stamps blend over it (`SrcAlpha /
  OneMinusSrcAlpha`, alpha = `1 − exp(−strength · dt)`, soft edge). Stamps: grounded paws on the
  lawn (r 6.5 cm, 9/s, pushed along the pup's motion, splayed outward when still), the lying body
  (0.17 × 0.3 m oval nest, 3/s), the sitting rump (on the lawn), and the free ball rolling on the
  lawn faster than 0.25 m/s (`environment.update`). In Christmas mode (`xmas.printing`, snow cover
  > 0.3), the field switches to 1024² (`SNOW_RES`) with a 75 s recovery (falling snow fills prints
  in), and `dog.forEachGroundContact(fn, true)` stamps paw-sized ovals (2.2 × 3 cm, 30/s) on every
  open surface (lawn, bricks, steps) for `enableSnowPrints` in `snowShader.ts`. Cost: ~0.03 ms GPU,
  ≤ 0.1 ms CPU per frame while active; no draw calls in the main passes.
- **Grass shader:** `tjTrample(rootW)` (vertex texture fetch) lays each blade along the push
  (+0.35 of its own facing, so trails don't comb the lawn into stripes), lowers it to 22 %, damps
  its wind by 75 %, and shades it like mowing stripes: paler when lying away from the camera,
  darker toward it (`1 + flat × (0.2 + 0.3 × away)`). With the field at zero the shader output is
  unchanged. Honest caveat: on this short dormant lawn the trails read in close and mid shots
  (pup camera, the attract lawn dolly, walking the camera down) but hardly at all from the front
  camera 7–10 m away.
- **Blowing leaves** (`blowingLeaves.ts`): 3 instanced slots using the leaf-litter material and
  atlas (one extra draw only while a leaf is out). Every 20–60 s (waiting for a gust), a leaf lets
  go at x −7.4 … −5.6, y 4.2 … 6, z 0.2 … 5.7 (under the live oak's limb, off the left of the front
  frame), falls at 0.55–0.85 m/s with a sideways flutter, drifts with `windAt()` (the grass
  shader's gust field) and tumbles; on the ground it skitters in gusts stronger than 0.4, slides
  along obstacles, and after 45 s still sinks out of sight so the slot can be reused.
- **Camellia petals**: In winter and spring a gust at the shrub can release a loose petal instead
  (more often in spring). It rocks and spins from a yard-facing flower toward the far edge of
  `FALLEN_BLOOMS`, drifting off course in the wind. One mesh using the flowers' material, hidden
  between petals and when the blooms disappear in fall. The pup can notice it below 2.1 m. It
  skitters like an oak leaf but slips into the grass after just 6 s still.
- `leaves.current()` is the newest chaseable leaf or petal; `pin(id, s)` holds it under a paw.
  Both share a timer and `leaves.enabled`. Turning off idle activities or turning on rain or
  Christmas mode stops automatic releases without interrupting a fall already in progress.

## Debug & verification

- `?debug` exposes `window.__tj` (`renderer, scene, camera, controls, quality, dog, furTuning`,
  `environment, shed, getSettings(), attract, photo, sound, fireflies, butterflies, birds, dustMotes`,
  `xmas, snowState, setChristmas(on, instant?), rain, rainState, coatState, setRain(on, instant?)`,
  `setSeason(season, instant?), setFireflies(on, instant?), leaves, trample, setCycling(on)`,
  `setTimeOfDay(t), pickOfferSpot(), pickNapSpot(dogPos)`; `dog.lastCommand` shows the gait command,
  incl. the petting and shake fields) and `window.__tj.fetch`: `getState()`, `dropBallAt(x, z)`,
  `startDrag(x, z)`, `moveDrag(x, z)`, `release()`, `setDebugPose(pose, speed?, phase?)`
  (`sit|stand|playBow|lie|sleep|sniff|walk|trot|canter|gallop|jump`), `getDrawCalls()`,
  `startActivity(kind)` (`'wander' | 'fence' | 'nap' | 'zoomies' | 'snow' | 'shake' | 'shed' | 'peek' |`
  `'drink' | 'watch' | 'roll' | 'stretch'`),
  `express(kind)` (`'bark' | 'tilt' | 'flick' | 'scratch' | 'scent' | 'yawn' | 'twitch' | 'listen'`),
  `dropLeaf(x?, y?, z?)`, `dropPetal()`, `setIdle(on)`; `getState()` includes `activity` and `expression`.
  `dog.setDebugCommand(fields)` holds extra gait fields in a debug pose (`doglab.html?cmd={...}`).
- `?debug&idle=on`: in dry daylight, `__tj.birds.summon()` skips the wait for the next visit when
  `__tj.birds.bird.state` is `away`. Watch `__tj.fetch.getState().expression` for `bird` on the low pass.
- GPU stats readout: `q = __tj.quality; q.apply({ ...q.settings, adaptiveResolution: false });
  q.settings.showStats = true;` then inspect `q.stats.{gpuMs,drawCalls,triangles}`.
- Budgets measured on RTX/ANGLE at quality=high: 412 draws idle, ≤ 422 while dragging (≤ 460
  budget); full fetch cycle 9–12 s; clean console.
- Local-only tooling (git-ignored via `.git/info/exclude`): `doglab.html` 2×2 dog-only lab —
  `?pose=sit|stand|playBow|lie|sleep|sniff|walk|trot|canter|gallop|jump&speed=&phase=&zoom=`,
  `&phases=a,b,c,d`, `&grid=CxR`, `&n=`, `&dt=`, `&view=front|left|rear`,
  `&focus=head|head2|legs&fz=`, `&earflip=<rad>`, `&cmd={json}` (note: treadmill poses do not
  exercise stop / idle-step paths).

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
