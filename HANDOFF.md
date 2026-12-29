# Session Handoff — Taj Ma-Shed (Three.js 3D Showcase)

Interactive Three.js (r187, TypeScript, Vite) showcase of the user's backyard shed ("Taj Ma-Shed")
with a procedural, GPU-skinned dog (the user's pup) that plays fetch with a yard ball.

## 1. Start Here

### Loop 3, session 13/20 (session 53) — 2026-12-29 — Tuck uses the shed by himself

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 and §1a is enough to start** (§1b–§5 are long; grep them when needed).

**The user has reviewed (all good):** session 20's dog movement (`8c1c554`), all the audio including the
barks, and a hand-started shed visit (walk in, leap, sounds on the crossing). Nothing waits on a review
except this session's work below.

**Git:** `master`, level with `origin/master`; only `LOOP.md` is untracked (on purpose).

**Commits:** started at `81e7399`. `5c25b56` hind paws no longer re-step on the top step; `52ae523` coats dry
and shed snow faster indoors (`wetCoat.ts`, `insideShed`); `87cf608` he goes in by himself, back in after a
fetch, and sleeps on the mat; `e17e1c8` docs; then this handoff. No deploy.

**How it behaves** (details: `docs/ball-fetch-and-gaits.md`, "Shed visit"). Node simulation, 20 min, one
seed, doors open: inside 88 % of the time in rain, 48 % in snow, 15 % on a dry day. Only with the idle activities on,
which `?debug` turns off: use `?debug&idle=on`, or `__tj.fetch.setIdle(true)`.

**Checked:** 213/213 tests (10 new), strict `tsc`, `npm run build` (usual chunk warning). Chrome, High, stills:
the leap's touchdown on the step (clean, fore paws first), a snowy shake on the mat (snow flies off), going in
by himself in the rain and sleeping on the mat, a fetch in the rain and back in (on the mat, shaking, 7.8 s after
dropping the ball).
**Not checked:** the new pacing by the user; the waking yawn and dream twitches on the mat by eye; Low
quality; phones.

**Next: the user's goal is the fence, the doorframe, then tugging.** See §1a. The user hasn't commented on the
shed pacing above; the knobs are in `startVisit` and `startIdleActivity` if they ask for less.
Not part of that goal, still open: close-up AO teeth on mat and baseboard (archive session 23); session 42's
snowy coat build-up (`COAT_FILL` in `snowCoat.ts` may be low); `TODO.md`'s "Still to be tried on a real phone".

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj54 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=interior&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. `cam=interior` opens the doors by itself. The tool call
times out at 120 s: run longer step files with `setsid nohup … &` and poll the log. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

## 1a. Next Steps — fence, doorframe, tugging (in that order)

Three open items under "More dog behaviours & interactions" in `TODO.md`. One feature = one commit with tests, then
stills, then docs (`docs/ball-fetch-and-gaits.md`, `TODO.md`). All numbers below were read or computed from the code
at `e17e1c8`; "Proposal" marks my suggestions, which the user hasn't seen.

**Shared facts**
- All the behaviour is in `src/scene/dogBehavior.ts` (`createDogBehavior`): a `switch (state)` in `update()`. To find a
  state: `grep -n "case 'WANDERING': {"`, then read ~120 lines. `enter(s)` resets the transient fields.
- `startIdleActivity(ball, leavingShed)` holds the weighted choices: wander 3 (rain 1), nap 1.2 + 4 × tired (rain 3 + 4 ×
  tired), zoomies 1 if tired < 0.5 (rain 0.4), snow play 3.5, shed 1.2 (4 in rain or snow), self-fetch 3.
- Random draws: `rng()` for behaviour, `xr()` for expressions (only when `expressive`). An added draw shifts every
  seeded test after it: draw behind a condition, or last.
- Any new controller method or path that calls `enter()` must check `visiting()` first, or the yard's collision throws
  him out through the shed wall.
- A new state or phase must be considered in: `atRest()` (petting), `onItsOwn()`, `answerCall()` (whistle),
  `triggerHappy()`, `setDoorsOpen()`, `setIdleActivities()`, `onBallDragStart` / `onBallReleased` /
  `onBallDragCancelled`, the leaf check near the top of `update()`, the `activity` getter, and the final
  `cmd.sitWeight = state === … ? … : 0` line, which zeroes the sit for any state not listed.
- Idle activities are off with `?debug`. Use `?debug&idle=on`, `__tj.fetch.setIdle(true)`, or
  `__tj.fetch.startActivity(kind)`: add the new kinds to `IdleActivityKind`.

### 1. Sniffing along the fence
- Fence runs (`environment.ts`, `createFence`): back `z = -6.4`, x −11 → 11.5; right `x = 11.5`, z −6.4 → 3.5. Rails and
  posts are on the yard side (~5–10 cm). **No left run**, by the user's choice.
- **He can't reach it today.** `YARD_BOUNDS` is x −6.8…7.6, z −4.6…10.5, and `resolveYardCollision` clamps him to
  z ≥ −4.38 and x ≤ 7.38: 2.0 m short of the back run and 4.1 m short of the right one. `sniffStance({x:3, z:-6.4}, …)`
  returns (2.94, −4.38). So just adding fence points to `SNIFF_SPOTS` leaves him sniffing at nothing on the lawn.
- `YARD_BOUNDS` is shared: ball drag / roll clamp (`ball.ts`), `nextWaypointAroundShed`, the leaf chase, blowing leaves,
  petals (`environment.ts`), the Pup camera (`pupFollowCam.ts`), and `tests/{ball,yard,dogBehavior}.test.ts`. Widening it
  also lets the ball roll back there.
- The grass-press / snow-print field (`trample.ts`) covers x −7.6…8.4, z −5.0…11.0. Beyond it stamps are dropped, so
  **no paw prints in snow at the fence** unless it's enlarged (`SIZE` 16 at 512 / 1024 texels: bigger = blurrier prints).
- **Tree trunks out there aren't in the collision model** (nobody could reach them): the hero pecan's two trunks stand right
  in the back strip (`createHeroPecan`, `trees.ts`): A at (−0.25, −5.25), radius 0.34, and B at (0.85, −5.4), radius 0.31. That
  leaves ~0.8 m and ~0.7 m to the fence, and ~0.45 m between them, about his body's width (`DOG_RADIUS` 0.22): treat them as
  one obstacle. The live oak at (−8.6, −5.4), radius 0.5, is outside x −6.8. Add the pecan in `yard.ts` (collision
  *and* `routerObstacles`) before he walks there; the simplest patrols keep to x > 1.6 or x < −1.
- Routes from his spot by the steps, doors open: 8.7 m to (3, −4.38), 13.5 m to (−4, −4.38), 10.3 m to (3, −6.0). A stroll walks
  0.5–0.8 m/s and **`WANDERING` cuts each leg at `legTime > 14`** and starts sniffing wherever he is, so long legs need
  via-points, a faster pace or a limit scaled to the distance.
- Cameras: the fence is out of view of the Front and 3/4 presets (backlog §2), and the shed hides the back run. Only the
  Pup camera would show it, and that camera is itself clamped to `YARD_BOUNDS` (`CAMERA_RADIUS`). Check its framing with
  him against the fence, especially which side it ends up on.
- **Proposal:** a separate dog-only bound (e.g. a `bounds` argument or a `DOG_BOUNDS`) reaching ~0.3 m off the pickets, leaving
  the ball's alone; a patrol as its own wander variant: walk to one end of a stretch, then follow the fence 2–4 m with
  the nose down (`cmd.sniffWeight`, `sniffBursts`), 2–3 stops, then home. Weight ~1, not in rain; prefer it when the Pup
  camera is on, since nobody sees it otherwise. The right run's front end (11.5, 3) is reached without going round the shed.

### 2. Peeking round the doorframe
- `TODO.md` says only "Peeking around the doorframe when the doors crack open". **It doesn't say from which side**: ask
  the user in one line, or take the proposal.
- **The doors never stay ajar.** `shed.setDoorsOpen` is on / off, and the swing (`shed.update`, damped at 5.2/s) reaches 0.5 in
  0.13 s, 0.95 in 0.40 s, and exactly 1 at 1.48 s. A real "crack" needs a new held or slower stage in `shed.ts`; the door
  creak sound (`soundscape.ts`, from `lastSwing`) and the acoustics follow `doorSwing`.
- He is never inside with the doors shut (`holdsDoors` keeps them open until he's out), so an inside peek at a *closed*
  door can't happen as things are. On the top step he's in the leaves' sweep (`inDoorSweep`): they wait up to 1.2 s
  (`DOOR_WAIT_MAX`) for him to hop aside.
- Geometry: opening x −1.82…−0.24, wall front z 1.78, sill z 1.64–1.825 (top 0.344); `STEP_POS` (−0.65, 0.30, 1.99);
  `ASIDE_POS` (0.68, 0.045, 2.22), which is behind the open right leaf (it opens to 111°, `DOOR_MAX_ANGLE`), so **from
  his usual spot he can't see in**; mat centre (−1.03, 1.24).
- `SHED_VISIT` already has what's needed: phases `go, climb, up, face, in, rest, shake, turn, out, leap, off`, `canVisit()`
  (needs swing exactly 1), `visitFooting()` for paws on the sill, and `shedStep` for straight walks.
- **Proposal:** a `peek` phase between `face` and `in`: on the top step at the sill, neck stretched in (`cmd.stalkWeight` low, ears
  up via `cmd.earPerk`), looks left, then right (`cmd.headLookWorld`, head yaw limit 1.15 rad), a head tilt (`startTilt`), then
  goes in or changes his mind and hops off. Trigger it the first time the doors open after being shut (dry day, idle on),
  1–2 s after they're fully open. A matching look out round the jamb from the mat before a rainy trip out would
  reuse the same code. Both need no door changes.
- `visitRush` / `visitLeave` / `visitClose` must break the peek off at once, like `face` does (`if (visitLeave) visitPhase = 'off'`).

### 3. Tugging / teasing with the ball
- `TODO.md`: "when holding the ball just above the ground near him (playful jump-snap or brief tug-of-war before release)".
- **The user can't choose the height.** The drag lift is fixed from the camera's height at the grab (`dragLiftFor`, `ball.ts`):
  0.85 m Front, 1.15 m 3/4, 0.45 m Pup, 0.85 m Interior; minimum `BALL_DRAG_MIN_LIFT` 0.45. His mouth is at 0.26 m
  (`MOUTH_UP`), 0.24 m ahead. So "just above the ground" never happens: either lower the ball when it's held near him,
  or let him jump for it (`startJump`).
- While dragged, his state is `ANTICIPATING`: he comes within 2.6 m if the ball is > 4.2 m off, otherwise stays put, turns
  to face it and poses. It already tracks `ballStill`, `ballShake`, `ballSpeedS`, `stalkW` (held still → stalk).
- `BallState` is `'free' | 'dragging' | 'carried'`. Compared in `ball.ts`, `dogBehavior.ts`, `main.ts` and `attract.ts`
  (`grep -rn "'dragging'\|'carried'" src`). There is no state where both hold the ball; `beginDrag` only works from
  `'free'`, so a carried ball can't be grabbed (a click on it is `triggerHappy`).
- If he snatches it mid-drag: `cb.onCatchBall()` → `ball.attachToMouth()` sets `'carried'` from any state. Then
  `updateDragFromRay` / `endDrag` return early, pointer-up still re-enables the orbit controls (`endBallDrag`), and
  `onBallReleased` returns because `carrying` is set. By reading, a snatch is safe without touching `main.ts`; confirm in Chrome,
  including pointer cancel.
- Tug itself: per-frame order in `main.ts` is `dog.update` → `ball.syncCarriedTransform(mouth)` → `environment.update` (ball
  physics / drag damping). For a tug the ball should sit in the mouth while the pointer's pull (target minus mouth) drives
  his lean and steps back, so the drag has to keep reading the pointer while the ball follows the mouth.
- Ready-made parts: `cmd.headShakeWeight` (prey-shake), `cb.onGrowl(dur)` (recorded play growl, wired to sound),
  `cmd.stalkWeight`, `cmd.lungeWeight`, `cmd.jawOpenRad = JAW_CARRY` (0.6), `tippyTapWeight`, `startJump` for the snap.
  A new gait field must be a no-op when absent or 0 (tests check bit-identical poses).
- **Attract mode drags the ball too** (`attract.ts`, `throwPhase 'hold'`: 2.2 s, waved about at z 3.6–4.6, then flicked). If he
  snatches it, `updateThrow` just gives up the throw. Keep tug out of attract mode or the shot loses its fetch.
- **Proposal, two commits:** (a) *jump-snap*: ball held within ~0.6 m and slow for ~0.8 s → crouch, short hop with the jaws
  opening, a near miss that clacks (`onSnap`), sometimes a catch; rate-limited. (b) *tug*: he grips a ball held near him, a
  new shared ball mode; he pulls back with growls and head shakes for 1.5–4 s; the user's harder pull or release
  decides: release = he wins (zoomies), hard pull = he lets go and it's a normal drag. Never on the steps, in the shed
  (`visiting()`), or in photo mode's pause.
- Must keep working: a quick tap (< 6 px, < 0.18 s) still pops the ball; a normal drag past him and a flick still throw;
  petting is a press on *him*. The dog's `ballBlocker` only pushes a *free* ball.

### Checking
```sh
npm test                                             # 213 pass at e17e1c8
npx tsc --noEmit --noUnusedLocals --noUnusedParameters
npm run build                                        # usual chunk-size warning only
node /tmp/tj53/facts.ts                              # reprints the bounds, routes, lifts and door timing above
node /tmp/tj53/probe.ts                              # 20 min of idle life in rain / snow / dry, as a timeline
```
- Test rig to copy: `rig(seed, dt, idleAfter)` in `tests/shedVisit.test.ts` (behaviour + gait + a fake ball, checks paws and
  jumps every frame). For drags see `tests/dogExpressions.test.ts` (`r.ball.state = 'dragging'`).
- Stills: `/tmp/tj53/mk.py` writes step files; it loads helpers from `/tmp/tj52/{pup,mk}.py` (`U(cond)` waits for a condition,
  `__lk(pos, target)` places the camera, `__slow(f)` slows the page clock). `run.mjs` steps `{down:[x,y]}`, `{move}`, `{up}` drive a real
  mouse, which tug needs. `/tmp` may be gone: the facts above don't depend on it.

**Dead ends from this session**
- `cam=pup` doesn't open the doors (and closes them): click `#btn-doors` first. `cam=interior` opens them.
- `__tj.dog.setCoatSnow(1)` is overwritten every frame; set `__tj.xmas.state.coat = 1` instead, and only after
  `startActivity`, or he loops shaking by the steps and never comes to rest.
- `startActivity('shed')` returns `false` unless he's in `IDLE_STOOP` and the swing is exactly 1 (~1.5 s after opening).
- The user hit "`__tj` is not defined": give them the full `http://localhost:5180/?debug` URL, and say to wait for the loading screen.

## 1b. Active Plan — Dog Realism (Phases 1–3)

Agreed priority with the user: make Tuck's appearance, gait, and behaviors substantially more
realistic across three focused sessions (one phase per session, with visual verification in
`doglab.html` and live yard renders after each). Always inspect `images/IMG_2428.jpeg` (head/coat
portrait) and `images/IMG_3534.jpeg` (full-body sit & harness) before tuning.

**Baseline renders:** saved during planning in `/tmp/tjd_inspect/` (`sit.png`, `stand.png`,
`trot.png`, `gallop.png`, `bow.png`, `lie.png`; plus `/tmp/tjprof/pup.png`). Regenerate anytime
against the dev server on 5180 with:

```
mkdir -p /tmp/tjd_inspect && OUT=/tmp/tjd_inspect PORT=9391 nix develop --command node /tmp/tjnew/lab.mjs \
  sit:pose=sit stand:pose=stand trot:'pose=trot&phases=0,0.25,0.5,0.75' \
  gallop:'pose=gallop&phases=0,0.25,0.5,0.75' bow:pose=playBow lie:pose=lie
```

*(Note: in `trot.png` panel 0 (`phase=0`), check whether `doglab.html` snaps out of the initial
settled sit pose before taking phase 0 — the top-left panel showed residual sit pitch while
0.25/0.5/0.75 were clean.)*

### Phase 1 — Appearance, Coat & Likeness (`src/scene/dog.ts`, `src/scene/dogSkeleton.ts`)

**Observed issues (renders vs. `IMG_2428.jpeg` & `IMG_3534.jpeg`):**
1. **Spiky, triangular hair cards:** `createFurTuftTexture()` draws opaque strands tapering to a
   sharp point (`alphaTest: 0.45`), and `buildBodyTuftCards()` / `scatterScruffCards()` place
   individual cards poking outward (`lift: 0.35`, `width: 0.013–0.02`) along the belly, muzzle
   chin, rear thighs, and right through the blue neck strap — reading like white/grey triangles or
   icicles rather than soft, wispy flyaway fur.
   - *Fix:* Redraw `createFurTuftTexture()` as a finer, feathery multi-strand bundle with varied
     strand lengths, delicate irregular wispy tips, and softer density tapering (no solid triangular
     wedge). Reduce outward `lift` and align cards more tangentially to the comb direction; add a
     harness-clearance exclusion so chest/neck tuft cards never poke through the blue neck strap;
     tone down `scatterScruffCards` count/scale on the belly and legs so the silhouette reads soft
     and shaggy instead of spiky.
2. **Noisy "static" dark coat:** In `createFurShellMaterial()`, `vFurRest * 680.0` isotropic 3D
   Worley cells combined with binary `step(furRnd.y, vFurGrizzle)` turn dark fur on the crown,
   ears, and back into high-contrast white/silver single-pixel speckles ("dandruff / TV static")
   instead of Tuck's silky, directional charcoal/warm-grey/silver locks (`IMG_2428.jpeg`).
   - *Fix:* Anisotropically stretch the strand-sampling coordinates along `furComb` (flowing locks
     instead of round dots). Replace the hard `step()` grizzle with smooth per-lock color variation
     (blending charcoal, warm taupe-grey, and soft silver streaks along the comb/lock ID) and add a
     subtle Kajiya-Kay-style tangential specular sheen so fur catches daylight like silky hair
     instead of matte noise. Keep `vFurRest` unskinned so strands never swim.
3. **Head, ears & muzzle likeness (`IMG_2428.jpeg`):**
   - *Skull & ears:* Current `headSdf` has a tall, narrow dome with ears hanging low/flat beside a
     visible crease. Broaden and slightly flatten the crown, raise/blend the ear roots (`EAR_ROOT`,
     `earSdf`) so the lush feathered ears flare smoothly out from the brow/sides like Tuck's soft
     hood silhouette, and soften the outer ear fringe from charcoal to warm silvery-taupe.
   - *Muzzle & mouth:* Current muzzle (`headSdf`) sticks out like a round puffball and reveals a
     pink mouth slit from the front even when closed (`MOUTH_SLIT_Y`). Make the muzzle slightly
     shorter and broader into wispy white cheek furnishings; keep the resting lip line crisp dark
     black so pink mouth interior only shows when the jaw opens (panting, barking, carrying). Add
     subtle tiny lower teeth/gum hint inside the lower jaw if visible when open (`IMG_2428`).
   - *Markings & eyes:* Soften the forehead blaze (`createHeadBake`) from a razor-sharp stripe into
     a feathered silver-white transition down onto the nose bridge; warm up the subtle wheat/tan
     brow highlights and adjust eye spacing/recess (`EYE_CENTER`) for Tuck's warm, expressive gaze.
   - *Invariant:* Re-run `tests/dogSkeleton.test.ts` — `BALL_SOCKET`, `NOSE_CENTER`, `EYE_CENTER`,
     and `MOUTH_SLIT_Y` have explicit carry-fit assertions (nose resting on ball, ball below eyes,
     both jaws gripping rear). Keep them satisfied if head landmarks shift.
4. **Harness integration & color (`IMG_3534.jpeg`):**
   - Desaturate `createHarnessTexture()` from bright blue + stark white bars to weathered slate /
     denim blue with subtler woven piping/print. Reduce strap `lift` (`strapRibbon`) slightly and
     soften the fur-shortening falloff (`createStandingBodyBake`) so the harness looks nestled into
     the chest ruff and back fur rather than hovering above it.
5. **Body silhouette, saddle, tail & spine skinning:**
   - Extend the black saddle slightly further down the upper side/shoulder with a softer feathered
     irregular edge (`createSeatedBodyBake`) to match `IMG_3534.jpeg`.
   - Give the resting tail (`TAIL_REST`, `TAIL_RADII`, `buildTailTuftCards`) a sleeker, natural
     plume taper instead of a thick uniform bottle-brush.
   - Fix the upper-back skinning crease visible behind the shoulders in `bow.png` and `trot.png`
     by smoothing torso weight falloff (`SIGMA.torso` / thorax-lumbar transition in
     `computeBodySkinWeights` in `dogSkeleton.ts`).

**Phase 1 verification:**
- Side-by-side visual check of `doglab.html` (`sit`, `stand`, `bow`, `lie`) and live scene
  (`?cam=pup`, `?cam=front`, `?cam=quarter`, golden hour, night, rain wet coat, Christmas snow)
  against `IMG_2428.jpeg` and `IMG_3534.jpeg`.
- `npm test` (especially `dogSkeleton.test.ts` ball-carry & skin-weight normalization), `npm run
  build`, `tsc --noUnusedLocals --noUnusedParameters`.
- Verify GTAO pre-pass (`userData.aoMaterial`), shadow depth pass (`customDepthMaterial`), fur LOD
  (`updateLod` coarse/fine switch), and draw-call / GPU budget stay on par with baseline.

**Phase 1 done (session 12, committed, see §1 "Session 12"):** all five items, with these
deviations / notes for later:
- The plan's per-fragment anisotropic stretch along `furComb` would amplify the comb's fbm noise
  into ~4× coordinate distortion (aliasing); a constant per-part flow axis
  (`*_FUR_FLOW`) is used instead, plus a per-strand jittered lock lookup that hides the cell grid.
- The KK highlight is one lobe and only on dark fur (two lobes on every fur fragment cost
  +0.5 ms at `cam=pup`; now +0.1 ms).
- The muzzle wasn't shortened (landmarks and the carry fit unchanged); the head reads shorter
  through shorter mustache / beard fur and broader pads. `EYE_CENTER` unchanged; the gaze change
  is the iris (warm brown, limbal ring, smaller pupil).
- The strap fur falloff was tightened, not softened: a wide falloff left the strap in a trench and
  it read as a cord. Full length again at 13.5 mm from the strap centreline.
- Open look-points for the user: overall coat is softer / silkier than the wiry photo coat (scruff
  count kept at 260, shorter and flatter); the crown is still darker than `IMG_2428`'s silvery
  taupe; the beard picks up a green-grey tint from the lawn bounce in shade (pre-existing).

**Phase 2 done (session 13, committed and pushed, see §1 "Session 13"):** all four items, with these
deviations / notes for later:
- The wag frequency TODO was mostly the phase jump bug, not only the 7.5 Hz cap (see §1).
- The rump wiggle also runs in the play bow (full) and while begging (45 %); never moving, lying,
  asleep or shaking.
- Braking pitches about the withers, not the pelvis (pitching about the pelvis lifted the
  shoulders ~2.5 cm and the fore paws were dragged).
- Bisecting the slide regression the lean caused turned up the slip-clamp drag (§1), fixed for
  every gait; the slide numbers are now well below the Phase 1 baseline.
- The carpal fold change is modest: with the treadmill artefact gone, the fold read fine; the
  fold envelope and pastern target were softened only a little.
- Resting hock / stifle angles and `createStandPose` are unchanged (the stand looked fine once
  the tail carried a curve).
- Open look-points for the user: wag amplitude / rate at full excitement, the rump wiggle size,
  how much the back rounds in the gallop, the lean on launches and stops (watch zoomies), the lie
  pose's tail curl.

---

### Phase 2 — Gait, Tail Physics & Pose Realism (`src/scene/dogGait.ts`, `src/scene/dogSkeleton.ts`)

**Observed issues (`trot.png`, `gallop.png`, `bow.png`, `lie.png`, `TODO.md`):**
1. **Tail wag frequency (`TODO.md` open item) & rump coupling:**
   - In `dogGait.ts`, `wagF = lerp(1.6, 7.5, excitement) * ...` whips at **7.5 Hz** at high
     excitement — far too fast (reads like vibration).
   - *Fix:* Recalibrate to **`lerp(1.25, 3.8, excitement)` Hz** (calm ~1.3–1.6 Hz, happy/excited
     ~3.2–3.8 Hz), with a slightly softer spring lag down `TAIL0`–`TAIL3` and a subtle sinusoidal
     pelvis/hip yaw + roll wiggle coupled to excited wags (`excitement > 0.55`, stronger when
     standing/begging/greeting).
   - Also soften the tail elevation/curve in `createPlayBowPose()` (`dogSkeleton.ts`) and
     `createStandPose()` so the tail forms a natural arched sickle plume rather than a stiff 90°
     vertical pole or straight horizontal stick.
2. **Gallop & trot spine flexion and head carriage:**
   - In `gallop.png`, the back stays nearly ruler-flat (opposing pelvis/lumbar/thorax pitches
     largely cancel visually) and the head stays rigid and upright.
   - *Fix:* Rebalance `pelvisPitch` / `lumbarPitch` / `thoraxPitch` during canter & rotary gallop
     so gathered flexion visibly rounds the loin while extended suspension stretches the trunk
     forward; add coordinated neck extension and subtle counter-phase head nod during gallop, plus
     a clean 2× stride-frequency head stabilization/bob at walk and trot.
3. **Leg extension, carpal fold & weight shift:**
   - Soften the sharp front wrist Z-kink during mid-swing (`distalM` / `fold` blend in `dogGait.ts`)
     so the forepaw folds gracefully under the forearm and extends smoothly ahead of the shoulder
     before touchdown.
   - Improve hind push-off extension (slightly fuller rearward sweep before lift-off without
     breaking the stance-slip bound) and adjust resting hock/stifle angles if needed so `stand` and
     `trot` read athletically rather than cramped.
   - Add subtle lateral weight shift (pelvis/thorax roll + X-sway toward the supporting stance side)
     at walk and trot so the body clearly carries weight over planted paws.
4. **Momentum lean (acceleration / braking) & pose polish:**
   - Measure forward acceleration along the body heading in `dogGait.ts` (smoothed, clamped) to
     drive subtle sprint-launch pitch (nose slightly forward/low, haunches driving) and hard-braking
     pitch (haunches dropping back, forelegs bracing during zoomies turns and `DROP_BALL`).
   - Soften `createLiePose()` (`dogSkeleton.ts`) so the forepaws rest slightly angled/relaxed rather
     than rigidly parallel, and slightly tuck the curled tail.

**Phase 2 verification:**
- Phase-strip renders in `doglab.html` (`walk`, `trot`, `canter`, `gallop` at `phases=0,0.25,0.5,0.75`,
  plus `sit`, `playBow`, `lie`, `sleep`, `sniff`, `jump`).
- `npm test` (`dogGait.test.ts`: stance slip < 0.015 m, stop-drop, turn-on-spot stepping, tippy-tap
  no-ratchet, landing slip < 0.004 m, lie/sleep/sniff heights, `dt = 0.05` finiteness; add a unit
  test asserting tail wag frequency stays in the realistic range and no bone NaN under accel/brake).
- Node sims (`/tmp/tjsim/fetchslide.ts`, `idleR.ts`, `snowR.ts` across seeds) for zero NaN, zero
  out-of-yard, and minimal paw slide, plus live browser `multifetch.js` (16/16 fetches).

---

### Phase 3 — Barking & Lifelike Behaviors (`src/scene/dogBehavior.ts`, `src/scene/dogGait.ts`, `src/scene/dog.ts`, `src/audio/soundscape.ts`, `src/main.ts`)

**Session 19 replaced the synthesised voice with recorded CC0 clips (`src/audio/vocalClips.ts`, §1 "Session 19"): the user found the synth bark "awful, very unrealistic". `vocal.ts` is gone.**

**Done in session 18 (`9634205`, deployed, awaiting the user's review; see §1 "Session 18").** Differences
from the plan below: `sound.bark(pos, intensity, pitch, muffled)` (pitch instead of `kind`), the
synth lives in its own pure module `src/audio/vocal.ts` and renders offline per bark; the
expressions are opt-in (`expressive`) with their own RNG stream; extras: a play growl with the
prey-shake, muffled dream barks, a yawn among the rest actions, the scratch sound.

**Goals (including the `TODO.md` open item on barking):**
1. **Barking animation timed with Web Audio bark sound (`TODO.md`):**
   - *Animation (`dogGait.ts` + `dogBehavior.ts`):* Add optional `barkWeight` (0..1 pulse) and
     `barkIntensity` fields to `GaitCommand` plus an `onBark(mouthPos, intensity, pitch)` callback
     chain (`dogBehavior` → `dog` → `main` → `soundscape`). Each bark pulse (~0.16–0.22 s) drives
     a coordinated physical impulse: crisp jaw pop (fast open ~0.42–0.55 rad, brief hold, snappy
     shut), quick upward/forward head-neck jerk, slight ear flare, subtle thorax/shoulder recoil
     ("woof" push from the chest), and a tiny front-end bounce. Trigger in natural 1–3 bark bursts
     with organic gaps (0.18–0.35 s) during: excited `ANTICIPATING` (e.g., ball shaken or held),
     `BEGGING` / `playBowTease`, happy click (`triggerHappy`), or alert `LEAF_CHASE` notice —
     never while `carryingBall`, sleeping, or spamming nonstop (rate-limited with a cooldown).
   - *Audio (`soundscape.ts`):* Implement `sound.bark(pos, intensity, kind)` using a procedural
     **vocal-tract model** (not a bare oscillator): pitch-dropping sawtooth/glottal pulse train
     (fundamental ~340–480 Hz dropping ~30–40 % over 110–160 ms, tuned for a ~15–20 lb
     terrier/corgi mix) mixed with breathy/raspy aspiration noise, routed through 2–3 parallel
     formant bandpass filters (~650 Hz, ~1350 Hz, ~2600 Hz) with a sharp chest-push attack and
     clean decay, subtle per-bark pitch/formant/duration jitter, and positioned via `at(pos, EVENT_REF)`
     so it muffles naturally indoors. Verify levels and spectrum with `/tmp/tjnew/audiotap.js`
     (no clipping, comfortable level relative to ambience).
2. **Expressive micro-behaviors & idle life (`dogBehavior.ts`, `dogGait.ts`, `dog.ts`):**
   - **Curiosity head tilts:** 15–25° head roll (`headTilt`) + perked ears when the pointer hovers
     near Tuck (`attentionLeft > 0`), when the ball is held still in `ANTICIPATING`, or briefly when
     noticing a sound/leaf.
   - **Asymmetric & mood-driven ears:** Allow left/right ear pitch/roll targets (`earAlert`, subtle
     occasional independent ear flick/twitch in `dogGait.ts`) — ears perk forward when alert/tracking,
     sweep back when happy/petted/zooming, relax wide when sleepy.
   - **Idle organic actions (while resting at `IDLE_STOOP` or napping):**
     - Occasional **seated ear-scratch** (reuses/adapts the hind-leg scratch-kick motion with the
       head tilted toward the scratching hind paw for 1.5–2.5 s).
     - Occasional **air-scenting** (lifting the nose briefly into the breeze with tiny nose bobs)
       and a **yawn** (wide slow jaw open + head back + curl tongue) when waking from a nap before
       the play-bow stretch.
     - **Dream twitches** while asleep (`nap:sleep`): subtle sporadic small paw/ear/tail twitches.
3. **More natural fetch & yard exploration (`dogBehavior.ts`):**
   - **Dynamic ball-drag response:** Track ball motion during `ANTICIPATING` — if the user holds the
     ball still, Tuck drops into a focused crouch/stalk with a curiosity tilt; if shaken briskly,
     he tippy-taps, bows, or lets out an excited 1–2 bark burst.
   - **Terrier catch head-shake:** On catching the ball (when not perched on the steps), optionally
     give a brief ~0.35 s playful prey-shake of the head before launching into zoomies.
   - **Curved sniffing meanders & freeze-and-listen:** During `WANDERING`, weave the nose left–right
     along a slightly curved path rather than marching on straight ruler lines between stops, and
     occasionally freeze mid-stroll for ~1.5 s (head up, ears perked, tail still) as if listening
     to a yard sound before resuming.
   - *RNG discipline:* Keep new idle/bark RNG calls guarded cleanly so existing deterministic
     `dogBehavior.test.ts` suites (fetch cycle, behind-shed routing, step-ball, door clearance,
     sit-before-turn, two-hop climb) stay green; add unit tests for bark timing/cooldown/no-bark-
     while-carrying, curiosity tilt, dream twitches, and ear-scratch.

**Phase 3 verification:**
- `npm test` (all existing + new behavior/bark tests), `npm run build`, `tsc --noUnusedLocals
  --noUnusedParameters`.
- Node sims (`idleR.ts`, `snowR.ts` 300 s × 3 seeds) + `multifetch.js` (16/16 fetches, clean console).
- Headless Chrome screenshots of bark pose, curiosity head tilt, seated ear-scratch, yawn/stretch,
  and audio check via `/tmp/tjnew/audiotap.js` (bark event RMS/peak/bands, no clipping).
- Update `TODO.md` (with user confirmation) to close the tail-wag and barking items once reviewed,
  and update `docs/ball-fetch-and-gaits.md`.

## 2. Backlog (optional, nothing blocking)

1. **Load time.** Ready ≈ 0.79 s (prod, RTX). The main thread still waits ~250 ms at "Grooming the
   pup" for the body fur worker. Ideas: split the body bake across workers by z-slab, or cache the
   bake buffers in IndexedDB keyed by a build hash.
2. **Leaf shadows, further** (visual change). A sparser shadow proxy on layer 1
   (`sun.shadow.camera.layers.enable(1)`) with a dilated alpha map would cut the ~0.6 ms more, but
   it changes the dappling. Probably not needed.
3. **Cleanup items skipped on 2026-12-21** (all behaviour-neutral):
   - Done in session 10: `src/scene/mathUtil.ts` (`clamp`, `clamp01`, `lerp`, `smoothstep`,
     `wrapAngle`) replaces the copies in the dog modules; the Quality panel's labels / hints;
     `pnpm` out of `flake.nix`. Don't use `THREE.MathUtils.smoothstep` for the GLSL-order one:
     its argument order differs.
   - Move duplicated measurements into `SHED` in `dimensions.ts`:
     - door-leaf / lite sizes, copied in `interiorLightMask.ts`;
     - step nosing and offsets, copied in `shed.ts`, `yard.ts` and `dogBehavior.ts`;
     - liriope clump positions, copied in `environment.ts` and `yard.ts`.
   - Type-check `tests/`: needs `@types/node` and `"tests"` in the `tsconfig` include.
   - `dog.ts`: `MC_NARROW_BAND`'s dense reference branch is dead; `polygonizePlain` bakes fur
     attributes it throws away.
   - The front sheetrock transform could be `scale.z = -1`, but that isn't bit-identical (1e-16
     terms).
4. Narrow screens were checked in headless Chrome at 1040 / 920 / 760 / 560 / 500 px in session 10
   (not on a real phone or tablet).
5. **Visual-fidelity leftovers from session 6** (all optional):
   - The gable transom reads bright warm tan in `IMG_3781` (~0.3 of trim luminance) but dark in
     the render (~0.01). Cause unknown (reflection of the sunlit lawn? light inside?); not chased.
   - Glazing is ~0.034 of trim vs ~0.01 in the photo. `INDOOR_SKY_DOORS_CLOSED` (0.2, in
     `interiorLightMask.ts`) is the knob; lower darkens the closed interior too.
   - The closed door leaves' inner faces look much darker than the sheetrock from inside
     (pre-existing, same in `99b2a3a`).
   - Half-res GTAO leaves a grainy 1–2 px halo around interior props and window casings
     (obvious only at telephoto).
   - Coplanar scan leftovers, checked invisible: fence picket vs rail ~0.5 mm apart (x≈10,
     z≈−6.39 and the back of the fence), brick sand bed vs brick bottoms 0.8 mm apart, the
     sill's back face vs the wall's inner face (below floor level), the interior gable sill vs the
     front sheetrock's back.
   - `interiorLightMask.ts` now also copies the door-leaf thickness / pivot inset, the lower
     sash depth and the transom glass inset from `shed.ts` (add to the `SHED` cleanup in item 3).
6. Not worth doing now: dog router per-frame allocations, bundle splitting, a bark tube LOD (bark
   costs ~0.3 ms), sorting leaf cards per camera for the main pass.
8. **Session 7 follow-ups** (none blocking):
   - Sound was never heard by a person: levels, the bird phrases, the door creak (a synthesised
     stick-slip buffer) and the paw clicks may need tuning. The knobs are the constants and the
     `peak` arguments in `src/audio/soundscape.ts` (`MASTER_LEVEL`, `EVENT_REF`, wind / leaf /
     cricket gains).
   - Not built from the proposal: a visible moon (the night light comes from behind the front
     camera, so a disc there would rarely be seen), and barking (a synthesised bark risks
     sounding fake).
   - Attract-mode shots are fixed paths (`src/attract.ts`). The pup portrait now picks a clear arc
     and is pushed out of obstacles (session 10), but a pup running round a corner mid-shot can
     still be hidden behind the shed for a moment.
   - Petting is mouse/touch only (no keyboard equivalent). The eye squint is subtle at normal
     camera distances.
   - The fireflies' point size is capped at 64 px and they fade out within ~2 m of the lens.
10. **Session 9 (Christmas mode) follow-ups:**
   - User review in a browser; nobody has heard the new sounds (crunchy steps, snap, shake,
     "pumf" of the ball, hushed ambience).
   - Done: deeper snow for the grass (`0.092` in `grass.ts`), larger/brighter falling flakes
     (`snowfall.ts`, 7–18 mm, alpha 0.94, light ×1.25), Santa hat local-frame clamp (`santaHat.ts`,
     stops drooping over the face while sniffing), Low quality check (236 → 275 draws day / 199
     night, clean visuals & console), and `docs/ball-fetch-and-gaits.md` updated for `SNOW_PLAY` /
     shake / `shakeWeight` / footprints.
   - Done (pre-existing bug fixed): dark 2–3 px specks in the tree canopies were caused by smooth
     radial normals on 3-sided tree twigs facing away from the camera (`dot(viewNormal, viewDir) < 0`),
     driving GTAO's hemisphere integral to `0.0` and stamping onto the `noAO` leaves in front. Fixed
     in `quality.ts` (`createGtao`) by lifting `viewNormal` into the camera-facing hemisphere when
     `dot(viewNormal, viewDir) < 0.05`. Frozen-wind A/B confirms zero regressions on shed/yard/dog.
   - Cost with the mode on: GPU 1.10 → 1.24 ms day / 1.18 night (`cam=front` High), draws
     344 → ~405 (decor, hat, bulbs, snow, plus their shadow and AO passes). On Low: 236 → 275 day /
     199 night.
   - Switching on holds the picture ~0.36 s here while the Christmas shader variant compiles;
     expect longer on the 2016 MacBook.
   - Bricks along the drip line are only partly snowy (the ragged edge of `tjSnowOpen`).
   - Not built: a plaid scarf for the pup, a lit tree.
   - The front step and the brick rows under the front overhang stay bare (`ROOF_COVER`); the
     snow on the outer brick rows is a shader tint, so the paver joints still show.
   - A `__tj.snowState` debug export was added for testing (fine to keep).
9. **Session 8 follow-ups** (none blocking):
   - Trample trails barely read from the front camera (short dormant lawn, 3 cm texels, 7–10 m
     away). Options if the user wants them more visible: wider / stronger stamps, a ground tint
     under flattened grass, or a dew look. Not done: realism first.
   - Blowing leaves are 10–13.5 cm and read as specks at 8 m; the pup's chase tells the story.
   - Behaviour timings are guesses (`IDLE_AFTER` [14, 32] s in `dog.ts`, weights in
     `startIdleActivity`, nap lengths in `NAPPING`): expect tuning requests.
   - The nap-spot shade test models the tree crowns as spheres; dappled shade isn't modelled.
   - Not built: sniffing along the fence (the fence runs are out of the default cameras' view, so
     the sniff spots are the liriope, the shed and the blooms), camellia petals falling (the shrub
     is behind the front camera; dead oak leaves instead), dream twitches while asleep.
   - `sound.sniff` / `sound.sigh` were checked for errors and levels with the analyser only.
11. **Session 11 (rain) follow-ups:**
   - User review in a browser; nobody has heard the rain (hiss, patter, roof drumming, drips,
     splashy steps, the wet shake). Measured only: outside −29 dB RMS (dry yard −38), inside the
     shed −31 dB with the roof drumming on top, peaks ≤ 0.23. Knobs: the `rain * …` gains and
     `roofNear` in `soundscape.ts` `update()`.
   - Not built: the pup sheltering *inside* the shed with the doors open (session 46 added the
     separate indoor walk geometry; still needs behaviour and the climb past the open doors). It shelters at
     `ASIDE_DRY_POS` under the eaves instead. Also not built: wet-grass droop, rain on the window
     glass, drips from the tree canopy, puddle reflections of the shed (puddles mirror the sky IBL;
     `tjReflOcc` darkens them at grazing angles to stand in for the trees / fence).
   - Only the outer ~1.5 brick rows are out from under the roof, so the brick puddles are small;
     the lawn hollows (`POOLS` in `rainShader.ts`) carry the puddle look. Their places were picked
     for the front camera.
   - Cost (High, `cam=front`, GPU clocks were high that day so absolute numbers ran ~0.5 ms above
     §4's): rain on adds +0.15 … +0.39 ms (≈ +0.23) and 3 draws; the particles are within noise,
     nearly all of it is the wet shading. The pool shape has an early-out away from the hollows
     (it ran per grass vertex: that alone was ~0.3 ms).
   - Switching rain on holds the picture while the rain variant compiles (like Christmas mode).

7. Known limitations (product calls, see `docs/ball-fetch-and-gaits.md`):
   - While dragging, the ball floats ~100–150 px above the cursor from the front camera.
   - Door keep-outs are circles, not the leaves.
   - Doors wait for the pup only when opening, not when closing.
   - Only the dog's body blocks the ball.

## 3. Key technical facts & gotchas

**Rendering pipeline (`src/quality.ts`)**
- `QualityManager` always renders through the composer: Render → [GTAO] → [Sunbeams] → [DOF] → [Bloom] → Output, into a
  HalfFloat target. The canvas context uses `antialias: false`; MSAA (0/2/4) is on the HDR target.
- **Shader warm-up must compile against a render target.** `compileForComposer()` in `main.ts`
  compiles against a 1×1 HalfFloat target. `compileAsync` without a target compiles the canvas
  variants (tone-mapped, sRGB), which go unused.
- **GTAO's normal pre-pass** draws the scene with one override material.
  - Meshes that would draw wrongly opt out with `userData.noAO`: wind-animated grass, fur shells,
    tufts, leaf cards.
  - GPU-skinned meshes (dog body skin, head skin, harness) instead carry
    `userData.aoMaterial`: a skinned `MeshNormalMaterial` with `allowOverride = false`.
    `quality.ts` swaps it in around GTAO's `_overrideVisibility` / `_restoreVisibility`.
  - `noAO` alone does **not** suppress the final AO blend. Session 20: shells, cards and guard
    hairs keep opaque RGB/depth on covered samples but write **zero alpha** there via custom
    blending. MSAA resolves scene alpha to the fraction *not* covered by fur. Both the ordinary
    and bilateral GTAO blend shaders scale intensity by `tScene.a` from `readBuffer.texture`;
    GTAO copies into `writeBuffer` first. Don't sample the active draw target. `OutputPass`
    restores opaque alpha even with AO off. Direct-canvas doglab skips alpha writes around fur
    draws and restores the colour mask afterwards. Preserve the shader replacements on Three
    upgrades; check with AO on/off and a contrasting door edge behind the head.
- Half-res GTAO (High) uses a joint-bilateral upsample against a full-res `DepthTexture`. **Don't
  raise GTAO samples above 16:** 24 and 32 darken the far lawn by ~12 %.
- **Shadow scheduling:**
  - `shadowMap.autoUpdate = false`; each frame sets `needsUpdate`, either every frame or every 2nd
    with the `shadowHalfRate` knob.
  - No shadow update while `sun.intensity <= 0.01` (dusk).
  - three draws casters' far faces into the shadow map; the thin door leaves use `shadowSide: FrontSide` (session 36).
  - Never toggle `castShadow` to save work: it recompiles every lit shader.
  - Window glass casts no shadow (session 26), so the sun reaches the room with the doors shut too
    and the interior props always cast.
- **Interior light mask (`src/scene/interiorLightMask.ts`):**
  - The interior `PointLight` has no shadows. A patched `ShaderChunk.lights_pars_begin` multiplies
    `getPointLightInfo` by a Cyrus–Beck test of the shed shell.
  - Outside fragments see the light only through the window, the transom, the door lites (×0.85)
    and the open doorway.
  - The door opening is a shared-`Float32Array` uniform (`tjInteriorLight`) added to
    `ShaderLib.{standard,physical,lambert,phong,toon}`.
  - It assumes this is **the only PointLight**. It is installed first thing in `createShed`.
  - "Inside" means **the room**, not the outer wall box: fragments within the front wall's
    thickness (reveals, sashes, the recessed pediment) see the bulb only through the openings of
    the wall's **inner** face; fragments within the side / back walls' thickness below
    `wallTopY` (corner boards) see nothing. (The old outer-box test, with its +12 mm margin, lit
    the pediment steps and corner boards as dotted lines.)
- **Indoor skylight (same file):** also patches `lights_fragment_begin` and
  `lights_fragment_maps`. `tjSky = tjIndoorSky(pos, normal)` scales the hemisphere light, the
  **shadowless** directional lights (the fill; shadowed ones are skipped via
  `UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS`) and the IBL (`iblIrradiance`, `radiance`) inside
  the room, plus faces within the front wall that face the room or sit behind the closed
  leaves / lower sash / transom glass.
  - `tjInteriorLight.y` = `(1 − doorOpen) × (1 − INDOOR_SKY_DOORS_CLOSED)`: 0.2 skylight with the
    doors shut, 1.0 when fully open (so the doors-open interior view is unchanged).
  - With shadows off (Low) the sun counts as shadowless too, so it no longer leaks indoors.
  - Both uniform components default to 0, so a material missing the uniform sees closed doors
    and undimmed skylight.
- **`envMapIntensity` does nothing here.** For Standard / Lambert / Phong materials with
  `envMap === null` and a `scene.environment`, three r187 overwrites `envMapIntensity` with
  `scene.environmentIntensity` on every draw (`WebGLRenderer.js:2749`). Per-material IBL dimming
  needs an explicit `material.envMap` or a shader patch (as above). The old interior
  `envMapIntensity = 0.12` lines were dead and are gone.
- **Doorway stack:** the floor subframe stays 1 cm clear of the floor and the walls' bottoms;
  the door sill runs from the wall's inner face (where the plank floor ends) to `halfD + 0.045`,
  top at `door.bottomY + 0.004` (2 mm proud of the floor, 2 mm under the leaves). Don't put
  faces back on `y = floorTopY` or `wallBaseY`.
- **Draw calls matter on weak machines:** about 12 µs of CPU per draw. `mergeStaticMeshes`
  (`merge.ts`) merges static opaque meshes per material; the shed is still the largest draw
  source.

**Session 7 features**
- **Sound (`src/audio/soundscape.ts`):** Web Audio, including the recorded voice since session 19. The `AudioContext` is
  created by `setEnabled(true)`, which must first run inside a user gesture; a stored "on" waits
  for the first `pointerdown` / `keydown`. Off = `ctx.suspend()` (no CPU). The listener follows
  the camera; one-shots get their own `PannerNode` (`equalpower`, inverse distance,
  `EVENT_REF` 3 m). As of `75933e5`, `sampleWind` in `src/audio/wind.ts` uses slower,
  decorrelated drift for the air bed and canopy rustle. Hooks: `ball.onImpact`, `dog.onFootfall`,
  `dog.onLand`; panting / rub / doors / day / night come in through `update(dt, SoundFrame)`.
  The shed's effect on sound is in `src/audio/acoustics.ts` (session 35): buses `outdoor`, `room`, `shell`; route new
  one-shots through `at(pos)`, and pass `shell` for sounds of the building itself.
- **Day cycle (`main.ts`):** `setCycling(on)`; afternoon → night → afternoon in
  `CYCLE_SECONDS` 150 s (ping-pong, so "dawn" retraces the sunset). The sky IBL re-bakes every
  0.35 s while cycling (`lighting.update(elapsed, minBakeInterval)`), 0.12 s otherwise. The slider
  and preset buttons stop the cycle.
- **Fireflies (`src/scene/fireflies.ts`):** one `Points` draw, all motion and flashing in the vertex
  shader, HDR colour for bloom, `smoothstep(0.62, 0.86, t)` with the time of day, hidden by day. It is
  added to the scene before the warm-up compile, so its program is compiled while the loader runs.
- **Attract mode (`src/attract.ts`):** starts after 45 s with no input (`?attract=off|<seconds>`;
  off by default with `?debug` so automation stays deterministic). It is blocked by photo mode, a
  drag, petting, an open Quality panel and `prefers-reduced-motion`. It runs the day cycle and an
  invisible hand throws the ball in the "fetch" shot. Any input ends it: a window capture-phase
  listener calls `stopImmediatePropagation` (the waking click does nothing else), the camera flies
  back to the saved view (`camTween`), and the time eases back (`timeTween`).
- **Photo mode (`src/ui/photoMode.ts`, `src/dofPass.ts`):** `quality.setDof(on, focus, aperture)`
  inserts a `DofPass` before bloom. The pass reads the scene depth from the target the RenderPass
  drew into (`quality.ts` records it, since GTAO's swap can make that target the DOF write buffer)
  and blurs into its own target before copying out, so the depth texture is never sampled while
  bound. Depth textures go on the composer targets when half-res AO **or** DOF needs them
  (`syncSceneDepth`). `quality.capture(options)` renders a 64-frame still at up to
  3840 px (session 37, §1; MSAA dropped above 6 MP), snapshots with `toBlob`, restores the size
  before the encode finishes, and resets the adaptive-resolution EMA. Pause sets `frozen`: the sim
  gets `dt = 0` and `elapsed` skips the paused wall time (identical to before when never paused).
- **Dog interactions:** see `docs/ball-fetch-and-gaits.md` (Fetch behavior: Petting, Attention,
  Fetching by itself). The new state `BEGGING` is a rest state like `IDLE_STOOP` (sits, can be
  petted, the ghost thrower may throw from it). Self-fetch is opt-in in `createDogBehavior`, so
  the old tests and the node sim are unaffected unless they pass `selfFetchAfter`.

**Session 8 features** (details in `docs/ball-fetch-and-gaits.md`: "Idle activities",
"Lying, sleeping, sniffing", "Interactive grass and blowing leaves")
- **Idle activities (`dogBehavior.ts`):** new states `WANDERING`, `NAPPING`, `LEAF_CHASE`, plus
  zoomies with `freeZoomies` (no ball). Opt-in via `idleAfter` (like `selfFetchAfter`), so the old
  tests and the node sim are unchanged without it; self-fetch becomes one of the choices. The old
  path (`idleAfter` unset) is bit-identical: `/tmp/tjsim/fetchslide.ts` gives the same slide
  histogram on `bdb7918` and the working tree.
- **Switch:** `dog.setIdleActivities(on)` + `environment.leaves.enabled`; URL `?idle=on|off`; **off
  by default with `?debug`** (automation stays deterministic), on otherwise.
- **Poses (`dogSkeleton.ts` / `dogGait.ts`):** `createLiePose()` is a third blended pose
  (`lieWeight`); `sleepWeight` / `sniffWeight` / `sniffing` are additive head carriage. The neck
  bone's local position is now reset to rest every frame (sniffing slides it), which is identical
  when not sniffing. Dog meshes hash-identical to `doghash_postcleanup.json`.
- **Interactive grass (`trample.ts`):** rendered by `environment.trample.update(renderer, dt)` in
  `main.ts` before `quality.render`, outside the composer; it saves / restores the render target
  and `autoClear`. Stamps come from `dog.forEachGroundContact` (lawn only) and the rolling ball.
  It idles (no passes) ~56 s after the last stamp.
- **Blowing leaves (`blowingLeaves.ts`):** share the litter material, so no new shader program;
  the mesh is hidden (no draw) while no leaf is out.
- **Nap spots:** `pickNapSpot` in `main.ts` (analytic sun test against the shed box and crown
  spheres in `SHADE_CROWNS`).
- **Shared data:** `FALLEN_BLOOMS` and `SNIFF_SPOTS` live in `yard.ts`; `environment.ts` now reads
  the bloom positions from there (same values).

**Session 9: Christmas mode (`9e3fe48`)**
- **Switch:** `C` or `#btn-xmas` (top right); `localStorage` `tajmashed.xmas.v1`; `?xmas=on|off`
  for one visit (not saved). Off by default. `src/christmas.ts` owns it: eased amounts `weather`
  (4 s), `fall` (2.5 s), `cover` (55 s in / 9 s melt), `lights` (bulbs pop on in order), `decor`.
- **Zero cost when off:** all snow / glow shader code sits behind the define `TJ_XMAS`
  (`setXmasShaders(scene, on)` in `snowShader.ts` toggles it on every MeshStandard/Physical
  material and any flagged `userData.tjXmasAware`). Switching compiles the other variant with
  `compileAsync` while `xmas.holding` skips `quality.render` (the last frame stays up); the plain
  variant returns once everything has faded out. Hidden pieces are made visible for the compile
  (`prewarm()`), since `compile` uses `traverseVisible`.
- **Snow cover (`src/scene/snowShader.ts`):** patches `lights_pars_begin`,
  `lights_physical_fragment` (albedo / roughness / metalness / normal → snow on up-facing
  surfaces, patchy while building) and `lights_fragment_end` (the bulbs' glow). Shared uniform
  `tjSnow` = `snowState` (`snowUniforms.ts`: cover, lights-on progress, time, glow). No snow under
  the roof footprint + overhangs (`ROOF_COVER` in `dimensions.ts`, `underRoof()` in `yard.ts`).
  Opt-out define `TJ_NO_SNOW` (`excludeFromSnow`): dog, ball, grass, decor, roof snow.
  - `out` is a GLSL keyword (bit me once).
  - Render-target textures can't live in `ShaderLib` uniforms (`cloneUniforms` nulls them), so
    footprints are opt-in per material: `enableSnowPrints(material, trample.uniforms)` (lawn
    ground, bricks, step treads) wraps `onBeforeCompile` and keys the cache on the original key.
- **Footprints:** the trample field doubles as print depth; in snow (`xmas.printing`) it goes to
  1024² (`SNOW_RES`), recovers over 75 s (fade steps coarsen so half floats still move), and the
  pup stamps paw-sized prints on every surface (`forEachGroundContact(fn, snow)`).
- **Grass:** blades sink by `ENV_UNIFORMS.uSnow` × 9.2 cm (tall stalks poke through, rimed tips).
- **Lights (`xmasLights.ts`):** C9 bulbs along the front/back rakes and side eaves (`LIGHT_RUNS`,
  0.25 m spacing) + 22 garland minis; emissive only (the interior mask assumes one PointLight).
  The same run data generates `tjXmasGlowAt` (nearest few bulbs per run, normal-weighted) used by
  lit materials and the snowflakes. Colours / twinkle from the bulb index (`tjBulbLevel`).
- **Sky (`lighting.ts`):** `setOvercast(a)` blends an overcast palette into `setTimeOfDay`, sun ×0.3
  with softer shadow radius, hemisphere ×2.6, environment ×1.3, fog to 0.03–0.04.
- **Snow & puffs (`snowfall.ts`):** a 28 × 14 × 28 m wrapped box of flakes (count follows the grass
  density knob, max 9000), CPU puff pool (paws at speed, landings, the ball, shake spray), and the
  watched flake in the puff buffer's last slot.
- **Decor (`xmasDecor.ts`):** wreaths on the door leaves (children of `shed.doorLeaves`, clickable
  as doors), window garland, snowman at (3.05, 4.45) r 0.34 registered with
  `setYardExtraObstacles` (pup, ball, router and a sniff spot via `getSniffSpots()`), roof snow caps.
- **Pup:** `santaHat.ts` on `dog.headAttachment` (the head model), floppy tip as a damped pendulum
  clamped in hat-local space (`z <= -0.15`, `y >= 0.08`) so it stays out of the face when sniffing.
  Behaviour: `setSnowing(on)` adds `SNOW_PLAY` (go → watch a flake aimed at the nose → snap
  (`onSnap`) → savour / sniff → repeat 3–6 → shake) to the idle choices; naps go to the dry bricks
  (main's `pickNapSpot` returns null in snow) and end in a shake only if out in the open; 45 % of
  fetches end with a shake on the lawn. Gait: `shakeWeight` rolls head → pelvis at 4.6 Hz with lag,
  ears flung by the roll rate, tail joins. All RNG use is behind `snowing`, so the old paths are
  bit-identical. Debug: `fetch.startActivity('snow' | 'shake')`, `__tj.setChristmas(on, instant)`,
  `__tj.xmas.state`.
- **Sound:** `setSnow(cover)` hushes wind / leaves / birds and drops the crickets; crunchy footfalls
  and landings in snow, a snap, a shake (coat flaps + tag), the ball's "pumf".
- Fireflies × (1 − weather); blowing leaves off in Christmas mode.

**Session 10 (polish)**
- **Fireflies switch (`main.ts`):** `setFireflies(on, instant, save)`; `firefliesFade` eases on
  wall time (so it also fades while photo mode is paused) and multiplies the dusk ramp × (1 −
  Christmas weather) passed to `fireflies.update`. Off = `points.visible = false`, no draw.
- **Buried blooms (`environment.ts`):** `setSnowCover` lowers the fallen-bloom instances (indices
  from `fallenBloomsFrom`) by `smoothstep(cover, 0.3, 0.85) × 12 cm`, rewriting only their
  matrices' y when the sink changes.
- **Narrow HUD:** replaced by the compact layout, see `src/ui/hud.ts` (session 34).

**Session 11: rain mode (`src/rain.ts`)**
- **Switch:** `R` or `#btn-rain`; `localStorage` `tajmashed.rain.v1`; `?rain=on|off` for one visit.
  A remembered rain loses to a remembered Christmas at load; `?rain=on` wins. `setRain` /
  `setChristmas` in `main.ts` switch each other off. Eased amounts: `weather` (5 s in / 7 s out),
  `fall` (waits for the clouds; 3 s / 2.5 s), `wet` (16 s / 80 s), `puddles` (60 s / 45 s), and
  the pup's `coat` (soaks in 9 s out in the rain, dries over 180 s, a shake sheds 70 %).
- **Zero cost when off:** the define `TJ_RAIN` (`setRainShaders` → `setLitDefine` in the new
  `src/scene/shaderDefines.ts`, which Christmas's `setXmasShaders` / `excludeFromSnow` now use too,
  behaviour-neutral). Same compile-and-hold switching as Christmas (`rain.holding`).
- **Wet look (`src/scene/rainShader.ts`, `rainUniforms.ts`):** patches `lights_pars_begin` and
  `lights_physical_fragment` (runs before the snow patch) and appends to `lights_fragment_maps`
  (`radiance *= tjReflOcc` for puddles). Uniforms `tjRain` (wet, puddles, time, intensity) and
  `tjCoat` (pup) on `ShaderLib.standard` / `physical`. Out under the sky (`tjRainOpen`, the roof
  cover with a ±4 cm ragged edge) porous surfaces darken ×0.56 and roughness drops (0.16 up-facing,
  0.46 vertical). Defines: `TJ_NO_RAIN` (pup, ball), `TJ_RAIN_SOFT` (`markSoftWet`: all
  double-sided environment materials and the lawn soil: roughness ≥ 0.52, else wet grass and the
  soil between blades read as frost), `TJ_RAIN_PUDDLES` (bricks, step treads: noise puddles),
  `TJ_RAIN_POOLS` (lawn soil: the four `POOLS` hollows, filling from the middle), `TJ_WET_COAT`
  (dog materials with roughness ≥ 0.7: fur, shells, tufts, harness; ×0.6, roughness → 0.44).
  Puddles: flat water with two layers of raindrop rings (`tjPuddleNormal`), roughness 0.035.
  The grass sinks in the filled hollows (`grass.ts` vertex, `puddleGlsl()` shared).
- **Particles (`src/scene/rainfall.ts`):** streaks (16 000 instanced camera-facing quads, wrapped
  26 × 12 × 26 m box centred 7 m ahead of the camera, ≥ 1.3 px wide and faded by coverage, hidden
  under the roof; **`DoubleSide` matters**: single-sided, every quad was culled), drips off both
  side eaves (0.12 m apart, timed in the shader), splashes (Points: 2600 random sites re-hashed per
  cycle around the camera on roof / bricks / lawn heights from `tjGroundY`, plus one under each
  drip in sync), and a CPU spray pool (shake-off, paws, the ball). Soffit beams light the drops at
  night (`uSoffit` from `syncFixtureLights`). Streak / splash counts follow the grass density knob.
- **Sky (`lighting.ts`):** `setRain(a)`: a darker rain palette than the snow's, sun ×0.07 (barely a
  shadow), hemisphere ×2.25, fog 0.024–0.032, no stars. Fireflies × (1 − weather); blowing leaves
  off while it rains.
- **Pup:** see `docs/ball-fetch-and-gaits.md` ("In the rain"). `dog.setRaining`, `dog.setCoatWet`;
  shake on `settle()` when the coat is > 0.3; `ASIDE_DRY_POS` with the doors open; naps on the dry
  bricks (`pickNapSpot` null while raining or the lawn is wet). No RNG unless raining.
- **Sound:** `setRain(fall)`: hiss + rumble + a 4 s synthesised patter loop (outdoor bus) and a
  roof drumming loop (its own panner straight to the master, louder inside the shed), drips (plips
  at the eaves within 12 m), birds −92 %, crickets −75 %; splashy `footfall` / `land` /
  `ballImpact` (`wet`), a spray swish in `shake(pos, wet)`.
- Debug: `__tj.rain` (`state`, `coat`, `rainfall`), `__tj.rainState`, `__tj.coatState`,
  `__tj.setRain(on, instant)`.

**Settings (`src/settings.ts`)**
- Presets Low / Medium / High / Ultra plus per-knob overrides, stored in `localStorage` under
  `tajmashed.quality.v1` as `{ settings, userChosen }`.
- `?quality=` overrides the preset for one visit and is never saved.
- **Migration rule:** a stored blob missing a newer knob takes that knob from its own stored preset,
  so a saved "High" stays "High" (`sanitize()`). Do the same for any future knob.
- `detectGpu`: Safari's "Apple GPU" means High only when ASTC is supported (Apple Silicon);
  otherwise Low. Auto-adjust only ever steps down.

**Dog (`src/scene/dog*.ts`, design doc `docs/ball-fetch-and-gaits.md`)**
- **Model and fur:** an SDF goes through narrow-band marching cubes, with 2 LODs. The fur bake runs
  in 2 workers (`dogFur.worker.ts`) and falls back to the main thread; the fallback now rejects on
  error. Fur shells LOD by on-screen size.
- **Skinning:** custom GPU skinning (`injectSkinning`). `vFurRest` stays unskinned so the fur
  pattern never swims. Every skinned caster has a skinned `customDepthMaterial`.
- **Behaviour → gait → skeleton:**
  - `behavior.update(dt, t, ball, isJumping, cam, cb, gait.poseWeight)`. The 7th argument gates
    `mobility`, so the pup gets up from a sit or bow before it turns or walks.
  - Turning on the spot steps, driven by
    `stepSpeed = max(speed, |yawRate| × 0.3)`.
  - Turns are acceleration-limited (`YAW_ACCEL` 30 rad/s²).
- **Return climb** (doors closed): approach-dependent lower landing → `STEP_POS` → turn
  to the resting heading −0.82 → sit. No fixed takeoff point. See §1 for `stairYaw` and speed caps.
- **Behaviour RNG:** bound to `Math.random` when the behaviour is created, so patching
  `Math.random` in the page does not force a `happyKind`. Force rng values in the node sim
  instead.
- **Ball:** `BallController` in `ball.ts`. It drags along the terrace under the pointer, and
  `updateDragFromRay` must be called once at `pointerdown`. The dog's body is a `BallBlocker`.
- **Doors:**
  - `DoorState = boolean | number` (eased swing), and the keep-out circles grow from the hinges
    with it.
  - Opening waits up to 1.2 s while `dog.inDoorSweep()` is true.
  - The door's maximum swing angle is `DOOR_MAX_ANGLE` in `yard.ts`; `shed.ts` imports it.

**Three.js r187 notes**
- Don't go below `0.187`: `0.175`'s `ExtrudeGeometry` drops cap faces.
- `bumpScale` is screen-space normalized (~0.2–1.0). Avoid `bumpMap` on sub-pixel thin tubes
  feeding the HalfFloat + `UnrealBloomPass` chain.
- `diffuseColor.rgb` in fragment shaders is **linear**, not sRGB.
- `UniformsUtils.clone` copies typed arrays by reference: that is what makes shared uniforms work.

## 4. Performance baseline

RTX 3070 Ti, headless ANGLE/EGL, 1440×757 at 1×, adaptive resolution off, `cam=front`, GPU held at
max clock (`window.__load = 4`):

| Preset | Draws | GPU ms | Shadow pass ms |
|---|---|---|---|
| High | 336 | 3.1–3.3 | 0.72 |
| Medium | 190 (shadows every 2nd frame) | 2.02 | 0.29 |
| Low | 177–231 (alternating frames) | 1.63 | 0.13 |

- CPU in `quality.render()`: ~4.8–5.0 ms High, ~3.8 Medium, ~3.3 Low.
- Rig + AI (`dog.update`): 0.14–0.17 ms per frame.
- The indoor-skylight patch (session 6) costs ~1.5 % GPU at `cam=front` High (1.07 → 1.09 ms in
  `/tmp/tjvis/js/gpu.js`'s units); draw calls unchanged.
- Load (prod build via `vite preview`): ready ≈ 0.79 s, first paint ≈ 180 ms (inline splash in
  `index.html`).
- Bundle: ~929 KB main chunk (262 KB gzip) plus a 73 KB fur worker (session 7 added ~49 KB).
- Session 7 A/B against `f121345` (`gpu.js`, High): `cam=front` day 1.095 → 1.097 ms, 344 draws
  both; `cam=quarter&time=night` 0.885 → 0.885 ms, 326 → 327 draws (fireflies). Sound off costs
  nothing; photo-mode DOF and attract mode only run while on.
- Session 8 A/B against `bdb7918` (`gpu.js`, High, `?debug` so idle off): `cam=front` 1.097 →
  1.088–1.101 ms, `cam=pup` 1.137 → 1.134–1.148 ms (noise), draws unchanged (344 / 243). The
  trample pass costs ~0.03 ms GPU and ≤ 0.1 ms CPU per frame while active (outside `gpu.js`'s
  numbers). Bundle 929 → 951 KB.
- Session 9 (`9e3fe48`): bundle 951 → 996 KB (286 KB gzip). Mode off: GPU / draws unchanged.
  Mode on (`cam=front`): High 1.10 → 1.24 ms day / 1.18 ms night, 344 → ~405 draws; Low 236 → 275
  draws day / 199 night.
- Leaf shadow cost is pure fill. That's why trimming cards to their alpha hull and sorting casters
  toward the light helped (`foliage.ts`), and why a cheaper shader wouldn't.
- **Measurement caveats:**
  - At 60 fps NVIDIA lowers its GPU clocks, so render each frame k× to get stable timer readings.
  - Single readings are noisy (±0.5 ms): use medians of in-page on/off toggles.
  - `Emulation.setCPUThrottlingRate` has no effect under `--headless=new`.

## 5. Verification & tooling

**Session 20 — local only, `/tmp` can disappear.** From the repo root, use the Nix dev shell
if tools are missing. The checked-in tests plus the new local test files are the durable checks.
- **Use `/tmp/tj20/approaches.gif`** for the final left/front/right simultaneous replay.
  `/tmp/tj20/{left,center,right}/` has the individual `st*.jpg` and timing/position `st.log`.
  Their JSON scripts send him toward different yard points, then cancel the chase to trigger a
  return. They are not full fetch tests. `/tmp/tj20/review/climb.gif`, `final/steps.jpg` and
  the old `stairs.json` predate the second movement pass; the old trigger expects a right launch.
- `/tmp/tj20/portrait-compare.jpg` is the before/after coat comparison, originals in
  `{base,final}/portrait.png`; `2428.jpg`, `3534.jpg` are reference thumbnails. `base/` is a
  temporary baseline copy, **not** an active git worktree. `move6/{last.log,build.log,grid*}`
  is the final pass. Preview on 5190 and baseline on 5189 were stopped; 5180 was responding.
- Reproduction examples (use a fresh `OUT` dir, and distinct CDP ports for concurrent runs):

```sh
npm test
npx tsc --noEmit --noUnusedLocals --noUnusedParameters
npm run build
git diff --check
# If the local harnesses remain: runs.mjs imports ./src, so feed it on stdin from repo root.
node --input-type=module < /tmp/tj20/runs.mjs
CLICK=1 HZ=60 N=80 node --input-type=module < /tmp/tj20/runs.mjs
out=$(mktemp -d)
for hz in 20 60 120; do HZ=$hz node /tmp/tjstairs/grid.ts > "$out/grid$hz"; done
python3 -I /tmp/tjstairs/stats.py "$out/grid20" "$out/grid60" "$out/grid120"
node /tmp/tjstairs/fetch.ts
OUT="$out" PORT=9481 WIN=1120,850 LOGS=1 node /tmp/tjnew/run.mjs \
  'http://localhost:5180/?debug&cam=front&hud=hidden&quality=high' /tmp/tj20/left.json
# Full fetch smoke (4–5 min); /tmp/tj20/check.js is the four-throw subset.
PORT=9496 LOGS=1 node /tmp/tjprof/evalfile.mjs \
  'http://localhost:5180/?debug&cam=pup&quality=high' /tmp/tjprof/multifetch.js
```

**Dev servers**
- The user's own Vite server runs on **5173**; don't touch it.
- **5180** (`[::1]`) serves this repo's working tree for headless checks. It was left running, along
  with old servers on 5174–5176.
- A Vite server bound to `localhost` may listen only on `::1`, so use `http://localhost:<port>`.

**A/B against a commit**
1. `git worktree add --detach /tmp/tj-base <rev>`
2. `ln -s $PWD/node_modules /tmp/tj-base/node_modules`
3. In the worktree: `nix develop <repo> --command npx vite --port 5197 --strictPort` (5181 is taken)
4. Afterwards, stop the server and run `git worktree remove --force /tmp/tj-base`.

**Headless Chrome (real GPU):**

```
google-chrome --headless=new --no-sandbox --disable-gpu-sandbox --enable-webgl --ignore-gpu-blocklist \
  --use-gl=angle --use-angle=gl-egl --window-size=1440,900 --hide-scrollbars \
  --remote-debugging-port=PORT --user-data-dir=$(mktemp -d) about:blank
```

- Drive it over CDP: `Page.navigate`, `Runtime.evaluate({ awaitPromise, returnByValue })`,
  `Page.captureScreenshot`. Use distinct ports for parallel runs.
- Navigate to `about:blank` first, then wait until `#app` loses its `booting` class.
- `cam=interior` opens the doors on load: wait ≥ 6 s before taking interior shots.
- Wind and dog animation make run-to-run pixel noise; freeze the wind (`freeze.js`).
- Kill strays with `pkill -f "[t]jchrome-"`. Never `pkill -f` a pattern that appears in your own
  command line: it kills the shell.

**`?debug` API:** `window.__tj` exposes `renderer`, `scene`, `camera`, `controls`, `quality`,
`dog`, `environment`, `shed`, `getSettings`, `attract`, `photo`, `sound`, `fireflies`,
`leaves`, `trample`, `setCycling(on)`, `setTimeOfDay(t)`, `pickOfferSpot()`, `pickNapSpot(pos)`
and `fetch` (`dog.lastCommand` is the current gait command, incl. `petWeight` / `kickWeight` /
`lieWeight` / `sleepWeight` / `sniffWeight`; `dog.activity` e.g. `nap:sleep`):
- `fetch.getState()`, `fetch.dropBallAt(x, z)`, `fetch.startDrag(x, z)`, `fetch.moveDrag(x, z)`,
  `fetch.release()`, `fetch.setDebugPose(pose, speed?, phase?)`, `fetch.getDrawCalls()`,
  `fetch.startActivity('wander' | 'nap' | 'zoomies')`, `fetch.dropLeaf(x?, y?, z?)`,
  `fetch.setIdle(on)`.
- GPU stats: `q = __tj.quality; q.apply({ ...q.settings, adaptiveResolution: false });
  q.settings.showStats = true;` then read `q.stats.gpuMs`, `q.stats.drawCalls` and
  `q.stats.triangles`.

**Profiling harness: `/tmp/tjprof/`** (local only; may be gone after a reboot, recreate from these
notes):
- **Page drivers:**
  - `evalfile.mjs <url> <file.js>`: env `PRE` (script injected before load), `LOGS=1` (print the
    console), `WAIT`.
  - `shotsjs.mjs name:qs;qs ...`: env `BASE`, `OUT`, `PORT`, `WAIT`, `JS=freeze.js`; runs after
    boot with adaptive resolution off.
  - `pdiff.py <dirA> <dirB> names...`: per-pixel diff stats plus ×8 diff images.
  - `run.mjs`, `shots.mjs`, `seq.mjs` (screenshot sequences), `sheet.py` (contact sheets),
    `interact.mjs` (real mouse input), `doorseq.mjs`.
- **Regression checks:**
  - `doghash.js`: hashes of every dog mesh (fine and coarse LOD). Baseline:
    `doghash_postcleanup.json`.
  - `multifetch.js`: 16 scripted fetches, doors closed and open. Expect all caught and the pup
    home in ~8–17 s with a clean console. Takes 4–5 min: run it in the background.
- **GPU:** `shadowlib.js` (GPU timer around the shadow pass; `window.__load = k`), `abgpu.js`,
  `loadprof.mjs`, `readyt.mjs <url> <runs>` (median `tj:` boot marks).
- **Node simulation: `/tmp/tjsim/`.** `lib.ts` `makeSim(seed)` runs behaviour, gait and skeleton
  headless; `force([...])` forces rng values. `slide.ts`, `turn.ts`, `lev.ts`, `ret2.ts` and
  `bow.ts` measure planted-paw slide and lift. Run with
  `nix develop --command node /tmp/tjsim/x.ts` from the repo (it needs `node_modules` symlinked).

**Session 6 tooling: `/tmp/tjvis/`** (local only):
- `shoot.mjs name|query|tele ...`: like `shotsjs.mjs`, but each shot takes an optional telephoto
  `px,py,pz,tx,ty,tz,fov` (`js/tele.js`), which is how z-fighting shows up at normal camera
  distances. Env `BASE`, `OUT`, `PORT`, `WAIT`, `JS`.
- `js/coplanar.js` (run with `evalfile.mjs`): scans the live scene for overlapping, coplanar,
  same-facing triangles of different materials (z-fight candidates), with area and world
  position. Merged meshes lose their names, so it reports material colours.
- `glass.py <shot.png>...`: glazing / siding luminance relative to the white casing in a
  `cam=front` shot (photo baseline: glass ~0.01, siding ~0.5).
- `js/iso_{hemi,fill,point,sun,env}.js`: switch off one light source, for isolating what lights
  a surface. `js/gpu.js`: median GPU ms with frames rendered 3× (clock-stable).
- Reference photos downscaled (EXIF-rotated) in `/tmp/tjref/small/`.

**Session 7 tooling: `/tmp/tjnew/`** (local only):
- `run.mjs <url> <steps.json>`: CDP step driver. Steps are `{js}`, `{wait}`, `{shot}`,
  `{move|down|up: [x, y]}` (real mouse input), `{moveJs|downJs|upJs: expr}` (coordinates from
  the page), `{rub: [cx, cy, r, sec, hz]}` (stroking), `{key}`, `{save: expr, file}` (a data URL to
  a file). Env `PRE` (a script injected before load), `LOGS=1`, `OUT`, `PORT`, `WIN`. Chrome runs with
  `--autoplay-policy=no-user-gesture-required`.
- `audiotap.js` (as `PRE`): taps everything connected to the `AudioContext` destination into an
  analyser; `await __level(ms)` returns RMS / peak / four band levels.
- `petloop.js`: strokes the pup every frame via `__tj.dog.setPetting` (`window.__petMode =
  'head' | 'body' | 'still' | null`).
- Step files: `pet.json`, `petclose2.json` (kick close-up), `photo*.json`, `attract.json`,
  `selffetch.json`, `sound2.json`, `interact.json` (real-mouse ball drag + dog tap), `pause.json`.

**Session 11 tooling: `/tmp/tjr/`** (local only): step files for `/tmp/tjnew/run.mjs`: `r1`–`r9.json`
(rain day / night / quarter, bricks and eave close-ups, fetch in the rain, toggles and Christmas
exclusivity, shake, a state log of one fetch), `mf.json` (multifetch, add `&rain=on`),
`gpu_r.js` + `pre_rn.js` (gpu.js with rain on), `gpu_parts.js` (rain cost by part), `snd.json`
(rain levels with `PRE=/tmp/tjnew/audiotap.js`), `lowshot.json`, `w_*.json` (HUD widths).
**Careful:** editing a source file while a scripted run is going makes Vite reload the page and
breaks the run (it happened to a multifetch).

**Deploy:** `scripts/deploy-pages.sh` (`npm run deploy`, in the Nix shell) builds with
`--base=/<repo>/`, adds `.nojekyll`, and force-pushes a one-commit `gh-pages` branch to `origin`
(message `deploy: <source rev>`; it warns when the tree is dirty). Get explicit approval first.
Overrides: `BASE`, `REMOTE`, `BRANCH`. Live at https://mitchallain.github.io/tajmashed/.

**Session 10 tooling: `/tmp/tjp/`** (local only): `survey*.json`, `hat.json` (head close-ups
from four sides, Christmas on), `top.json` (top-down on the apron), `ff.json` (fireflies key and
storage), `att.json` (attract portrait with the pup behind the shed), `qp.json` (Quality panel
label click), `simab.sh` (node sims against `/tmp/tj-base`). Again: `pkill -f "vite --port 5181"`
killed its own shell; use `ss -ltnp` to find the PID instead.

**Session 9 tooling: `/tmp/tjx/`** (local only): step files `s1`–`s8.json` for
`/tmp/tjnew/run.mjs` (Christmas on/off, night, quarter, pup, snow play, shake, toggle timing),
`follow.js` (as `PRE`: `__follow(dx, dy, dz)` keeps the camera on the pup), `gpu_x.js` (gpu.js that
turns the mode on when `PRE="window.__XM=true"`), `noff.js` (hide fireflies for A/B). Node sims:
`/tmp/tjsim/snow.ts <seed> <secs>` and `/tmp/tjsim/idleR.ts` (idle.ts with `ROOT`). **Careful with
`pkill -f`:** twice this session the pattern also matched the running shell's own command line.

**Session 8 tooling: `/tmp/tjnew/idle/` and `/tmp/tjnew/lab.mjs`** (local only):
- `lab.mjs name:query ...`: screenshots of `doglab.html` (waits for its `done` title), e.g.
  `node lab.mjs lie:pose=lie sleep:pose=sleep sniff:pose=sniff` → `/tmp/tjnew/lab/`.
- Step files for `run.mjs` (all `?debug&idle=on` or `setIdle(true)`): `nap2.json` (camera follows
  a nap), `sleepclose.json`, `wander.json`, `leaf.json`, `zoom.json`, `petnap.json` (real-mouse
  stroke and click on a napping pup), `tr*.json` (trample stamps, readback, front-camera diff),
  `trcost.js` (trample CPU / GPU cost, for `evalfile.mjs`), `snd.json` (sniff / sigh levels).
- `/tmp/tjsim/idle.ts <seed> <secs>` (`V=1` for a state log): behaviour + gait with idle
  activities, a fake leaf and nap spot; reports NaN, out-of-yard, slide per state.
  `/tmp/tjsim/nose.ts <pose>` / `nose2.ts`: nose / chin heights for the lie / sleep / sniff
  carriage. `/tmp/tjsim/fetchslide.ts` (env `ROOT`): slide histogram over 8 seeds of fetches,
  for A/B against a worktree.
- **Vite dep cache:** the 5180 server once answered `504 Outdated Optimize Dep` for
  `three/addons` (another server had re-optimised the shared `node_modules/.vite`); session 8
  restarted 5180 with `--force`, which re-optimises that same shared cache, so the user's 5173
  server may need a page reload.

**Local, git-ignored:** `doglab.html` (excluded via `.git/info/exclude`), a 2×2 dog-only lab:
`?pose=sit|stand|playBow|lie|sleep|sniff|walk|trot|canter|gallop|jump&speed=&phase=&zoom=`, or `&phases=a,b,c,d`
for a phase strip. Its treadmill poses don't exercise the stop / idle-step paths. Session 12 added
`&focus=head` (four head close-ups: front, front 3/4, right side, high 3/4; use `zoom=3`).

**Session 19 tooling: `/tmp/tjbark/`** (local only): `cands.tsv` (Freesound CC0 search results:
id, user, hq preview URL, length, title; from scraping `freesound.org/search/?q=…&f=license:"Creative
Commons 0"`, no API key; previews are `cdn.freesound.org/previews/…-hq.mp3`), `raw/` (downloaded
previews, untrusted), `wav/` (48 kHz mono s16), `tools/analyze.py` / `detail.py` (segments, f0,
centroid, noise floor, reverb tail), `tools/env.py <wav> t0 t1 step` (RMS envelope), `tools/cut.py`
(builds `audition/`), `tools/sprite.py` (builds `out/tuck-vocals.wav` + `sprite.json`; encode with
`nix shell nixpkgs#ffmpeg -c ffmpeg -i out/tuck-vocals.wav -ac 1 -ar 44100 -c:a libmp3lame -b:a 128k
…`), `audition/index.html` (21 candidates), `live/snd.json` (session 18's level steps plus a
`decodeAudioData` onset check). Run python with `-I`; ffmpeg isn't in the devshell (`nix shell
nixpkgs#ffmpeg`).

**Session 18 tooling: `/tmp/tjp3/`** (local only): `base/` and `v1/`, `v2/` (node sim outputs at
`35a1417` vs the working tree, for `cmp`), `sim/expr.ts <seed> <secs>` (behaviour + gait with
expressions on and a scripted user grabbing / shaking / throwing / hovering / clicking: barks per
state, burst gaps, expression times, slide; `V=1` logs expression changes), `sim/scratch.ts`
(paw vs ear-root position in the sit + scratch; `SIDE=-1`), `audio/render.ts` (renders
`barks/burst/dream/yawn/growl.wav` and prints f0 / octave bands, `spec.ts`), `lab/` (doglab renders
with `cmd=`), `live/snd.json` (levels with `PRE=/tmp/tjnew/audiotap.js`), `live/vis.json`
(pup-cam scratch / scent / yawn / stalk / shake-the-ball / prey-shake sequence). `doglab.html`
gained `cmd={json}` (extra gait command fields held in the debug pose).

**Session 15 tooling: `/tmp/tjap/`** (local only): `base/` (doglab renders at `0fbb65e`),
`v1/`–`v4/`, `final/` (working tree), `live_base/` / `live_v4/` (fetch profile follow-cam,
`steps/fetch2.json`), `live_xmas|rain|night/` (`steps/portrait.json`: head portraits at home),
`crop.py`, `grid.py`, `sheet2.py` (crops, grids, A|B sheets), `cmp_final_head.png` /
`cmp_final_body.png`. `doglab.html` gained `focus=head2` (left side, photo-like 3/4 from above,
rear 3/4, eye-level near-side 3/4) and `earflip=<rad>` (rolls both ears out and freezes the dog).

**Session 14 tooling** (local only):
- `/tmp/tjflick/`: `detect.js` (as `PRE`: after each rAF callback reads 9 pixels of the default
  framebuffer into `__black`; alpha 0 = wiped canvas, alpha 255 black = rendered black; note it
  also flags frames where the app skipped drawing, which the browser doesn't show),
  `cast.mjs <url> <hookJs>` (CDP screencast of every composited frame; env `SECS`, `OUT`,
  `MAXW`/`MAXH`, `WIN`) + `dark.py <dir>` (dark-frame count): the ground truth for flicker;
  `natural.json` / `inraf.json` (adaptive steps on the real path), `soak.js` (4-min soak).
- `/tmp/tjlunge/`: `catch.ts` (node sim, 3 seeds × 8 static throws: ball-to-socket distance at
  the catch, `ROOT=` for A/B), `trace.ts` (per-frame lunge trace; env `AT=x,z`, `SEED`),
  `reach.ts` (socket / neck-base position at a held `lungeWeight` per speed; `LW=0` for none),
  `hook_side.js` (side-follow camera + on-page state label + throw, for `cast.mjs`; `__dist`,
  `__dy`, `__at`), `sheet.py` (contact sheets), `lunge_big2.png` (the reviewed lunge frames).
  Needs `node_modules` symlinked into the folder (done).
- `/tmp/tjrev/`: session 14 review renders (sit, stand, head, bow, lie, gallop, trot).

**Session 13 tooling: `/tmp/tjd_p2/`** (local only): `base/` (renders at `9846e82` with the
treadmill terrain fix patched in), `v1/`, `v2/` (working tree), `cmp_*.png` / `cmpv_*.png`
(side-by-side), `live/` + `live_sheet.png` (follow-camera fetch), `wag/` + `wag_sheet.png`
(excited wag from above), `steps/fetchside.json` and `steps/wag.json` (for `/tmp/tjnew/run.mjs`),
`tools/sbs.py` (side-by-side PNGs), `sim/spine.ts` (per gait over a stride: loin bend, trunk
pitch, head pitch / height, trunk length; `ROOT=` for A/B), `sim/tail.ts` (tail segment
elevation / yaw per pose), `sim/chirp.ts` (wag rate with a changing excitement at t0 = 0 / 60 /
300 s), `/tmp/tjsim/fsdbg2.ts` (needed a temporary `globalThis.__gd` hook in `dogGait.ts`, since
removed). `/tmp/tjnew/lab2.mjs` is `lab.mjs` with the viewport forced to 1200 × 900 (`lab.mjs`
captured 1200 × 757 and cut off the bottom row of panels). `doglab.html` gained `grid=CxR`
(panel grid), `n=` (evenly spaced phases), `view=front|left|rear`, `dt=` (time steps between
panels instead of phases) and `focus=legs&fz=` (a leg close-up). **Careful:** a second Vite
server on the base worktree (symlinked `node_modules`) re-optimised the shared
`node_modules/.vite` cache once (`RoomEnvironment`); the user's 5173 server may need a reload.

**Session 12 tooling: `/tmp/tjd_p1/`** (local only): `base/` (before renders), `a*/`, `final*/`,
`live*/` (scene shots), `steps/wx.json` (rain with a forced soaked coat via a `quality.render`
wrapper, Christmas, night at `cam=pup`), `steps/pant.json` (head-follow camera through a fetch:
open-mouth carry), `/tmp/tjprof/doghash_phase1.json` (new dog mesh hash baseline).

**URL params:** `cam=front|quarter|interior|pup`, `time=afternoon|golden|night`, `doors=open`,
`hud=hidden`, `quality=low|medium|high|ultra`, `debug`, `pos=x,y,z&tgt=x,y,z`, `cycle=1` (day
cycle on), `attract=off|<idle seconds>`, `idle=on|off` (idle activities and blowing leaves; off
with `debug` unless `on`), `xmas=on|off` (Christmas mode for one visit, not saved),
`fireflies=on|off` (for one visit, not saved; off by default), `rain=on|off` (for one visit).

**Keys:** `H` toggles the HUD; `Q` toggles the Quality panel; `M` sound; `W` whistle for Tuck; `P` photo mode (`P` / `Esc`
leave it); `C` toggles Christmas mode; `R` toggles rain; `F` toggles the fireflies.

## 6. Repository map

- `index.html`: inline splash (paints before JS), HUD markup.
- `src/main.ts`: async staged `boot()`, HUD, camera presets, URL params, pointer / OrbitControls
  handoff, the dog ↔ ball ↔ doors frame sync, the `?debug` API.
- `src/quality.ts`, `src/settings.ts`, `src/ui/settingsPanel.ts`, `src/ui/loader.ts`: render
  pipeline, presets and persistence, Quality panel, loading screen.
- `src/ui/hud.ts`: the compact layout (dock tabs, where the scene toggles live).
- `src/cameraFraming.ts`: lens and distance of the camera presets on narrow screens (pure).
- `src/pupPortrait.ts`: where the camera goes for photo mode's portraits (pure).
- `src/dofPass.ts`, `src/ui/photoMode.ts`: photo-mode depth of field, toolbar, pause and capture.
- `src/lightShafts.ts`: sunbeams in the shed (half-resolution march through the sun shadow map).
- `src/attract.ts`: attract mode (idle cinematic shots, invisible thrower).
- `src/pupFollowCam.ts`: the pup camera's follow (smoothed anchors, preferred offset, shed swing).
- `src/christmas.ts`: Christmas mode controller (eased snow/weather/lights/decor transitions,
  shader-variant switching, footprint switching).
- `src/rain.ts`: rain mode controller (eased weather / rain / wetness / puddles, the pup's coat,
  shader-variant switching).
- `src/scene/rainShader.ts`, `rainUniforms.ts`, `rainfall.ts`: the wet look, puddles and lawn
  hollows, the pup's wet coat; streaks, drips, splashes and spray.
- `src/scene/shaderDefines.ts`: switching a define on every lit material (Christmas and rain).
- `scripts/deploy-pages.sh`: build and publish to GitHub Pages.
- `src/audio/soundscape.ts`, `src/audio/wind.ts`: Web Audio graph and backyard wind modulation.
- `src/audio/acoustics.ts`: what the shed's walls, doorway and room do to sound (pure).
- `src/audio/vocalClips.ts`, `tuck-vocals.mp3`, `CREDITS.md`: the pup's recorded voice (CC0 barks,
  yawn, growl in one sprite) and how each play varies.
- `src/scene/fireflies.ts`: night fireflies.
- `src/scene/butterflies.ts`, `butterflyFlight.ts`: butterflies on sunny afternoons (the look; the flight, pure).
- `src/scene/dustMotes.ts`: dust motes in the shed's sunbeams.
- `src/scene/snowUniforms.ts`, `snowShader.ts`, `snowfall.ts`, `xmasLights.ts`, `xmasDecor.ts`,
  `santaHat.ts`: Christmas snow cover + footprints, falling snow & puffs, C9 & garland lights +
  surface glow, wreaths / garland / snowman / roof snow, pup Santa hat.
- `src/scene/trample.ts`: interactive grass and snow footprints (where the lawn is pressed flat or
  snow is dented).
- `src/scene/blowingLeaves.ts`: dead leaves blowing across the yard.
- `src/scene/dimensions.ts`: shed measurements (calibrated from `images/IMG_3781.heic`).
- `src/scene/shed.ts`: shed structure, bricks, steps, craftsman doors, transom, interior, soffit
  lights.
- `src/scene/roomShadows.ts`: the pup, ball and snowman as cones that shade the shed's light in the yard.
- `src/scene/interiorLightMask.ts`: keeps the interior light inside the shell and dims skylight
  indoors with the doors shut.
- `src/scene/interiorProps.ts`: dog bed, doormat, bowl, cord and gloves (pure geometry, vertex colours).
- `src/scene/merge.ts`: static mesh merging.
- `src/scene/textures.ts`: procedural canvas textures.
- `src/scene/lighting.ts`: sky, PMREM IBL, sun / moon / dusk.
- `src/scene/noise.ts`: PRNG, noise and the shared `ENV_UNIFORMS` (`uTime`, `uWind`).
  `uWind` is a hook kept for `freeze.js`.
- `src/scene/environment.ts`, `grass.ts`, `fence.ts`, `foliage.ts`, `trees.ts`: the backyard.
- `src/scene/yard.ts`: surfaces, collisions, router, doors.
- `src/scene/ball.ts`: drag, physics and drop guide.
- `src/scene/dogSkeleton.ts`: rig, IK and poses.
- `src/scene/dogGait.ts`: gaits, foot locking, jumps, springs.
- `src/scene/dogBehavior.ts`: fetch state machine and idle activities.
- `src/scene/mathUtil.ts`: `clamp` / `clamp01` / `lerp` / `smoothstep` / `wrapAngle` for the dog
  modules.
- `src/scene/dog.ts`: mesh, fur, skinning, wiring.
- `src/scene/dogFur.worker.ts`: the fur bake worker.
- `src/scene/dogHair.ts`: deterministic instanced guard-hair geometry; the shader lives in `dog.ts`.
- `tests/*.test.ts`: ball, dog behaviour/gait/hair/skeleton, audio, settings and yard. Pure modules import
  with explicit `.ts` extensions so `node --test` runs them directly.
- `docs/ball-fetch-and-gaits.md`: design reference for fetch, rig, gaits and behaviour (kept up to
  date).

## 7. Project goal, reference photos, preferences

Reference photos are in `images/`, which is git-ignored (local and personal):
- `IMG_3781.heic`: the primary shed and yard reference.
- `IMG_0576.jpeg`: facade proportions and cinderblock piers.
- `IMG_0579.jpeg`: transom, ridge cap and soffit lights.
- `IMG_0583.jpeg`: night shot with the soffit downlights.
- `View #7.5.JPEG`: CAD render showing side-wall depth.
- `IMG_2428.jpeg`: dog portrait.
- `IMG_3534.jpeg`: dog sitting, full body.

The dog is a scruffy black / white / grey terrier-corgi-beagle mix:
- feathered dark drop ears and a white blaze and beard;
- a black saddle and a black tail with a white plume tip;
- a denim-blue step-in harness with a copper-rose tag.

**User preferences:**
- Omit the white plastic stools, wooden bench, utility pole, tarps, and anything dilapidated.
- Keep the brick apron, gravel, liriope, lawn, trees, fallen pink camellias and the yellow-green
  ball.
- No fence run on the left side.

## Next Session Prompt

Read `HANDOFF.md` §1 and §1a, check `git status -sb`, then do the fence, doorframe, and tugging: Tuck sniffing along the fence, peeking round the doorframe, and tug / jump-snap play with the held ball, in that order. Make one commit per feature with tests and Chrome stills, and push to `master` (no deploy).
