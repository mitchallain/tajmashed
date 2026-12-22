# Session Handoff — Taj Ma-Shed (Three.js 3D Showcase)

## Start Here (Next Session)
**Batch A is done (uncommitted on top of `e4bd660`, see "Batch A — results").** Next: Batch B — confirm the P2 option (a/b) with the user first — then the rest.

### Batch A — results (2026-12-21)
- A/B in the same harness (HEAD on a temp worktree vs working tree, `quality=high&cam=front`, doors closed): **draws 419 → 341, shadow draws 137 → 59, tris 3.27M → 2.86M, CPU in `quality.render()` 5.6–5.9 → 4.8–5.0 ms, GPU 5.5 → 5.2–5.5 ms.** Doors open: 355 draws / 73 shadow draws (the 14 interior casters come back).
- Screenshots (front / quarter / pup / interior / night / golden interior / golden 3/4 doors open) match HEAD within run-to-run animation noise; golden interior sun-patch shadows unchanged.
- P3 is implemented as `setInteriorCastShadow` in `shed.ts`: casters are found after merging by their interior-only cloned materials; on while `doorsOpen || doorOpenProgress > 0`.
- V5 DPR: switched from the suggested `matchMedia` re-arm to a per-frame `devicePixelRatio` compare in `renderFrame` — headless Chrome flips `matches` under `Emulation.setDeviceMetricsOverride` but never dispatches `change`, so that path was unverifiable; the poll was verified (2× → 1.5× now resizes, HEAD stays at 2×).
- `aria-pressed` added to cam/time/Soffit/Interior Light (HTML initial values + `setPressed()` in `main.ts`). **Not** on Doors: its label switches Open/Close Doors, and a changing label plus `aria-pressed` reads as "Close Doors, pressed".
- `setGrassLodDistance` kept (debug-only) pending the user's call.
- Harness additions in `/tmp/tjprof/`: `run.mjs` (`EXTRA=&doors=open`, `REDUCED=1`), `shots.mjs` (`BASE`, `OUT`, `WIN`, `PORT` env), `ab.sh`, `batchA.js`, `a11y.js`, `dpr.mjs`.

### Audit baseline (measured; use these as before-numbers)
Headless Chrome on the RTX 3070 Ti (`--use-gl=angle --use-angle=gl-egl`), `?debug&quality=high&cam=front`, 1440×757 @ 1×, adaptive resolution forced off:
- **GPU 5.6 ms, CPU in `quality.render()` ~5 ms, 419 draws, 3.27M tris.** CPU per draw ≈ 12 µs (three.js `getParameters`/`setProgram`/uniform upload dominate the CPU profile), so on weak machines draw count matters as much as GPU time.
- Draws per pass: main 176, shadow 138 (= 69 casters × 2, see P1), GTAO normal pre-pass 88, post-process quads 17.
- GPU saved by hiding/disabling each part: trees −1.8 ms (32%), shadow map autoUpdate off −0.9 ms (and −1.3 ms CPU), lawn −0.45 ms, AO −0.4 ms, MSAA 0 −0.3 ms, bloom −0.2 ms. Shed hidden: −229 draws / −2.7 ms CPU (it is the biggest draw-call source).
- **Rig + AI CPU (`dog.update`) = 0.14–0.17 ms/frame** → the < 0.4 ms budget is met on this machine (previously "unmeasured"; update `docs/ball-fetch-and-gaits.md` known limitations). `environment.update` 0.02 ms, LOD updates 0.02 ms.
- Startup (dev server, unthrottled): ready at ~1.3 s; `Grooming the pup` (dog body bake) 470 ms, first frame (`Opening the doors`) 259 ms, `Starting the renderer` 126 ms.
- Prod bundle: one 874 KB JS chunk (242 KB gzip), mostly three.
- `tsc --noEmit --noUnusedLocals --noUnusedParameters` is clean.
- `Emulation.setCPUThrottlingRate` had no visible effect in `--headless=new` (numbers identical); don't trust throttled runs from that harness.

### Batch A — low-risk, quick (do first)
1. **P1 · GTAO re-renders the sun shadow map every frame.** `GTAOPass`'s normal/depth pre-pass calls `renderer.render(scene)`, and with `shadowMap.autoUpdate` true three re-renders all shadow maps (every shadow draw appears twice per frame). Fix in `createGtao()` (`src/quality.ts`): wrap `pass.render` so `renderer.shadowMap.autoUpdate` is `false` during it and restored after (`try/finally`). The RenderPass already updated the map this frame. Verified via monkeypatch: **419 → 355 draws, −0.4 ms CPU**, no visual change expected.
   ```ts
   const baseRender = pass.render.bind(pass);
   pass.render = (...args: Parameters<GTAOPass['render']>) => {
     const sm = this.renderer.shadowMap; const au = sm.autoUpdate; sm.autoUpdate = false;
     try { baseRender(...args); } finally { sm.autoUpdate = au; }
   };
   ```
   (If the shadow `setShadows` path sets `needsUpdate = true`, make sure that flag is consumed by the RenderPass render, not the GTAO one — RenderPass runs first, so it is.)
2. **P3 · Interior shadow casters.** `Interior` group: 12 + 4 meshes cast sun shadows (shelves, bins, etc., `src/scene/shed.ts` ~1593–1900) although the closed walls already block the sun. Toggle their `castShadow` with the doors (`setDoorsOpen` in shed.ts) — light only enters through the doorway when open (window glass casts shadows). Expect ~−16 shadow draws (−8 after P1). Check the doors-open interior view at golden hour for missing sun-patch shadows.
3. **V2 · HUD subtitle doesn't mention fetch.** `index.html` `.subtitle`: "Click doors to open · Click the pup to say hi · Drag to orbit" → add "Drag the ball to play fetch" (keep it one line at 1440 px; check narrow widths).
4. **V5 · Accessibility / small UX.**
   - Camera (`[data-cam]`) and time (`[data-time]`) pill buttons toggle `.active` only; also set `aria-pressed` (the Quality panel already does) — `goToPreset`, `setTimeOfDay`, the `?cam=` init path in `src/main.ts`; Doors / Soffit / Interior Light toggles likewise.
   - Camera tween ignores `prefers-reduced-motion`: jump (duration 0) when it matches.
   - DPR changes (window dragged to another monitor) don't trigger `quality.resize()`; listen to `matchMedia(`(resolution: ${devicePixelRatio}dppx)`)` change and re-arm.
5. **Cleanup.**
   - Remove dead `bounceBall` (`src/scene/environment.ts:16`, `:567`) and `bounceInPlace` (`src/scene/ball.ts:56`, `:450`); drop the matching line in the doc's known limitations.
   - `setGrassLodDistance` (`environment.ts:24`, `:574`) is only reachable through `?debug` `__tj.environment`; keep (debug) or remove — ask.
   - Update `docs/ball-fetch-and-gaits.md` "Known limitations": rig + AI cost measured (0.14–0.17 ms/frame on RTX box).

Verify Batch A: `nix develop --command node --test tests/*.test.ts` (24/24), `nix develop --command npm run build`, re-run the draw/GPU harness (below) and compare with the baseline, screenshots of front / quarter / pup / interior / night.

### Batch B — bigger wins, need visual checks
6. **P2 · Shadow map redraws every frame although almost everything is static.** autoUpdate off saves ~0.9 ms GPU + ~1.3 ms CPU here (much more on weak GPUs; 4096² on High). Options (pick with the user):
   - (a) On Low/Medium (or a new knob), update the shadow map every 2nd frame (`shadowMap.autoUpdate = false`; set `needsUpdate` on alternate frames). Simple; running-dog shadow lags 1 frame.
   - (b) Event-driven: `needsUpdate` only when a caster moved — dog (almost always: breathing/tail wag), ball, door swing, time-of-day change, foliage wind sway (the foliage `depthMaterial` sways with `uTime`, `src/scene/foliage.ts` ~386). Would need the foliage shadow sway frozen or a slower cadence for it. More complex; most of the dog-idle frames would still update.
   - Also consider `sunLight.castShadow = false` when `sunLight.intensity ≈ 0` (dusk band around t = 0.72, `src/scene/lighting.ts` `setTimeOfDay`).
7. **V1 · Half-res GTAO leaves speckled halos along edges** (High preset; clearly visible in the Interior view along wall/ceiling junctions, the pegboard, shelves; Ultra/full-res is much cleaner; Medium has no AO). Options: depth-aware (bilateral) upsample of the half-res AO in the blend, stronger denoise (`updatePdMaterial` radius/rings/samples) only when `aoScale = 0.5`, or full-res AO only when the camera is inside the shed. Compare `?cam=interior&quality=high` vs `quality=ultra` screenshots.

### Later / larger
8. **P4 · Dog body bake off the main thread.** 470 ms of the ~1.3 s load (≈0.85 s at 4× throttle per earlier measurement). The SDF/marching-cubes/bake code in `src/scene/dog.ts` is DOM-free math (`polygonizeFurLods`, `create*Bake`, `bodySdf`, `headSdf`, `earSdf`, `strapPath` …): move it to a Vite module worker (`new Worker(new URL('./dogBake.worker.ts', import.meta.url), { type: 'module' })`), return transferable typed arrays, and build the shed/yard on the main thread meanwhile. Body, head and ears could bake in parallel. Alternative: cache buffers in IndexedDB keyed by a build hash. L.
9. **P5 · Safari preset detection.** Safari reports the WebGL renderer as "Apple GPU" on Macs (not re-verified here), which `detectGpu` (`src/settings.ts`) maps to **High** — an Intel 2016 MacBook Pro in Safari would start on High (auto-downgrade only kicks in after ~5 s below 22 fps at minimum resolution). Heuristic: treat "apple gpu" as Apple Silicon only if `WEBGL_compressed_texture_astc` is available, else Medium/Low. Verify on the real MacBook (Chrome and Safari).
10. **V3 · Horizon strip.** A flat beige band of ground plane shows between the fence and the backdrop tree ring on the left of the Front and 3/4 views (ground disc radius 60 vs backdrop cylinder radius 52 / height 9 at y = 4, `environment.ts` §F, `grass.ts` `groundRadius`). Lower the backdrop to sit on the ground, extend it down, or tint the far ground into the fog.
11. **V4 · Paw snaps to the ground when the dog stops.** `src/scene/dogGait.ts:805` `if (!moving) stance = true;` plants a mid-swing paw at `leg.foot` with `plant.y = ground` in one frame. Fix: when `!moving && !leg.planted`, finish the swing (hand off to the idle-step mechanism: `leg.idleSwingT = 0; leg.lift.copy(leg.foot)` toward the predicted landing) instead of forcing stance. Check in `doglab.html` (`?pose=walk` → stop) and the fetch return.
12. Remaining known limitations (product calls, unchanged): pickup lurch / drag sensitivity from the low front camera; ball pushed up to ~0.4 m when doors open over it; step-aside hop clips the opening right leaf; no ball–dog collision.
13. Not worth doing now: dog router per-frame allocations (`yard.ts` `nextWaypointAroundShed` rebuilds obstacles and `segmentHitsBox` allocates slab arrays) — the whole `dog.update` is 0.15 ms. Bundle splitting (post-processing on demand) — small gain.
14. Still open: **try it on the 2016 MacBook Pro** (preset auto-detect in Chrome and Safari, FPS with the stats overlay, load time) and tune `PRESETS` / `detectGpu`. Consider committing the profiling harness as `scripts/profile.mjs` first so the same numbers can be collected there.

### Profiling harness (lived in `/tmp/tjprof/`, may be gone — recreate)
- Node 24 script (global `WebSocket`/`fetch`): spawn `google-chrome --headless=new --no-sandbox --disable-gpu-sandbox --enable-webgl --ignore-gpu-blocklist --use-gl=angle --use-angle=gl-egl --window-size=1440,900 --hide-scrollbars --remote-debugging-port=PORT --user-data-dir=$(mktemp -d) about:blank`, find the page target via `http://127.0.0.1:PORT/json/list`, drive `Page.navigate` / `Runtime.evaluate({ awaitPromise: true, returnByValue: true })` / `Page.captureScreenshot`.
- When navigating between views, go to `about:blank` first and wait for `!document.getElementById('app').classList.contains('booting')`; otherwise the old page's `__tj` is still there and you screenshot the previous view.
- GPU ms: `q = __tj.quality; q.apply({ ...q.settings, adaptiveResolution: false }); q.settings.showStats = true;` then read `q.stats.gpuMs` (20-sample average via `EXT_disjoint_timer_query_webgl2`), `q.stats.drawCalls`, `q.stats.triangles`.
- CPU per module: wrap `__tj.dog.update`, `__tj.environment.update`, `q.render` with `performance.now()` accumulators; divide by frames counted in your own rAF loop.
- Per-category cost: toggle `visible` on `scene.getObjectByName('Trees' | 'Lawn' | 'TajMaShed' | 'Fence' | 'Backdrop')` / `__tj.dog.group`, or `q.apply({...prev, shadows: 'off'})` etc.
- Draws per pass/object: temporarily replace `__tj.renderer.renderBufferDirect` with a wrapper that buckets by camera type (Orthographic = shadow or post quad), `material.isMeshNormalMaterial` (GTAO pre-pass) and the object's top-level ancestor names, for exactly one frame.
- CPU hotspots: `Profiler.setSamplingInterval({ interval: 100 })`, `Profiler.start`, wait 4 s, `Profiler.stop`, aggregate self time by `callFrame.functionName + url + line`.

---

## Previous Work: Interactive Yard Ball Fetch & Biomechanical Canine Gaits — merged to `master`
- Design reference (intent, modules, world facts, rig, gait table, behavior, decisions, known limitations): **`docs/ball-fetch-and-gaits.md`**. It supersedes the original spec/plan and execution ledger, which were removed after merge.
- Status: `nix develop --command node --test tests/*.test.ts` → 24/24; `nix develop --command npm run build` → clean. CDP (RTX/ANGLE, quality=high): full fetch ~9–12 s, 412 draws idle / ≤ 422 while dragging, console clean. Verified: carry fit, drop guide over brick/lawn/step, night shadows, doors-open fetch to `ASIDE_POS`, real-mouse drag + blur / pointercancel.
- Final-review fixes included: quick tap hops the ball in place; a ball resting on the steps is fetched by hopping onto the treads (doors open: from the doorway gap); an unreachable ball makes the pup give up after 12 s.

### Remaining
Superseded by the backlog in "Start Here" above (MacBook test = item 14; known limitations = items 5, 11, 12; rig + AI cost now measured at 0.14–0.17 ms/frame).

### Tooling left in place (git-ignored / local only)
- `doglab.html` (excluded via `.git/info/exclude`): 2×2 dog-only lab. `?pose=sit|stand|playBow|walk|trot|canter|gallop|jump&speed=&phase=&zoom=` or `&phases=a,b,c,d` for a side-view phase strip. Serve with `nix develop --command npx vite --port 5180`.
- Headless GPU screenshots: `--use-gl=angle --use-angle=gl-egl` (fast); with `?debug`, `window.__tj.controls` + `window.__tj.fetch` let a CDP script aim the camera and drive the fetch. In the lab the first scissor viewport sometimes drops instanced fur shells (a lab artifact; a warm-up render was added).

### Architecture added
`src/scene/yard.ts` (surfaces, collisions, visibility router), `ball.ts` (drag/physics/guide), `dogSkeleton.ts` (25+2 bones, skin weights, IK, poses), `dogGait.ts` (gaits, foot locking, jumps, springs), `dogBehavior.ts` (fetch AI); `dog.ts` is now one GPU-skinned standing mesh (tail folded in, coat baked through the sit-pose skinning, `vFurRest` unskinned, skinned `customDepthMaterial`); `main.ts` handles pointer capture, the OrbitControls handoff, and the `__tj.fetch` debug API.


---

## 1. Performance / Loading / Settings Work (latest commit)

### Loading
- `index.html` inlines the splash CSS + markup (shed line-drawing whose siding fills as stages complete; windows light up at the end). It paints at ~180 ms, before any JS; the HUD stays hidden (`#app.booting`) until ready.
- `src/main.ts` is an async `boot()`: each stage calls `loader.step(progress, label)` (`src/ui/loader.ts`), which yields one paint. `createDog()` and `createEnvironment()` are now `async` and accept a yield callback for sub-steps. Shaders are warmed with `renderer.compileAsync()` (parallel compile via `KHR_parallel_shader_compile`). Stage `performance.mark('tj:<label>')`s show up in DevTools.
- Dog marching cubes use a hierarchical narrow-band field (`MC_NARROW_BAND`, 8→4→2→exact blocks, Lipschitz bound 1.6, 2-cell edge margin). Output verified bit-identical to dense sampling for all parts and both LODs.
- Measured (4× CPU throttle, prod build): first paint ~180 ms (was blank until ~3.3 s); ready ~3.2 s.

### Quality settings (`src/settings.ts`, `src/quality.ts`, `src/ui/settingsPanel.ts`)
- Presets Low / Medium / High / Ultra + knobs: max pixel ratio, adaptive resolution, MSAA (0/2/4 on the HDR target), AO (off / half-res / full), shadows (off / 1024 / 2048 / 4096), bloom, grass density, fur detail (max shells), show frame rate (FPS, GPU ms via `EXT_disjoint_timer_query_webgl2`, draws, tris).
- All knobs apply live (no reload). Stored in `localStorage` key `tajmashed.quality.v1` as `{ settings, userChosen }`; values are sanitized on load.
- First visit: preset from the GPU renderer string (`detectGpu`: Intel HD/Iris/SwiftShader/mobile → Low, Radeon Pro 4xx/5xx & unknown → Medium, Apple M-series/RTX/modern discrete → High).
- `QualityManager` always renders through the composer (Render → [GTAO] → [Bloom] → Output); the WebGL context is created with `antialias: false`. Adaptive resolution scales DPR (×0.5–1) to hold ~42–56 fps; if still < ~22 fps at minimum resolution for 5 s and the user hasn't chosen settings, it steps the preset down and shows a toast.
- `?quality=low|medium|high|ultra` overrides for one visit (never saved). `?debug` exposes `window.__tj` (renderer, scene, camera, quality, dog, environment, getSettings). Keyboard: `Q` toggles the Quality panel.

### Optimizations (verified pixel-equivalent at Ultra vs the previous build, within animation noise)
- `src/scene/merge.ts` `mergeStaticMeshes()`: merges static opaque meshes per material/flags (skips transparent, custom-shader, instanced). Applied to the shed (door leaves merged inside their own pivots; `doorHitTargets` are now the pivots) and the fence. Draw calls 1,868 → ~440; shadow casters 430 → 76.
- Dog fur: shell count LOD from on-screen fur size (`updateLod`, ≥1.25 px per shell, floor = 30% of the Fur-detail max), plus a stride-2 coarse mesh (25% of the vertices) for skin + shells when a coarse cell is < 1.5 px. Front-view fur triangles 2.5M → ~0.1–0.2M.
- Grass: patches split into 4 m chunks (frustum culling; the interior view no longer draws the lawn), per-chunk distance LOD via shared-buffer draw ranges (full density within 6.5 m, ~1/d to 30%), with blades widened by 1/sqrt(fraction) so coverage/tone is preserved.
- Foliage: depth-only pre-pass (`prepassMaterial`, renderOrder −1, polygon offset) so leaf cards are shaded once per pixel instead of once per overlapping card.
- Bug fix: `interiorBulbMat` was being cloned by the interior env-intensity pass, so the bulb never glowed when Interior Light was toggled.

### Remaining hotspots / ideas
- See the backlog in "Start Here" (P2 shadow cadence, P4 dog bake worker). Trees remain the largest GPU cost (1.8 ms of 5.6 ms at High); a bark tube LOD is still an untried idea.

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
- `src/quality.ts` — `QualityManager`: post chain (`GTAOPass` + `UnrealBloomPass` + `OutputPass`), MSAA, shadows, adaptive resolution, stats.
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
  - HEAD `e4bd660` `docs: drop references to removed local tooling` (after the ball-fetch / gaits merge)
  - `Add loading screen, persisted quality settings, and performance optimizations`
  - `7317d40` `Rebuild dog to match reference photos; polish cameras and glass`
  - `7df7fbb` `Polish scene visuals, fix rendering bugs, and optimize runtime performance`
  - `d8cbd10` `Initial commit: Taj Ma-Shed Three.js 3D showcase`
- **Build/typecheck:** `nix develop --command npm run build` (`tsc --noEmit && vite build`) passes cleanly (`0` errors).
- **Dev servers:** User's own Vite dev server runs on port `5173`. Leftover screenshot Vite servers from earlier sessions were still running on `5174`–`5176` (not stopped); `5174` serves this repo's working tree. On 2026-12-21 a Vite server on `5180` (`[::1]`, this repo) was used for the audit profiling. Note: a Vite server bound to `localhost` may only listen on `::1`, so use `http://localhost:<port>` rather than `127.0.0.1` for freshly started servers.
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
