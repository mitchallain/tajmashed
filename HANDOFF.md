# Session Handoff — Taj Ma-Shed (Three.js 3D Showcase)

## Start Here (Next Session)
**State:** `master`, tree clean apart from this handoff's own commit. Last code commit `0f15dba`. `nix develop --command node --test tests/*.test.ts` → 32/32, `nix develop --command npm run build` clean, `tsc --noEmit --noUnusedLocals --noUnusedParameters` clean.

**Next task: pick from the backlog below with the user before editing.** Item 1 needs the user's machine. Items 2 and 5 need product decisions.

### Backlog
1. **Try it on the 2016 MacBook Pro.** Check preset auto-detect in Chrome and Safari (Safari on an Intel Mac should now start on **Low**: no ASTC), FPS with the stats overlay, and load time. Tune `PRESETS` / `detectGpu` from the results. Consider committing the profiling harness as `scripts/profile.mjs` first (`readyt.mjs` + `perfB.js` cover load time and frame cost) so the same numbers can be collected there.
2. **Leaf shadow cost (product call, visual change).** Foliage costs ~2.1–2.5 ms GPU at High, of which **~1.4 ms is leaf shadow casting** (5 caster meshes, alpha-tested, into the 4096 map every frame). Options: a sparser leaf shadow proxy on its own layer (the shadow camera renders layer 1, the main camera doesn't; originals `castShadow = false`), or refresh foliage shadows at half rate only. Bark is only ~0.3 ms (366k tris), so **a bark tube LOD is not worth doing** (measured).
3. **More load time (optional).** Ready is ~0.79 s (prod, RTX). The main thread still waits ~250 ms at "Grooming the pup" for the body fur worker. Ideas: split the body bake across workers by z-slab (marching-cubes vertices on slab faces need welding, and coarse LOD slabs must align to even k), or cache the bake buffers in IndexedDB keyed by a build hash.
4. Not worth doing now: dog router per-frame allocations (`yard.ts` `nextWaypointAroundShed`, `segmentHitsBox`; all of `dog.update` is 0.15 ms); bundle splitting.
5. Product calls (unchanged known limitations, see `docs/ball-fetch-and-gaits.md`): pickup lurch / drag sensitivity from the low front camera; ball pushed up to ~0.4 m when the doors open over it; step-aside hop clips the opening right leaf; no ball–dog collision.

### What the last session did (2026-12-21, second session)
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

### Current performance (RTX 3070 Ti, headless ANGLE/EGL, 1440×757 @ 1×, adaptive resolution off, `cam=front`)
| Preset | Draws | GPU ms | CPU in `quality.render()` |
|---|---|---|---|
| High | 341 (355 doors open) | ~5.5 | ~4.8–5.0 |
| Medium | 249 (shadow pass every 2nd frame) | ~3.3 | ~3.8 |
| Low | 177–236 (alternating frames) | ~3.1 | ~3.3 |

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
- See the backlog in "Start Here". Trees remain the largest GPU cost (1.8 ms of ~5.5 ms at High), mostly leaf shadow casting; bark LOD measured as not worth it.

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
- **Build/typecheck/tests:** `nix develop --command npm run build` (`tsc --noEmit && vite build`) passes cleanly; `nix develop --command node --test tests/*.test.ts` → 32/32 (ball, dogBehavior, dogGait, dogSkeleton, yard, settings).
- **Dev servers:** User's own Vite dev server runs on port `5173`. Leftover screenshot Vite servers from earlier sessions were still running on `5174`–`5176` (not stopped); `5174` serves this repo's working tree. A Vite server on `5180` (`[::1]`, this repo's working tree) was used for the 2026-12-21 profiling and was left running; the temporary base servers (`5181`, and `vite preview` on `5182`/`5183`) were stopped and the `/tmp/tj-base` worktree removed. Note: a Vite server bound to `localhost` may only listen on `::1`, so use `http://localhost:<port>` rather than `127.0.0.1` for freshly started servers.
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
