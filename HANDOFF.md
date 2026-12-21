# Session Handoff — Taj Ma-Shed (Three.js 3D Showcase)

## Start Here (Next Session)
All work is committed on `master`; the working tree is clean. The latest commit (`Rebuild dog to match reference photos; polish cameras and glass`) contains the rebuilt dog (`src/scene/dog.ts`, matched to `images/IMG_2428.jpeg` & `images/IMG_3534.jpeg`), small scene polish (`src/main.ts`, `src/scene/shed.ts`), and `TODO.md`. Reference photos in `images/` are local-only: the folder is git-ignored and untracked, and history was rewritten so no commit contains them (back up `images/` separately).

Before starting new work, confirm with the user:
1. Whether the dog needs further tweaks after seeing it in a real browser (`Pup` preset + orbit). It has only been verified via headless SwiftShader screenshots.
2. Which `TODO.md` item to tackle first (loading experience, `localStorage` performance knobs, and/or overall performance optimization). Note the rebuilt dog adds ~600 hair cards and its marching-cubes bakes are part of the startup cost.

---

## 1. Upcoming Priorities (`TODO.md`)
- [ ] **Loading experience:** Currently navigating to the site shows a plain white HTML page with black text for ~10 seconds while JS/procedural scene generation runs synchronously on startup. Needs a styled immediate loading splash/progress UI (and ideally yielding/chunking heavy startup work so the UI actually paints and updates smoothly before first frame).
- [ ] **Performance knobs persisted in `localStorage`:** Must be runnable smoothly on an older laptop (e.g., **2016 MacBook Pro** integrated/older discrete GPU). Needs user-facing quality/performance settings saved in `localStorage` (e.g. preset tiers + toggles for GTAO, Bloom, shadows, grass density, fur shell count, DPR cap, etc.).
- [ ] **Optimize performance without sacrificing visual fidelity:** Reduce startup blocking time and GPU/CPU frame cost while preserving the look on capable hardware.

### Known Hotspots to Investigate First
- **Startup blocking (~10s):** Synchronous procedural Marching Cubes polygonization (`src/scene/dog.ts` — body/head/ears/tail/nose), procedural canvas texture generation (`src/scene/textures.ts`, `src/scene/foliage.ts`), and PMREM environment generation (`src/scene/lighting.ts`) all run synchronously before the first frame renders.
- **GPU frame cost:** Full-res `GTAOPass` + `UnrealBloomPass` + `HalfFloatType` composer target (`src/main.ts`), `FUR_SHELL_COUNT = 28` instanced fur shells with 8-tap 3D Worley loop per fragment (`src/scene/dog.ts`), shadow map resolution & PCF shadows, high instanced grass blade counts (`src/scene/grass.ts`), and alpha-tested foliage overdraw (`src/scene/trees.ts`, `src/scene/foliage.ts`).
- Note: `?quality=low` already exists as a partial URL param in `src/main.ts` — inspect how it's wired before building the full `localStorage`-backed settings panel.

---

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
- `src/scene/dog.ts` — SDF + Marching Cubes + 28-shell clumped fur + alpha-tested hair cards (hand-placed + scattered scruff), step-in harness, `DogController` with lightweight `DogHitProxy`.

---

## 4. What Was Completed in This Session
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
  - HEAD `Rebuild dog to match reference photos; polish cameras and glass`
  - `7df7fbb` `Polish scene visuals, fix rendering bugs, and optimize runtime performance`
  - `d8cbd10` `Initial commit: Taj Ma-Shed Three.js 3D showcase`
- **Build/typecheck:** `nix develop --command npm run build` (`tsc --noEmit && vite build`) passes cleanly (`0` errors).
- **Dev servers:** User's own Vite dev server runs on port `5173`. Leftover screenshot Vite servers from earlier sessions were still running on `5174`–`5176` at the end of this session (not stopped); reuse `5174` or start a fresh one.
- **URL params:** `cam=front|quarter|interior|pup`, `time=afternoon|golden|night`, `doors=open`, `hud=hidden`, `quality=low`, `pos=x,y,z&tgt=x,y,z`.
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
