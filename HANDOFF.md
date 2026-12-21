# Session Handoff — Taj Ma-Shed (Three.js 3D Showcase)

## Start Here (Next Session)
**Active work: Interactive Yard Ball Fetch & Biomechanical Canine Gaits** on branch `feat/ball-fetch-canine-gaits` (11 commits on top of `master`; `master` untouched).
- Plan: `docs/superpowers/plans/2026-12-21-ball-fetch-canine-gaits.md` · Spec: `docs/superpowers/specs/2026-12-21-ball-fetch-canine-gaits-design.md` (both **untracked** unless committed with the branch).
- Execution ledger (git-ignored): `.superpowers/sdd/2026-12-21-ball-fetch-canine-gaits/progress.md` — every `Ruling:`, the final-review findings (`final-review.md`) and the deferred minors.
- Status: plan Tasks 1–7 done, Task 7 step 5 visual checks done, final whole-branch review done and its Important findings fixed. `nix develop --command node --test tests/*.test.ts` → 24/24; `nix develop --command npm run build` → clean. CDP (RTX/ANGLE, quality=high): full fetch ~9–12 s, 412 draws idle / ≤ 422 while dragging, console clean.
- Final-review fixes: quick tap now hops the ball in place (it used to fly ~5 m toward the camera); a ball resting on the steps (even the pup's seat) is fetched by hopping onto the treads (doors open: from the doorway gap, between the open leaves); an unreachable ball makes the pup give up after 12 s instead of circling forever. Step-5 fix: carried ball re-seated ahead of the muzzle (`BALL_SOCKET` now in `dogSkeleton.ts`, unit-tested); favicon 404 gone.

### Remaining
1. Merge / PR decision for the branch (user's call).
2. Try it on the 2016 MacBook Pro (preset auto-detect, FPS, load time; CPU budget for rig + AI < 0.4 ms/frame unmeasured).
3. Deferred minors (see ledger): pickup "lurch" along the view ray / drag sensitivity from the low front camera (product call), one-frame paw snap when the dog stops mid-swing, ball pushed ~0.4 m when doors open over it, dead `bounceBall` / `bounceInPlace` API.

### Tooling left in place (git-ignored / local only)
- `doglab.html` (excluded via `.git/info/exclude`): 2×2 dog-only lab. `?pose=sit|stand|playBow|walk|trot|canter|gallop|jump&speed=&phase=&zoom=` or `&phases=a,b,c,d` for a side-view phase strip. Serve with `nix develop --command npx vite --port 5180`.
- `.superpowers/scratch/`: `steps_checks.mjs` (`CHECK=guide|mouth|night|doors|cancel`; `cancel` drives a real mouse drag + blur/pointercancel), `steps_fixes.mjs` (tap + stoop fetch), `behfuzz_steps.ts` (step-focused fuzz; its 'ball inside shed' fails are a raw-drag-position harness artifact); `window.__tj.controls` aims the camera. Also `cdp.mjs` + `steps_fetch.mjs` (headless Chrome CDP driver: `STEPS=$PWD/steps_fetch.mjs node cdp.mjs "<url>" <outdir>`), `gaitcheck*.ts` (foot-slip / grounded stats per speed), `behfuzz.ts` (250-seed fetch fuzz with random grabs, door toggles, `dt` spikes), `dbgpose.ts`.
- Headless GPU screenshots: `--use-gl=angle --use-angle=gl-egl` (fast). In the lab the first scissor viewport sometimes drops instanced fur shells (a lab artifact; a warm-up render was added).

### Architecture added
`src/scene/yard.ts` (surfaces, collisions, visibility router), `ball.ts` (drag/physics/guide), `dogSkeleton.ts` (25+2 bones, skin weights, IK, poses), `dogGait.ts` (gaits, foot locking, jumps, springs), `dogBehavior.ts` (fetch AI); `dog.ts` is now one GPU-skinned standing mesh (tail folded in, coat baked through the sit-pose skinning, `vFurRest` unskinned, skinned `customDepthMaterial`); `main.ts` handles pointer capture, the OrbitControls handoff, and the `__tj.fetch` debug API.

### Earlier open item (still open)
- Verify on the real 2016 MacBook Pro (auto-detected preset, FPS, load time) and tune `PRESETS` / `detectGpu` in `src/settings.ts`.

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
- Trees are now the largest GPU cost (foliage shading + foliage shadow casting at 4096²). Ideas: lower shadow update rate on Low, tree bark tube LOD.
- Dog body bake is the largest startup stage (~0.85 s at 4× throttle). A Web Worker (or caching the generated buffers in IndexedDB keyed by a build hash) would take it off the main thread.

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
  - HEAD `Add loading screen, persisted quality settings, and performance optimizations`
  - `7317d40` `Rebuild dog to match reference photos; polish cameras and glass`
  - `7df7fbb` `Polish scene visuals, fix rendering bugs, and optimize runtime performance`
  - `d8cbd10` `Initial commit: Taj Ma-Shed Three.js 3D showcase`
- **Build/typecheck:** `nix develop --command npm run build` (`tsc --noEmit && vite build`) passes cleanly (`0` errors).
- **Dev servers:** User's own Vite dev server runs on port `5173`. Leftover screenshot Vite servers from earlier sessions were still running on `5174`–`5176` (not stopped); `5174` serves this repo's working tree and was used for all profiling. Note: a Vite server bound to `localhost` may only listen on `::1`, so use `http://localhost:<port>` rather than `127.0.0.1` for freshly started servers.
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
