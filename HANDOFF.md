# Session Handoff — Taj Ma-Shed (Three.js 3D Showcase)

## Start Here (Next Session)
The initial commit (`f51150f`) is on `master`, and a full project polish + bug-review pass has been completed and verified across all presets and interactions. **Ten modified files (`src/**`) plus this updated `HANDOFF.md` are currently uncommitted in the working tree.**

Before committing, confirm with the user:
1. Whether to **commit the polish & review fixes** on `master` (and whether to keep or remove `HANDOFF.md` in that commit or a follow-up).
2. Whether any further visual/UX tweaks or new features are desired.

### Repository Map (`src/`)
- `src/main.ts`, `src/style.css` — renderer, post-processing (`GTAOPass` + `UnrealBloomPass` + `OutputPass`), HUD, camera presets, URL params, interaction loop.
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
- `src/scene/dog.ts` — SDF + Marching Cubes + 16-layer instanced shell fur corgi/beagle mix (`DogController`) with lightweight raycast proxy.

---

## 1. Project Goal
An interactive Three.js (r187, TypeScript, Vite) 3D showcase of the user's shed ("Taj Ma-Shed") modeled after the reference photos in `images/`:
- **`images/IMG_3781.heic`**: primary reference (finished shed, dog on the step, brick apron, lawn, fence, trees).
- **`images/IMG_0576.jpeg`**: straight-on construction shot showing facade proportions and cinderblock piers.
- **`images/IMG_0579.jpeg`**: close-up of the gable transom, ridge cap and soffit lights.
- **`images/IMG_0583.jpeg`**: night shot with the soffit downlights.
- **`images/View #7.5.JPEG`**: CAD render showing side-wall depth.

Standing preferences: omit the white plastic stools, wooden bench, utility pole, tarps, and anything dilapidated. Keep the brick apron, gravel, liriope, lawn, trees, fallen pink camellias, and yellow-green ball. The dog is a **corgi + beagle mix**. No left-side fence run.

---

## 2. Git & Build Status
- **Branch:** `master`
- **HEAD:** `f51150f` (`Initial commit: Taj Ma-Shed Three.js 3D showcase`)
- **Uncommitted changes:** `src/main.ts`, `src/style.css`, `src/scene/{dog,environment,fence,foliage,lighting,shed,textures,trees}.ts`, `HANDOFF.md`
- **Build check:** `nix develop --command npm run build` (`tsc --noEmit && vite build`) passes cleanly (0 errors, 0 WebGL/console errors).
- **Dev servers:** User's own Vite dev server is running on port `5173`. Temporary screenshot Vite server on port `5174` has been stopped.

---

## 3. What Was Completed in This Session (Uncommitted Working Tree)

### A. Bugs & Rendering Issues Fixed
- **Camera `maxPolarAngle` clamping (`src/main.ts`):** `OrbitControls` had `maxPolarAngle = Math.PI * 0.492`, which clamped upward-tilted presets (`front`, `interior`) up to `y ≈ 3.36m` and pushed the yellow-green ball out of frame. Raised `maxPolarAngle` to `Math.PI * 0.56` with a post-update floor clamp (`camera.position.y >= 0.25`), and calibrated `front` (`pos: (-0.3, 1.55, 11.8)`, `target: (0, 2.55, 0)`) to true human eye height with the ball (`src/scene/environment.ts`, `z = SHED.halfD + 2.55`) clearly visible above the HUD bar.
- **HalfFloat bloom fireflies on tree twigs & roof peak (`src/scene/trees.ts`, `src/scene/shed.ts`, `src/scene/textures.ts`):** Sub-pixel 3-sided tree twigs using `bumpMap` produced zero screen-space position derivatives in `perturbNormalArb`, spiking to `~8164` in the HalfFloat target and blooming into a large white orb in `UnrealBloomPass`; `interiorLight` (`distance: 7.5`, no shadows) also leaked through the roof deck onto the exterior metal drip edge at night. Removed `bumpMap` from `createBarkMaterial` (and removed unused `barkBump`), tightened `interiorLight` (`distance: 4.4`, `y = gablePeakY - 0.85`), and tucked `frontDrip`/`backDrip` cleanly on top of the fascia.
- **Dusk-to-moonlight pop (`src/scene/lighting.ts`):** Smoothed the `t = 0.72` transition by fading sun intensity/glow/disc to `0` over `t = 0.58..0.72` before swapping to moonlight and ramping moonlight up over `0.72..0.86`. Fixed `SKY_VERT` (`wp.xyz - cameraPosition`), made starfield deterministic with `mulberry32`, and marked `stars.userData.noAO = true`.
- **Fence texture UV wrapping (`src/scene/fence.ts`):** Enabled `THREE.RepeatWrapping` on weathered cedar `map` and `bump` textures (previously defaulted to `ClampToEdgeWrapping`, smearing rails and picket side edges). Removed dead `x += 0;`.
- **Interior door face normal orientation (`src/scene/shed.ts`):** Removed negative-scale reflection (`rotation.y = Math.PI; scale.x = -1`) on the interior beveled door face frame and translated it directly without reflection.
- **Three.js r187 `bumpScale` calibration (`src/scene/shed.ts`):** Updated legacy `0.004–0.015` `bumpScale` values (`sidingMat`, `beadboardMat`, `cinderMat`, `lvpMat`, `sheetrockMat`, `rafterMat`) to r187 screen-space values (`0.2–0.55`).

### B. Visual Polish
- **Hero pecan trunks (`src/scene/trees.ts`):** Rebuilt both pecan trunks as continuous Catmull-Rom curves from ground to crown apex with tucked fork bases, eliminating the trunk radius step above the roofline, plus added a parallel-transport degeneracy guard in `TubeBuilder.addBranch`.
- **Mitered boxed eave returns (`src/scene/shed.ts`):** Extended `eaveReturn` across `totalRoofZ` and replaced the blocky front `cornerCap` rectangle with roof-rake-mitered caps on both front and back gable corners.
- **Door color, soffit wash & pegboard frame (`src/scene/textures.ts`, `src/scene/shed.ts`):** Lightened `doorColor` from `#6e7073` to `#797c80`; tightened soffit spotlight cones (`Math.PI * 0.32`, `distance: 7.5`) so night lighting hugs the facade and brick apron; added left/right vertical wood frame bars on the interior pegboard.
- **Dog step-aside placement (`src/scene/dog.ts`):** Pulled `asidePos.z` to `SHED.halfD + 0.44` so all four paws sit squarely on the flat brick field clear of the raised front edge course when doors open.

### C. Performance, Hygiene & UX
- **Startup & VRAM (`src/scene/textures.ts`, `src/scene/environment.ts`, `src/scene/trees.ts`, `src/scene/dog.ts`):** Removed 7 unused procedural textures (`brickColor/Bump`, `cedarFenceColor/Bump`, `lawnColor/Bump`, `barkBump`), deduplicated `mulberry32` into `src/scene/noise.ts`, shared cached `oak`/`broad` foliage materials across the 8 background trees, and tuned the dog's nose Marching Cubes cell from `0.0007` to `0.0012` (~4.7× faster polygonization).
- **Runtime performance (`src/main.ts`, `src/scene/dog.ts`):** Cached the static `userData.noAO` list once at startup instead of running `scene.traverse()` inside GTAO every frame; replaced full-mesh dog raycasting (50k+ MC triangles on every `pointermove`) with an invisible bounding-box `DogHitProxy`; added explicit `customProgramCacheKey` to the dog's custom shaders.
- **Cleanup & accessibility (`src/main.ts`, `src/style.css`, `src/scene/foliage.ts`, `src/scene/environment.ts`):** Removed the temporary `?hide=` debug param; synced DPR on `renderer` + `composer` in `resize`; replaced `innerHTML` with `textContent` in `showFatalError`; guarded `H` shortcut against modifier keys and input focus; added `:focus-visible` outlines in `src/style.css`; excluded the box steps footprint from `LeafLitter`; cleaned up no-op ternary in `mergeGeos`.

---

## 4. Verification & Tooling Notes
- **Build/typecheck:** `nix develop --command npm run build`
- **Dev server (temporary screenshot port if needed):** `nix develop --command npx vite --host 127.0.0.1 --port 5174` (user's own dev server uses `5173`).
- **URL params:** `cam=front|quarter|interior|pup`, `time=afternoon|golden|night`, `doors=open`, `hud=hidden`, `quality=low`, `pos=x,y,z&tgt=x,y,z`.
- **Headless Chrome screenshot command** (run ≤2 concurrently under SwiftShader):
  ```bash
  timeout 90 google-chrome --headless=new --no-sandbox --disable-gpu-sandbox \
    --enable-webgl --ignore-gpu-blocklist --use-gl=angle --use-angle=swiftshader \
    --window-size=1280,840 --virtual-time-budget=6000 --hide-scrollbars \
    --screenshot=/tmp/out.png "http://127.0.0.1:5174/?hud=hidden"
  ```
- **Latest verified screenshots (in `/tmp`, may not survive reboot):**
  - `/tmp/final_front_hud.png` — eye-level front afternoon with HUD + yellow ball + smooth pecan trunks + mitered eave returns
  - `/tmp/final_night.png` — front night with soft soffit scallops and zero bloom fireflies
  - `/tmp/polish_quarter.png`, `/tmp/polish_interior.png`, `/tmp/polish_pup.png` — 3/4 golden + open doors, interior, pup portrait
- **Three.js r187 notes:**
  - Do not downgrade below `0.187` (`0.175` `ExtrudeGeometry` drops cap faces).
  - `bumpScale` is screen-space normalized (`~0.2–1.0` for visible bump); avoid `bumpMap` on sub-pixel thin tube geometry feeding a HalfFloat + `UnrealBloomPass` pipeline (`dFdx`/`dFdy` in `perturbNormalArb` can spike on degenerate screen-space triangles).
