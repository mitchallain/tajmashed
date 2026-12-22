# Session Handoff — Taj Ma-Shed (Three.js 3D Showcase)

## Start Here (Next Session)
**State:** `master` at the fifth session's cleanup commits (`a01e02d` fixes + a11y, the `chore: remove dead code…` commit right after it: dead code / docs). The fourth session's fixes are committed as `2ae47c3` (GTAO skinned pre-pass), `0ef46a2` (interior light mask) and `2cdb6c3` (gait + behaviour); each commit typechecks and passes its tests on its own. `TODO.md` is uncommitted: it has the user's own edits (don't commit them or tick boxes without asking). Checks on the working tree: `nix develop --command npm test` → **45/45**, `npm run build` clean, `tsc --noEmit --noUnusedLocals --noUnusedParameters` clean.

**Next steps, in order:**
1. The user still hasn't checked the fourth session's fixes by eye: `?cam=pup` (click the pup, drag the ball while it sits, throw it and watch it climb back), then `?time=night&cam=quarter`. They should tick the `TODO.md` boxes or say you can.
2. Then the old backlog below (MacBook test, etc.).

### What the fifth session did (2026-12-21)
- Committed the fourth session's work in three commits (above).
- `docs/ball-fetch-and-gaits.md` updated: `aoMaterial` pre-pass, turn-in-place stepping, pose gating / mobility, posing / sit hysteresis, jump touchdown locking, the two-hop return climb, `getSettings` in the `?debug` list. `package.json` gained `npm test` (`node --test tests/*.test.ts`).
- **Before/after check of the light mask** (`7e7d4b1` vs `2cdb6c3`, wind frozen): interior day / golden / night are unchanged (diff = GTAO edge noise only). At night the mask also removes the leak through the left wall onto the gravel and lawn beside the shed and onto the corner trims and rake (intended).
- **Cleanup pass (`a01e02d` + the `chore` commit after it):** five read-only reviews, then fixes on disjoint file sets. Bugs fixed:
  - The main-thread fur-bake fallback now rejects on error (it could hang `createDog` forever).
  - The drag guide no longer calls `computeLineDistances()` every frame (which made a new GPU buffer each frame).
  - The ball-blocker velocity guard no longer writes NaN.
  - Settings are no longer saved twice at boot (`clearSettings` / `firstVisit` removed).
  - Holding H or Q no longer auto-repeat toggles the HUD or panel.
  - GPU stats reset when the overlay is turned off.
  - The light-mask hook can't match `getSpotLightInfo`, logs `console.error` if it doesn't patch, and is idempotent on the chunk text.
  - `shed.ts` uses `DOOR_MAX_ANGLE` from `yard.ts` instead of its own copy.
  - Behaviour: `turnVel` is zeroed on in-flight frames (no stale turn rate after a hop). Gait: a stale `poseStep` is reset (it could pop a paw ~1.7 cm on an interrupted pose shuffle).
  - Accessibility: the hidden HUD is `inert`; the loader error is a `role=alert`; sliders have `aria-valuetext`.
- Dead code and allocation cleanup:
  - Removed: `TREES` collision circles (outside `YARD_BOUNDS`, never hit), the moss texture kind, `setGrassLodDistance`, `getBoneWorldMatrix`, unused `ShedController` members, `statWorst`, `jump.yaw`, the `crossed` card parameter, `ballHitTarget` (use `environment.ball.hitTarget`).
  - Hot-path allocations removed in gait, behaviour, `solveLeg` and gait parameters.
  - Shared helpers: `blendBoneMatrices`, `tailZone` exported from `dogSkeleton.ts`.
  - Stale comments fixed.
  - New test: `gait.poseWeight` (45 total).
- **Verified:** dog mesh hashes (`doghash.js`, fine + coarse LOD) bit-identical before/after; screenshots vs `2cdb6c3` with wind frozen (front, quarter, pup, night, golden, interior, doors open) differ only by GTAO noise and the tail wag; 16 scripted fetches all caught and the pup got home each time (8.7–17.2 s), console clean. Not checked by eye: the merged `@media (max-width: 900px)` CSS on a narrow screen.
- **Review items deliberately skipped** (could do later): shared `mathUtil.ts` for the four `clamp` / `smoothstep` copies; door-leaf / lite measurements duplicated in `interiorLightMask.ts` and step measurements duplicated in `shed.ts` / `yard.ts` / `dogBehavior.ts` (move into `SHED` in `dimensions.ts`); liriope clump positions duplicated in `environment.ts` / `yard.ts`; type-checking `tests/` (needs `@types/node` + `tsconfig` include); hint text not linked to controls in the Quality panel (`aria-describedby`) and row labels not clickable; `pnpm` in `flake.nix` though the repo uses npm; `MC_NARROW_BAND`'s dense reference branch; `polygonizePlain` computing unused fur attributes; front sheetrock transform (simplifying it isn't bit-identical).

### What the fourth session did (2026-12-21, committed as `2ae47c3`, `0ef46a2`, `2cdb6c3`)
Each issue was reproduced first, in headless Chrome or in a node simulation of `dogBehavior` + `dogGait` (scratch scripts in `/tmp/tjsim/`, see Profiling harness).
- **"The dog is see-through"**: GTAO's normal/depth pre-pass draws the scene with one override `MeshNormalMaterial`, which can't do our custom GPU skinning, so the skinned dog meshes were `noAO` (left out of the pre-pass). The AO of whatever was behind the dog (the step edge, the door sill) was then multiplied onto the dog's pixels, and you could see the step line through its legs. Fix: `createSkinnedNormalMaterial(skin)` in `dog.ts` (a MeshNormalMaterial with `injectSkinning`, `allowOverride = false`). Body skin, head skin and harness carry it as `userData.aoMaterial` instead of `noAO`. `quality.ts` swaps it in around GTAO's `_overrideVisibility` / `_restoreVisibility`, which bracket only the normal pass. Fur shells and tufts stay `noAO`. Side effects: the dog now gets real AO and leaves contact AO on the step. Two more programs compile on the first frame, the same way GTAO's own normal programs already do.
- **"Clicking the dog makes it levitate"**: in `dogGait.ts` the tippy-tap paw lift was added to `pawM` *before* the sit/bow pose writeback (`toWorld(pawM, leg.plant)`). Each frame the lift was saved into the planted paw, and the terrain term `bodyY += avg(plant.y) − rootY` then raised the whole body, up to about 20 cm above the step. It happened whenever taps started while the sit was still fading out (the click's 'wiggle', the post-hop wiggle, ANTICIPATING tippy taps). Fix: the taps are applied after the pose blend and never written back.
- **"The dog slides when you pick up the ball"** (several causes, all fixed):
  - The gait treated turning on the spot as standing still, so planted paws were dragged by the slip clamp or pinned to the pose. Now `stepSpeed = max(speedS, |yawRateS| × TURN_STEP_RADIUS 0.3)` drives the stride cycle, `moving` and the duty factor. `predictLanding` also leads the yaw by half a stance.
  - The behaviour turned at full rate instantly. `turnToward` now has an angular acceleration limit (`YAW_ACCEL` 30 rad/s², `turnVel`) and decelerates into the target heading.
  - The behaviour turned or walked while the body was still folded into a sit/bow. `behavior.update(..., poseWeight)` (new optional 7th arg, fed from the new `gait.poseWeight`) sets `mobility = 1 − smoothstep(0.03, 0.3, poseWeight)`, which scales turning and speed. It is forced to 1 in flight.
  - ANTICIPATING held a play bow / tippy taps while turning or trotting. It now poses only once stopped and facing the ball (`posing` hysteresis: start at err < 0.12 with `turnVel` < 0.15, keep until err > 0.9 or speed > 0.3). The ZOOMIES bow tease and the idle happy bow are gated on heading the same way.
  - The idle sit now has hysteresis (`sitting`: sits at err < 0.04, gets up at > 0.35).
  - Gait details: no slip clamp while standing posed; posed paws glide at most `POSE_GLIDE_SPEED` 0.3 m/s and lift in a small arc (`poseStep`); a paw still finishing a step lands on its posed spot; an over-stretched planted paw steps out instead of being dragged; idle re-centring steps can run on a diagonal pair at once.
- **"The animation getting back on the step needs work"**: the old single long leap from the lawn landed facing the door with the front paws over the riser. The pup then spun about 2 rad on the spot with its paws skating, and slid into the sit. Now (`RETURNING`, doors closed): steer to `CLIMB_FROM` on the bricks off the steps' right end, make a diagonal hop onto the low step at `CLIMB_MID`, pause 0.14 s, hop up to `STEP_POS` (landing heading ≈ −2.2), step round with the turn-in-place gait to the resting heading −0.82, then sit. Jump fixes in the gait:
  - Reach and tuck now settle by touchdown (u = 0.84), and the paws stay where they touch down. They used to ride the model frame, skid about 7 cm back, then snap to neutral at the end.
  - Hind push-off ends at u = 0.25 (was 0.3).
  - Airborne paws ease out from their lift-off spot (`jumpLiftU`).
  - Paws that were mid-stride when the jump started stay up (`jumpFromAir`) instead of snapping back to their old plant.
  - In flight the behaviour turns only after take-off (24 % of the hop).
  - Measured in the node sim, total planted-paw slide near the steps on a return dropped from 30–40 cm to 2–10 cm.
- **"Strange specular on the roof at night"**: the interior `PointLight` (no shadows) lit every outside surface that faced it, through the walls: the roof ribs, rake trim, eave returns, soffits, corner trims, and the step and pup through the closed doors. New `src/scene/interiorLightMask.ts`, installed first thing in `createShed`, patches `ShaderChunk.lights_pars_begin` so `getPointLightInfo` multiplies by `tjInteriorLightVisibility()`. That function is a Cyrus–Beck entry test of the shell (wall box + two roof planes + floor). Outside fragments see the light only through front-wall openings: the window, the transom, the door lites (×0.85), and the doorway × door opening. The door opening is a `tjInteriorLight` vec4 uniform added to `ShaderLib.{standard,physical,lambert,phong,toon}` with a **shared Float32Array** (`cloneUniforms` copies typed arrays by reference), set from `shed.update` via `setInteriorLightDoorOpening(eased)`. It assumes the interior light is the only PointLight. With the doors open, the light now spills out of the doorway onto the step and bricks.
- New tests (44 total): turn on the spot without slip, tippy taps don't ratchet, the hop landing doesn't skid. The old code fails all three (slid 0.63 m, rose 0.52 m, moved 44 mm). Also: the behaviour gets up before turning and doesn't pose while turning, and the return climbs in two hops (low step, then `STEP_POS`) and sits at the resting heading.

### Backlog
1. ~~User's new `TODO.md` items~~: all fixed in the fourth session and committed, awaiting the user's review. "Opening the doors should wait until the dog leaves the step" was done in the third session.
2. **Try it on the 2016 MacBook Pro** (user doesn't have it at hand right now). Check preset auto-detect in Chrome and Safari (an Intel Mac in Safari should start on **Low**: no ASTC), FPS with the stats overlay, and load time; tune `PRESETS` / `detectGpu`. Consider committing the profiling harness as `scripts/profile.mjs` first.
3. **More load time (optional).** Ready is ~0.79 s (prod, RTX). The main thread still waits ~250 ms at "Grooming the pup" for the body fur worker. Ideas: split the body bake across workers by z-slab, or cache the bake buffers in IndexedDB keyed by a build hash.
4. **Leaf shadows, further (optional, visual change).** After this session they cost ~0.58 ms at High (was ~1.67). A sparser shadow proxy on layer 1 (`sun.shadow.camera.layers.enable(1)`; three's `WebGLShadowMap` then uses the shadow camera's layers) with a dilated alpha map would cut more, but changes the dappling. Probably not needed.
5. Not worth doing now: dog router per-frame allocations; bundle splitting; a bark tube LOD (bark is only ~0.3 ms); sorting leaf cards per camera for the main pass (untested).
6. Remaining known limitations: see `docs/ball-fetch-and-gaits.md` (ball floats ~100–150 px above the cursor while dragging from the front camera; door keep-outs are circles, not leaves; doors only wait for the pup when opening; only the dog's body blocks the ball).

### What the last session did (2026-12-21, third session: `4996070`, `51b6f80`)
**Leaf shadow / foliage cost (lossless):**
- **Cards trimmed to their texture's alpha hull** (`alphaHullUV` / `computeAlphaHull` in `foliage.ts`): convex hull of every texel with alpha > 8 (+4 px margin), simplified to ≤ 8 vertices by extending neighbouring edges (only grows, stays inside the unit square), cached per texture. `createCardGeometry(w, h, crossed, outline)` builds each quad as that polygon on the same plane as the old bent quad (that quad only had vertices at x = ±w/2, so its surface is the plane z = −w/10 + 0.06y). Card area kept: live oak 36 %, right tree 46 %, camellia 69 %, background 42 %, pecan fern/moss 51–65 %. Every pass that rasterises cards (shadow map, depth pre-pass, colour) skips the transparent part. +~110k triangles (fans), no draw-call change.
- **Leaf casters sorted front-to-back toward the light** (`sortInstancesToward` in `foliage.ts`; `environment.syncSun` re-sorts when the sun/moon direction moves > ~6°, ~0.7 ms CPU for all ~10k instances). Matrices, instance colours and every instanced attribute (`aCanopyN`) are permuted together; the pre-pass child shares them. The shadow map is order-independent, but the GPU's coarse depth test then rejects most of the hidden crown.
- The leaf shadow cost was **pure fill** (solid untextured cards cost the same as alpha-tested ones; cost scales with shadow-map size), which is why trimming and ordering work and a cheaper shader wouldn't.
- Measured (RTX 3070 Ti, GPU held at max clock, see Profiling): High shadow pass 1.81 → 0.72 ms, whole frame 4.46–5.09 → 3.13–3.29 ms; Medium 2.38 → 2.02; Low 1.73 → 1.63 (front camera). Screenshots vs the previous build with wind frozen (afternoon, golden, night, top-down) differ only by GTAO noise and the dog.

**Ball / dog / door polish:**
- **Drag** (`ball.ts`): the ball follows the yard spot under the pointer (`projectRayToYard`, terrace-accurate: top step → low step → bricks → lawn) plus a grab offset taken at `pointerdown` (≤ 0.5 m), and floats `dragLiftFor(cameraY)` = 0.55 × camera height, clamped to [0.45, 1.15] m above the surface (front camera: 0.85 m). Picking up no longer lurches toward the camera, and from the front camera the drag gain is ~3–4× lower. `projectRayToDragPlane` was replaced; `updateDragFromRay` must be called once at `pointerdown` (it captures the offset and the lift), as `main.ts` already does.
- **Doors** (`yard.ts`): `DoorState = boolean | number`; collisions take the eased swing (`shed.doorSwing`), and the door keep-out circles grow from the hinges with it. `stepBallPhysics` turns the growing push into velocity (≤ 1.5 m/s), so a ball in the way rolls clear (one-frame moves ≤ ~0.1 m, were up to 0.4 m). The dog's movement collisions use the same swing (`dog.setDoorSwing`); planning still uses the open/closed state.
- **Doors wait for the pup** (`main.ts` `doorsWanted` / `doorOpenWait`): opening is held while `dog.inDoorSweep()` (pelvis, neck and head inside a leaf's swept sector + 0.16 m) for at most 1.2 s. The step-aside hop is brisker (turn 9 rad/s, ≤ 0.3 s, 0.42 s hop): the doors start ~0.43 s after the click, with zero frames of a moving leaf over the pup (checked frame by frame and in a screenshot sequence). Door toggles and drag clamps now use `doorsWanted`, not `shed.doorsOpen`.
- **Ball–dog collision**: `dog.ballBlocker` (pelvis → neck pill, radius 0.085, legs down to the ground, measured body velocity) is passed through `environment.update(dt, elapsed, doors, [dog.ballBlocker])`; the ball bounces off with restitution 0.35 plus the dog's velocity (≤ 4.5 m/s) and passes under a jumping dog. 16 scripted fetches (8 spots, doors closed and open) all caught, 0.8–4.0 s to catch; minimum ball–body gap while free 0.03 m.
- **Picking**: a ball hit ≤ 0.3 m behind the dog's hit box wins (`hitInteractive`), so a ball right beside the dog can be grabbed (verified at 4 spots where the box is hit first).
- `?debug` `__tj` now also exposes `shed`.
- New tests (39 total): terrace projection, lift-in-place pickup, door push spread over frames, dog-blocker bounce / pass-under, `inDoorSweep`, growing keep-outs, and the brisk step-aside landing clear of the sweep.

### Earlier 2026-12-21 session (second session)
- **`6d47199` Safari preset detection** (`src/settings.ts`): `detectGpu(gl, env?)` takes an injectable `{ touch, smallScreen }` (defaults to the browser's). Safari reports every Mac GPU as "Apple GPU". That now means High only if `WEBGL_compressed_texture_astc` is supported (Metal exposes ASTC only on Apple Silicon); otherwise it's an Intel-era Mac → Low. Iris and Radeon Pro can't be told apart there, and auto-adjust only steps down, so Low is the safe start. Tests with a fake GL in `tests/settings.test.ts`.
- **`3b90677`** The "Half-rate shadows" switch is disabled and greyed while Shadows = Off (`toggle(..., enabled)` in `settingsPanel.ts`, `.qp-row-disabled` in `style.css`); its value is kept.
- **`1492c98` Paw snap on stop** (`src/scene/dogGait.ts`): with `!moving`, planted paws stay. A paw mid-swing finishes its swing on a timer from its current progress (same arc, lift, `quick` and carpal fold, toward the predicted landing stored in the model frame). Idle re-centring steps use the same time-based swing (`beginIdleStep` / `stepIdleSwing`; `LegState` gained `idleTargetM`, `idleLift`, `idleQuick`, `idleRate`). Moving off mid-step turns it into a stride swing from the current paw position. A test in `tests/dogGait.test.ts` checks that the biggest one-frame paw drop at a stop is no larger than a normal swing's (the old code dropped ~3 cm and fails it). Verified by the unit test plus full fetch runs; not checked visually (the `doglab.html` treadmill poses don't use this code path).
- **`8dcad14` Horizon strip** (`src/scene/grass.ts`): the ground fades to a dark understory green from 2 m to 20 m beyond the grass rectangle (`FAR_START` / `FAR_END`), so the band between the fence and the backdrop ring reads as tree-line shade. The backdrop is unchanged.
- **`0f15dba` Dog fur bake in workers + shader warm-up fix:**
  - `dog.ts`: `polygonizeFurLodData` (typed arrays, `FurMeshData`) + `furMeshGeometry`; `computeHarnessLayout()` and `furPartSpecs()` are module-level; `bakeDogFur(parts)` runs in `src/scene/dogFur.worker.ts` (73 KB chunk). `startDogFurBake()` is called first thing in `boot()` and starts 2 workers (body | head + ears; one worker if `hardwareConcurrency < 4`). It falls back to the main thread, with a console warning, if `Worker` is missing or a worker throws. `createDog(fur)` awaits the bake and no longer takes a yield callback.
  - Boot order is now renderer → shed → yard → dog (loader labels "Brushing the tail" etc. are gone).
  - Dog geometry is **bit-identical** to the old in-thread bake (hashes of every dog mesh, fine + coarse LOD) for the worker, no-`Worker` and failing-worker paths.
  - **Shader warm-up bug fixed:** `compileAsync` with no render target compiled the canvas variants (tone mapped, sRGB), but the composer draws the scene into an HDR target (no tone mapping, linear output). The old warm-up therefore built 39 unused programs and the first frame compiled the real ones. `compileForComposer()` in `main.ts` compiles against a 1×1 HalfFloat target (68 programs, was 107). `warmUp()` compiles the shed/yard and `initTexture`s their textures while the fur workers run. **Any future warm-up must also compile against a render target.**
  - **Load (prod build via `vite preview`, RTX box, median of 7 reloads): ready 1.19 s → 0.79 s**; first frame ~300 → ~180 ms.
- Verified: screenshots of all camera presets vs the previous build (diffs = wind/dog animation + the intended far-ground change), fetch with doors closed and open (~12 s, console clean), Quality panel switch states.

### Current performance (RTX 3070 Ti, headless ANGLE/EGL, 1440×757 @ 1×, adaptive resolution off, `cam=front`, GPU held at max clock)
| Preset | Draws | GPU ms (before → after this session) | Shadow pass ms |
|---|---|---|---|
| High | 336 | 4.5–5.1 → 3.1–3.3 | 1.81 → 0.72 |
| Medium | 190 (shadow pass every 2nd frame) | 2.38 → 2.02 | 0.59 → 0.29 |
| Low | 177–231 (alternating frames) | 1.73 → 1.63 | 0.23 → 0.13 |

**Measurement caveat (new):** at 60 fps the GPU idles most of the frame and NVIDIA lowers its clocks to match the load, so GPU timer readings drift between page loads and shrink less than the work does. The numbers above render each frame 4× (`window.__load = 4` in `shadowlib.js`) to hold the clock at max. The older table's figures (High ~5.5, Medium ~3.3, Low ~3.1 ms) were taken without that and are not comparable. CPU in `quality.render()` was ~4.8–5.0 ms at High, ~3.8 Medium, ~3.3 Low (unchanged by this session; not re-measured).

Audit baseline before Batches A/B (High): 419 draws, 3.27M tris, GPU 5.6 ms, CPU ~5–5.9 ms. Other audit facts still valid: CPU ≈ 12 µs per draw (three.js `setProgram`/uniform upload), so on weak machines draw count matters as much as GPU time; trees −1.8 ms GPU, lawn −0.45, AO −0.4, MSAA −0.3, bloom −0.2; shed is the biggest draw-call source (229 draws); rig + AI (`dog.update`) 0.14–0.17 ms/frame; startup ready ~0.79 s prod (was ~1.2–1.3 s before the fur worker and warm-up fix); prod bundle 880 KB main chunk (244 KB gzip) + 73 KB fur worker. `Emulation.setCPUThrottlingRate` has no effect in `--headless=new` — don't trust throttled runs from the harness.

### Earlier 2026-12-21 session (audit Batches A/B)
**Batch A (`e14ad24`):**
- GTAO's normal pre-pass no longer re-renders the shadow map (it was rendered twice per frame).
- Interior props cast sun shadows only while the doors are open/opening (`setInteriorCastShadow` in `shed.ts`; casters found after merging by their interior-only cloned materials).
- `aria-pressed` on cam/time/Soffit/Interior Light (`setPressed()` in `main.ts` + initial values in `index.html`; not on Doors because its label already switches Open/Close). Camera presets jump under `prefers-reduced-motion`. DPR changes are caught by a per-frame `devicePixelRatio` compare in `renderFrame` (headless Chrome never dispatches resolution media-query `change` events, so `matchMedia` was unverifiable).
- HUD subtitle mentions fetch; removed dead `bounceBall`/`bounceInPlace`; `setGrassLodDistance` kept as a `?debug` hook; doc known limitations updated.

**Batch B (`3d22076`):**
- **Shadow scheduling** (`QualityManager.scheduleShadowUpdate`, `src/quality.ts`): `shadowMap.autoUpdate` is always `false`; each frame sets `needsUpdate` — every frame, or every 2nd frame with the new `shadowHalfRate` knob (Quality panel "Half-rate shadows"; on for Low/Medium, off for High/Ultra) — and never while `sun.intensity <= 0.01` (dusk band at t ≈ 0.72; the first lit frame afterwards always refreshes). Deliberately not `castShadow = false` at dusk: toggling it recompiles every lit shader. The RenderPass consumes `needsUpdate`, so GTAO's scene re-render never redraws shadows (the Batch A GTAO wrapper was removed as redundant). Measured: Medium GPU 4.66 → 3.27 ms, CPU 4.05 → 3.82; Low GPU 3.28 → 3.10, CPU 3.55 → 3.34.
- **Settings migration:** stored blobs without a newer knob take it from their own stored preset (else the detected tier), so a saved "High" stays "High" — `sanitize()` in `settings.ts`, covered by `tests/settings.test.ts`. Do the same for any future knob.
- **Half-res GTAO quality** (High): joint-bilateral upsample (`createBilateralBlendMaterial` in `quality.ts`, swapped in for GTAO's blend material only at half res; falls back to bilinear where no depth matches, e.g. fur/grass which are excluded from GTAO's pre-pass) using a full-res `DepthTexture` attached to the composer targets only while AO is half-res (`setSceneDepthTexture`; three resolves MSAA depth). Poisson-denoise radius halved at half res (6 → 3; it's in AO-target texels). Interior error vs a 64-sample full-res reference 0.85 → 0.60 (Ultra 0.45); most of the gain is the radius. **Don't raise GTAO samples above 16:** 24/32 darken the far lawn in front of the fence ~12% vs Ultra.

### Profiling harness (`/tmp/tjprof/`, may be gone — recreate)
- Added 2026-12-21 (4th session): `seq.mjs <url> <outDir> <setup.js|-> <n> <intervalMs>` (screenshot sequence after a setup script; env `CLIP=x,y,w,h`, `SCALE`, `PORT`, `AFTER`), `sheet.py out.png cols scale dir...` (contact sheet), `ret/setup.js` (fetch, then wait until the pup is RETURNING near the steps), `pick/setup.js` (grab and sweep the ball), `lev/*.js`, `see/one.js` (one fetch with a state trace). **The behaviour's rng is bound to `Math.random` at creation, so patching `Math.random` in the page does NOT force `happyKind`; force it in the node sim instead.** The node simulation lives in `/tmp/tjsim/`: `lib.ts` `makeSim(seed)` runs behaviour + gait + skeleton headless (with `force([...])` for rng values); `slide.ts`, `ret2.ts`, `turn.ts`, `lev.ts` and `bow.ts` measure planted-paw slide and lift. It needs `node_modules` symlinked; run with `nix develop --command node /tmp/tjsim/x.ts` from the repo. Don't `pkill -f` a pattern that appears in your own command line (it kills the shell); use `pkill -f "[t]jchrome-"`. `multifetch.js` takes ~4–5 min: run it in the background with output to a file.
- Added 2026-12-21 (3rd session): `shadowlib.js` (load via `PRELIB=shadowlib.js` in `run.mjs`: GPU timer query around `renderer.shadowMap.render` → `__shadowLib.measure()`, set `window.__shadowTimerOff = true` while reading `q.stats.gpuMs` because timer queries can't nest; `window.__load = k` renders each frame k× to hold GPU clocks), `abgpu.js` (shadow + total GPU, base vs working tree), `trimab.js` / `sortab.js` (in-page A/B of card trimming / light sorting), `freeze.js` (wind 0 via the shared `uWind` uniform, for pixel diffs), `shotsjs.mjs` (screenshots with `JS=` scripts run after boot), `pdiff.py` (per-pixel diff stats + ×8 diff images), `interact.mjs` (real-mouse drag + doors + door-ball checks via `Input.dispatchMouseEvent`; env `STEPS`, `BALLAT`, `TARGET`), `doorseq.mjs` (screenshot sequence after clicking Doors), `multifetch.js` (16 scripted fetches), `pick2.js` (ball-beside-dog picking).
- Added 2026-12-21 (2nd session): `loadprof.mjs` (reload under the sampling profiler, inclusive ms per function + `tj:` marks), `readyt.mjs <url> <runs>` (median `tj:` marks over reloads; compare prod builds via `vite preview`), `evalfile.mjs <url> <file.js>` (env `PRE` = script injected before page load, `LOGS=1` prints console), `doghash.js` (hashes of every dog mesh, fine + coarse LOD), `trees.js` / `leaves.js` (GPU cost by toggling tree parts), `fetchrun.js`, `panel.js`.
- Scripts: `run.mjs <base> <preset> <cam> 1 <script.js>` (evaluates a JS file on the page; env `EXTRA=&doors=open`, `REDUCED=1`), `shots.mjs name:qs;qs ...` (screenshots; env `BASE`, `OUT`, `WIN`, `PORT`), `ab.sh` (base on :5181 vs working tree on :5180, parallel), `sweep.mjs <url> <outDir> <sets.json>` (apply JS param sets on one page and screenshot each; env `SETTLE`), `console.mjs <url> <out.png>` (captures console/exceptions; env `JS`, `WAIT`), `err.py` (region error vs a reference image), `zoom.py` (side-by-side crops). Measurement scripts: `perfB.js`, `halfrate.js`, `dusk.js`, `a11y.js`, `dpr.mjs`, `batchA.js`, `draws.js`.
- A/B against an older commit: `git worktree add --detach /tmp/tj-base <rev>`, symlink `node_modules`, run `npx vite --port 5181 --strictPort` there; remove the worktree afterwards.
- Chrome: `google-chrome --headless=new --no-sandbox --disable-gpu-sandbox --enable-webgl --ignore-gpu-blocklist --use-gl=angle --use-angle=gl-egl --window-size=1440,900 --hide-scrollbars --remote-debugging-port=PORT --user-data-dir=$(mktemp -d) about:blank`; page target from `http://127.0.0.1:PORT/json/list`; drive `Page.navigate` / `Runtime.evaluate({ awaitPromise: true, returnByValue: true })` / `Page.captureScreenshot`. Use distinct ports for parallel runs.
- Navigate to `about:blank` first and wait for `!document.getElementById('app').classList.contains('booting')`, else you screenshot the previous view. The `interior` preset opens the doors on load: wait ≥ 6 s before comparing interior shots. Wind/dog animation makes run-to-run pixel noise (compare a repeat of the same build before calling a diff real). Once in ~40 parallel shots a canvas came out blank (page background `#0e141b`, likely a lost context with two GPU Chromes); never reproduced.
- GPU ms: `q = __tj.quality; q.apply({ ...q.settings, adaptiveResolution: false }); q.settings.showStats = true;` then `q.stats.gpuMs` (20-frame average via `EXT_disjoint_timer_query_webgl2`; single readings are noisy ±0.5 ms — use medians of in-page on/off toggles), `q.stats.drawCalls`, `q.stats.triangles`. Private members (`q.gtaoPass`, `q.setSceneDepthTexture`, `q.aoScale`) are reachable from JS for experiments.
- CPU per module: wrap `__tj.dog.update`, `__tj.environment.update`, `q.render` with `performance.now()` accumulators. Draws per pass: temporarily wrap `__tj.renderer.renderBufferDirect` for one frame. CPU hotspots: `Profiler.setSamplingInterval({ interval: 100 })`, `Profiler.start`, wait, `Profiler.stop`, aggregate self time.

---

## Previous Work: Interactive Yard Ball Fetch & Biomechanical Canine Gaits — merged to `master`
- Design reference (intent, modules, world facts, rig, gait table, behavior, decisions, known limitations): **`docs/ball-fetch-and-gaits.md`**. It supersedes the original spec/plan and execution ledger, which were removed after merge.
- Status: `nix develop --command node --test tests/*.test.ts` → 24/24; `nix develop --command npm run build` → clean. CDP (RTX/ANGLE, quality=high): full fetch ~9–12 s, 412 draws idle / ≤ 422 while dragging, console clean. Verified: carry fit, drop guide over brick/lawn/step, night shadows, doors-open fetch to `ASIDE_POS`, real-mouse drag + blur / pointercancel.
- Final-review fixes included: quick tap hops the ball in place; a ball resting on the steps is fetched by hopping onto the treads (doors open: from the doorway gap); an unreachable ball makes the pup give up after 12 s.

### Remaining
Superseded by the backlog in "Start Here" above (paw snap fixed in `1492c98`; MacBook test and product-call limitations remain).

### Tooling left in place (git-ignored / local only)
- `doglab.html` (excluded via `.git/info/exclude`): 2×2 dog-only lab. `?pose=sit|stand|playBow|walk|trot|canter|gallop|jump&speed=&phase=&zoom=` or `&phases=a,b,c,d` for a side-view phase strip. Serve with `nix develop --command npx vite --port 5180`.
- Headless GPU screenshots: `--use-gl=angle --use-angle=gl-egl` (fast); with `?debug`, `window.__tj.controls` + `window.__tj.fetch` let a CDP script aim the camera and drive the fetch. In the lab the first scissor viewport sometimes drops instanced fur shells (a lab artifact; a warm-up render was added).

### Architecture added
`src/scene/yard.ts` (surfaces, collisions, visibility router), `ball.ts` (drag/physics/guide), `dogSkeleton.ts` (25+2 bones, skin weights, IK, poses), `dogGait.ts` (gaits, foot locking, jumps, springs), `dogBehavior.ts` (fetch AI); `dog.ts` is now one GPU-skinned standing mesh (tail folded in, coat baked through the sit-pose skinning, `vFurRest` unskinned, skinned `customDepthMaterial`); `main.ts` handles pointer capture, the OrbitControls handoff, and the `__tj.fetch` debug API.


---

## 1. Performance / Loading / Settings Work (earlier commit)

### Loading
- `index.html` inlines the splash CSS + markup (shed line-drawing whose siding fills as stages complete; windows light up at the end). It paints at ~180 ms, before any JS; the HUD stays hidden (`#app.booting`) until ready.
- `src/main.ts` is an async `boot()`: each stage calls `loader.step(progress, label)` (`src/ui/loader.ts`), which yields one paint. `createEnvironment()` takes a yield callback for sub-steps; the dog's fur bake runs in workers (see Start Here). Shaders are warmed with `compileForComposer()` (`compileAsync` against an HDR target; parallel compile via `KHR_parallel_shader_compile`). Stage `performance.mark('tj:<label>')`s show up in DevTools.
- Dog marching cubes use a hierarchical narrow-band field (`MC_NARROW_BAND`, 8→4→2→exact blocks, Lipschitz bound 1.6, 2-cell edge margin). Output verified bit-identical to dense sampling for all parts and both LODs.
- Measured (4× CPU throttle, prod build): first paint ~180 ms (was blank until ~3.3 s); ready ~3.2 s.

### Quality settings (`src/settings.ts`, `src/quality.ts`, `src/ui/settingsPanel.ts`)
- Presets Low / Medium / High / Ultra + knobs: max pixel ratio, adaptive resolution, MSAA (0/2/4 on the HDR target), AO (off / half-res / full), shadows (off / 1024 / 2048 / 4096), half-rate shadows, bloom, grass density, fur detail (max shells), show frame rate (FPS, GPU ms via `EXT_disjoint_timer_query_webgl2`, draws, tris).
- All knobs apply live (no reload). Stored in `localStorage` key `tajmashed.quality.v1` as `{ settings, userChosen }`; values are sanitized on load.
- First visit: preset from the GPU renderer string (`detectGpu`: Intel HD/Iris/SwiftShader/mobile → Low, Radeon Pro 4xx/5xx & unknown → Medium, Apple M-series/RTX/modern discrete → High; Safari's "Apple GPU" → High with ASTC, else Low).
- `QualityManager` always renders through the composer (Render → [GTAO] → [Bloom] → Output); the WebGL context is created with `antialias: false`. Adaptive resolution scales DPR (×0.5–1) to hold ~42–56 fps; if still < ~22 fps at minimum resolution for 5 s and the user hasn't chosen settings, it steps the preset down and shows a toast.
- `?quality=low|medium|high|ultra` overrides for one visit (never saved). `?debug` exposes `window.__tj` (renderer, scene, camera, quality, dog, environment, getSettings). Keyboard: `Q` toggles the Quality panel.

### Optimizations (verified pixel-equivalent at Ultra vs the previous build, within animation noise)
- `src/scene/merge.ts` `mergeStaticMeshes()`: merges static opaque meshes per material/flags (skips transparent, custom-shader, instanced). Applied to the shed (door leaves merged inside their own pivots; `doorHitTargets` are now the pivots) and the fence. Draw calls 1,868 → ~440; shadow casters 430 → 76.
- Dog fur: shell count LOD from on-screen fur size (`updateLod`, ≥1.25 px per shell, floor = 30% of the Fur-detail max), plus a stride-2 coarse mesh (25% of the vertices) for skin + shells when a coarse cell is < 1.5 px. Front-view fur triangles 2.5M → ~0.1–0.2M.
- Grass: patches split into 4 m chunks (frustum culling; the interior view no longer draws the lawn), per-chunk distance LOD via shared-buffer draw ranges (full density within 6.5 m, ~1/d to 30%), with blades widened by 1/sqrt(fraction) so coverage/tone is preserved.
- Foliage: depth-only pre-pass (`prepassMaterial`, renderOrder −1, polygon offset) so leaf cards are shaded once per pixel instead of once per overlapping card.
- Bug fix: `interiorBulbMat` was being cloned by the interior env-intensity pass, so the bulb never glowed when Interior Light was toggled.

### Remaining hotspots / ideas
- See the backlog in "Start Here". Leaf shadow casting was the largest single GPU cost (~1.7 ms at High); card trimming + light-sorted casters cut it to ~0.6 ms. Bark LOD measured as not worth it.

## 2. Project Goal & Reference Photos
Interactive Three.js (r187, TypeScript, Vite) 3D showcase of the user's shed ("Taj Ma-Shed") modeled after `images/`:
- **`images/IMG_3781.heic`**: primary shed & yard reference (finished shed, dog on step, brick apron, lawn, fence, trees).
- **`images/IMG_0576.jpeg`**: straight-on construction shot showing facade proportions & cinderblock piers.
- **`images/IMG_0579.jpeg`**: close-up of gable transom, ridge cap, soffit lights.
- **`images/IMG_0583.jpeg`**: night shot with soffit downlights.
- **`images/View #7.5.JPEG`**: CAD render showing side-wall depth.
- **`images/IMG_2428.jpeg`** *(new, untracked)*: close-up portrait of the actual dog (scruffy shaggy black/white/grey-taupe terrier-corgi-beagle mix with flared feathered dark ears, narrow white blaze, radiating white mustache/beard, warm dark eyes, smiling black lower lip with tiny white lower teeth).
- **`images/IMG_3534.jpeg`** *(new, untracked)*: full-body sitting photo of the dog showing solid black saddle across back/flanks, snowy white chest ruff/front legs/belly/hind legs with light grey lower-leg freckling, thick bushy black tail with bright white curled plume tip, and dusty denim-blue patterned harness.

Standing preferences: omit white plastic stools, wooden bench, utility pole, tarps, and anything dilapidated. Keep brick apron, gravel, liriope, lawn, trees, fallen pink camellias, yellow-green ball, and no left-side fence run.

---

## 3. Repository Map (`src/`)
- `src/main.ts`, `src/style.css` — async staged boot, HUD, camera presets, URL params, interaction loop.
- `src/quality.ts` — `QualityManager`: post chain (`GTAOPass` + `UnrealBloomPass` + `OutputPass`), MSAA, shadows + shadow-map scheduling, half-res AO bilateral upsample, adaptive resolution, stats.
- `src/settings.ts` — quality presets, GPU detection, `localStorage` persistence.
- `src/ui/loader.ts`, `src/ui/settingsPanel.ts` — loading screen controller, Quality panel.
- `src/scene/merge.ts` — static mesh merging utility.
- `src/scene/dimensions.ts` — shed measurements calibrated from `images/IMG_3781.heic`.
- `src/scene/shed.ts` — shed structure, brick apron, river rock, steps, craftsman doors, gable transom, mitered eave returns, interior, soffit spotlights.
- `src/scene/textures.ts` — procedural canvas textures (siding, doors, roof, beadboard, brick face, gravel, LVP, sheetrock, rafters, sheathing, bark, cinderblock, ball).
- `src/scene/lighting.ts` — analytic sky shader, white-balanced PMREM IBL, sun/hemi/fill lighting, smooth dusk-to-moonlight transitions, deterministic starfield.
- `src/scene/noise.ts` — shared `mulberry32` PRNG, JS/GLSL value noise & fBM, lawn albedo GLSL, shared `ENV_UNIFORMS`.
- `src/scene/grass.ts` — procedural thatch ground + instanced wind-animated grass patches with exclusion rectangles.
- `src/scene/fence.ts` — weathered gray dog-eared cedar privacy fence (back & right runs only).
- `src/scene/foliage.ts` — procedural alpha-tested foliage textures, wind-swayed translucent materials, crossed cards.
- `src/scene/trees.ts` — tapered-tube procedural trees (`createHeroPecan`, `createLeafyTree`, `createPine`).
- `src/scene/environment.ts` — backyard assembly (lawn, liriope, fence, trees, camellias, leaf litter, backdrop ring, interactive ball).
- `src/scene/interiorLightMask.ts` — masks the unshadowed interior PointLight to the shed's shell + front openings (patched `lights_pars_begin`).
- `src/scene/yard.ts`, `ball.ts`, `dogSkeleton.ts`, `dogGait.ts`, `dogBehavior.ts` — fetch + gait modules (see `docs/ball-fetch-and-gaits.md`).
- `src/scene/dogFur.worker.ts` — module worker running `bakeDogFur(parts)` from `dog.ts` (fur meshes as transferable typed arrays).
- `src/scene/dog.ts` — SDF + narrow-band Marching Cubes (2 LODs) + up-to-28-shell clumped fur with distance LOD + alpha-tested hair cards (hand-placed + scattered scruff), step-in harness, `DogController` with lightweight `DogHitProxy`.

---

## 4. Previous Session (dog rebuild)
1. **Committed previous polish pass (`7df7fbb`):** `Polish scene visuals, fix rendering bugs, and optimize runtime performance`.
2. **Rebuilt `src/scene/dog.ts`.** A first pass read as a tall white-faced cavalier spaniel; it was then reworked against `IMG_2428.jpeg`, `IMG_3534.jpeg` and the dog in `IMG_3781.heic`:
   - **Build & pose:** long, low corgi-type body with short sturdy legs; relaxed sit with the back sloping ~25° to a rump on the ground, hind feet forward, tail lying on the step curled to the dog's left. `BODY_YAW = -0.82` sits the dog along the step (rump toward the hinge side, clear of the door); `HEAD_YAW = 1.0` turns the head to the viewer. Tail wag only sweeps away from the wall.
   - **Head:** rounded skull, medium muzzle, recessed small dark eyes (single catchlight), broad flattened nose. Grizzled black/silver crown, black eye patches, faint tan brow spots, thin grey-white blaze, white muzzle/beard/throat. Mouth closed under the beard (tongue still appears when excited).
   - **Ears:** thin drop-ear leather hanging below the jaw, turned slightly forward; long straight hair cards rooted on the flap surface (`earCenterX` + `surfaceRoot`), black roots → grizzled grey/silver/tan ends.
   - **Coat:** solid black saddle (back, flanks, rump, back of neck); white chest/legs/belly with grey roan ticking (heavier on legs); black tail with white last third.
   - **Fur rendering:** shell grizzle is now bidirectional (silver strands in dark fur, grey ticks in white fur). Hair cards are shaded with the skin normal (no flat "chips"). `scatterScruffCards` adds flyaway cards over every furred part using the bake colors/comb for a scruffy silhouette.
   - **Harness:** step-in style (tilted neck loop + sternum strap + girth strap) in denim blue with pale printed lettering; copper-rose tag at the neck strap.
3. **Scene polish:** `interior` camera preset centered on the doorway (clear of both door swings); `pup` preset retargeted for the new dog position; door/window glass opacity 0.5 → 0.62 so lites read darker like the photo.

---

## 5. Git, Build & Verification Notes
- **Branch:** `master`
- **Recent commits:**
  - (after `a01e02d`) `chore: remove dead code and hot-path allocations; refresh docs`
  - `a01e02d` `fix: bake fallback hang, per-frame guide buffer, stale state; a11y polish`
  - `2cdb6c3` `fix(gait): stop paw sliding, tippy-tap levitation and the rough step climb`
  - `0ef46a2` `fix(shed): keep the unshadowed interior light inside the shed`
  - `2ae47c3` `fix(dog): draw the skinned dog in GTAO's normal pre-pass`
  - `7e7d4b1` `docs: refresh handoff after the third 2026-12-21 session (leaf trimming, fetch polish)`
  - `51b6f80` `fix(fetch): lift-in-place ball drag, doors wait for the pup, ball-dog collision`
  - `4996070` `perf(foliage): trim leaf cards to their alpha hull; sort leaf casters toward the light`
  - `0f15dba` `perf(load): bake dog fur in workers; compile shaders for the composer target`
  - `8dcad14` `fix(env): fade the ground beyond the yard into tree-line shade`
  - `1492c98` `fix(gait): finish mid-swing steps when the dog stops instead of snapping paws down`
  - `3b90677` `ui(quality): disable the half-rate shadows switch when shadows are off`
  - `6d47199` `fix(settings): treat Safari's "Apple GPU" as Apple Silicon only with ASTC`
  - `3d22076` `perf: half-rate/dusk shadow scheduling, edge-aware half-res GTAO` (Batch B)
  - `e14ad24` `perf/a11y: skip duplicate GTAO shadow pass, gate interior shadow casters on doors` (Batch A)
  - `e4bd660` `docs: drop references to removed local tooling` (after the ball-fetch / gaits merge)
  - `Add loading screen, persisted quality settings, and performance optimizations`
  - `7317d40` `Rebuild dog to match reference photos; polish cameras and glass`
  - `7df7fbb` `Polish scene visuals, fix rendering bugs, and optimize runtime performance`
  - `d8cbd10` `Initial commit: Taj Ma-Shed Three.js 3D showcase`
- **Build/typecheck/tests:** `nix develop --command npm run build` (`tsc --noEmit && vite build`) passes cleanly; `nix develop --command npm test` → 45/45 on the working tree (ball, dogBehavior, dogGait, dogSkeleton, yard, settings).
- **Dev servers:** User's own Vite dev server runs on port `5173`. Leftover screenshot Vite servers from earlier sessions were still running on `5174`–`5176` (not stopped); `5174` serves this repo's working tree. A Vite server on `5180` (`[::1]`, this repo's working tree) was used for the 2026-12-21 profiling and was left running; the temporary base servers (`5181`, and `vite preview` on `5182`/`5183`) were stopped and the `/tmp/tj-base` worktree removed. In the third session `5181` was reused for a base worktree and again stopped/removed; `5180` is still running. Note: a Vite server bound to `localhost` may only listen on `::1`, so use `http://localhost:<port>` rather than `127.0.0.1` for freshly started servers.
- **URL params:** `cam=front|quarter|interior|pup`, `time=afternoon|golden|night`, `doors=open`, `hud=hidden`, `quality=low|medium|high|ultra`, `debug`, `pos=x,y,z&tgt=x,y,z`.
- **Real-GPU headless profiling:** `--use-gl=angle --use-angle=gl-egl` runs on the RTX 3070 Ti with `KHR_parallel_shader_compile` and GPU timer queries. A CDP harness (launch Chrome with `--remote-debugging-port`, `Runtime.evaluate` against `window.__tj`, `Profiler.start/stop`, `Emulation.setCPUThrottlingRate`) was used for timings; it lived in `/tmp` and is easy to recreate.
- **Headless Chrome screenshot command** (run ≤2 concurrently under SwiftShader):
  ```bash
  timeout 90 google-chrome --headless=new --no-sandbox --disable-gpu-sandbox \
    --enable-webgl --ignore-gpu-blocklist --use-gl=angle --use-angle=swiftshader \
    --window-size=1280,840 --virtual-time-budget=15000 --hide-scrollbars \
    --screenshot=/tmp/out.png "http://127.0.0.1:5174/?hud=hidden"
  ```
- **Dog iteration tip:** a dog-only lab page (2x2 grid of views, canonical pose) made iteration ~5s/shot vs ~15s for the full scene; it was deleted after use and is easy to recreate (`createDog()` + RoomEnvironment PMREM + NeutralToneMapping, zero `DogBodyRig`/`DogHeadPivot` yaw).
- **Three.js r187 notes:**
  - Do not downgrade below `0.187` (`0.175` `ExtrudeGeometry` drops cap faces).
  - `bumpScale` is screen-space normalized (`~0.2–1.0`); avoid `bumpMap` on sub-pixel thin tube geometry feeding a HalfFloat + `UnrealBloomPass` pipeline.
  - Remember `diffuseColor.rgb` inside Three.js fragment shaders is in **linear** color space (not sRGB).
