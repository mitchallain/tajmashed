# Session Handoff — Taj Ma-Shed (Three.js 3D Showcase)

## Start Here (Next Session)
The scene rebuild is **nearly done** and builds cleanly (`nix develop path:. --command npm run build`).

Before editing or committing, confirm with the user:
1. Whether to apply any of the small optional polish items in **Section 4** (e.g., smoothing the hero pecan trunk radius step in `src/scene/trees.ts`, lightening `doorColor`, eave returns, removing `?hide=`) or proceed straight to final verification and commit.
2. Whether to **keep or delete `HANDOFF.md`** before making the initial git commit on `master`.

### Repository Map (`src/`)
- `src/main.ts`, `src/style.css` — renderer, post-processing (`GTAOPass` + `UnrealBloomPass` + `OutputPass`), HUD, camera presets, URL params, interaction loop.
- `src/scene/dimensions.ts` — shed measurements calibrated from `images/IMG_3781.heic`.
- `src/scene/shed.ts` — shed structure, brick apron, river rock, steps, craftsman doors, gable transom, interior, soffit spotlights.
- `src/scene/textures.ts` — procedural canvas textures (siding, doors, roof, beadboard, brick face).
- `src/scene/lighting.ts` — analytic sky shader, white-balanced PMREM IBL, sun/hemi/fill lighting, time-of-day transitions.
- `src/scene/noise.ts` — shared PRNG, JS/GLSL value noise & fBM, lawn albedo GLSL, shared `ENV_UNIFORMS`.
- `src/scene/grass.ts` — procedural thatch ground + instanced wind-animated grass patches with exclusion rectangles.
- `src/scene/fence.ts` — weathered gray dog-eared cedar privacy fence (back & right runs only).
- `src/scene/foliage.ts` — procedural alpha-tested foliage textures, wind-swayed translucent materials, crossed cards.
- `src/scene/trees.ts` — tapered-tube procedural trees (`createHeroPecan`, `createLeafyTree`, `createPine`).
- `src/scene/environment.ts` — backyard assembly (lawn, liriope, fence, trees, camellias, leaf litter, backdrop ring, interactive ball).
- `src/scene/dog.ts` — SDF + Marching Cubes + 16-layer instanced shell fur corgi/beagle mix (`DogController`).

---

## 1. Project Goal
An interactive Three.js (r187, TypeScript, Vite) 3D showcase of the user's shed ("Taj Ma-Shed") modeled after the reference photos in `images/`:
- **`images/IMG_3781.heic`**: primary reference (finished shed, dog on the step, brick apron, lawn, fence, trees).
- **`images/IMG_0576.jpeg`**: straight-on construction shot showing facade proportions and cinderblock piers.
- **`images/IMG_0579.jpeg`**: close-up of the gable transom, ridge cap and soffit lights.
- **`images/IMG_0583.jpeg`**: night shot with the soffit downlights.
- **`images/View #7.5.JPEG`**: CAD render showing side-wall depth.

Standing preferences: omit the white plastic stools, wooden bench, utility pole, tarps, and anything dilapidated. Keep the brick apron, gravel, liriope, lawn, trees, fallen pink camellias, and yellow-green ball. The dog is a **corgi + beagle mix**. Remove the extra fence run on the left side of the building (done).

---

## 2. Current Status (Clean Stopping Point)
All major modeling, lighting, environment, and dog rebuild tasks are **complete** and **`nix develop path:. --command npm run build` passes cleanly** (`tsc --noEmit && vite build`, 0 errors, 0 WebGL/shader errors).

**Subagent note (fully salvaged):** The worker subagent rebuilding `src/scene/dog.ts` hit its 5-hour Claude quota at the very end, *after* it had already:
1. Completed the full SDF + Marching Cubes + 16-layer instanced shell fur rebuild of `src/scene/dog.ts`.
2. Removed its `DOGSTATS` debug `console.log` and cleaned up unused variables.
3. Verified `npm run build` passed.
4. Rendered its 3 final verification screenshots (`/tmp/dogshots/final_pup.png`, `final_close_front.png`, `final_three_quarter.png`), which were inspected and look great.

**Not yet done:**
- Final polish review (optional minor items listed in Section 4).
- Decision on keeping or removing `HANDOFF.md` (and optional `?hide=` debug URL param).
- **Initial git commit on `master`** (repo still has no commits; all files remain untracked).

---

## 3. What Is Complete (Verified via Build & Screenshots)

### A. Shed & Architecture (`src/scene/dimensions.ts`, `src/scene/shed.ts`, `src/scene/textures.ts`)
- Re-calibrated dimensions from `IMG_3781.heic` (`wallBaseY 0.18`, `floorTopY 0.34`, `wallTopY 2.74`, `sidingCourseH 0.10`, `skirtH 0.11`, `frieze`, door/window openings, wider offset lower step).
- **Brick apron z-fighting fixed:** recessed sand bed + instanced `RoundedBoxGeometry` pavers in running bond with per-brick tint/tilt + raised edge course; dark crawlspace gravel stops cleanly at the wall line.
- Front-left white river-rock bed (900 instanced pebbles) with brown edging, repositioned cinderblock piers, rounded electrical box without post.
- **Craftsman doors rebuilt:** 2 tall recessed panels per leaf, beveled extruded stile/rail frames, applied panel molding, 3-lite top windows with glazing beads, hinges, astragal, satin-nickel lever, keypad deadbolt, head cap, sill.
- **Gable transom fixed:** fixed degenerate `ExtrudeGeometry` frame triangulation (disabled bevel and computed uniform-width `frameOuterApex`/`frameOuterHalf` offset outward from the opening) so the 3-pane triangular transom is properly cut open and shows the dark rafters/interior through the glass. Glass opacity tuned to `0.5` (`ior 1.5`, non-metallic).
- **Soffit spotlights retuned:** wash the facade softly (`target` at `(lx * 0.9, 0, SHED.halfD + 0.9)`, angle `Math.PI * 0.4`, penumbra `0.85`, decay `2`, max intensity `5.0`, lens emissive `2.2`). Night renders cleanly without blown-out orbs.

### B. Lighting, Sky & Post-Processing (`src/scene/lighting.ts`, `src/main.ts`, `src/style.css`)
- Analytic sky shader (horizon haze, Mie glow, sun disc) + white-balanced sky-derived PMREM IBL (re-baked ≤8×/s as time changes).
- Afternoon palette held cleanly until `t = 0.24`, smooth transition to golden hour and night (`smoothstep(t, 0.55, 0.86)`).
- Night bloom strength tamed to `0.05..0.22` (no over-bloom).
- `THREE.Timer`, `PCFShadowMap` (4096), `NeutralToneMapping`, WebGL error overlay, MSAA×4 HalfFloat → `RenderPass` → `GTAOPass` (monkey-patched `_overrideVisibility` honoring `userData.noAO = true`) → `UnrealBloomPass` → `OutputPass`.
- `front` camera preset adjusted to `pos: (-0.3, 1.55, 12.4)`, `target: (0.0, 3.05, 0.0)`.
- `environment.syncSun(lighting.sunLight)` wired into the animation loop.

### C. Modular Backyard Environment (`src/scene/noise.ts`, `grass.ts`, `fence.ts`, `foliage.ts`, `trees.ts`, `environment.ts`)
- **`src/scene/noise.ts`**: shared `mulberry32`, JS/GLSL value noise & fBM, `tjLawnAlbedo` (patchy dormant winter olive/straw lawn), and `ENV_UNIFORMS` (`uTime`, `uWind`, `uSunDir`, `uSunColor`).
- **`src/scene/grass.ts`**: procedural thatch/soil ground detail + shared lawn albedo shader, plus wind-animated instanced grass blade patches (`GrassDense`, `GrassSparse`, trimmed blade heights for realistic mowed turf) with ground exclusion rectangles (no grass under bricks, river rock, or shed), `noAO = true`, and explicit `normal` attributes (avoids Three.js `FLAT_SHADED` / `vNormal` compile error).
- **`src/scene/fence.ts`**: weathered silver-gray dog-eared cedar privacy fence with procedural wood grain/knot textures, instanced pickets with gaps, rails, and posts. **Left-side fence run removed** (back and right runs kept).
- **`src/scene/foliage.ts`**: procedural alpha-tested foliage textures (`oak`, `camellia`, `broad`, `pine`, `moss`, `fern`, `deadleaf`) with RGB edge dilation, wind-swayed translucent `MeshStandardMaterial` + matching custom shadow `MeshDepthMaterial`, crossed card geometry, and `buildCardMesh` (`noAO = true`).
- **`src/scene/trees.ts`**: recursive tapered-tube branching (`TubeBuilder`, `growBranch`), `createHeroPecan` (twin-trunk bare deciduous pecan behind the shed with resurrection fern and dark ball-moss tufts in the twigs), `createLeafyTree`, and `createPine`.
- **`src/scene/environment.ts`**: assembles lawn, denser arching liriope clumps, fence runs, hero pecan, live oak on the left with overhanging shade limb, front-left camellia with 3D blooms (shrub + fallen pink blooms on lawn), right evergreen, distant background trees/pines, procedural multi-row distant tree-line backdrop cylinder (`Backdrop`, dims with sun intensity), instanced 2×2-atlas fallen leaf litter, and interactive yellow-green ball.

### D. Dog Rebuild (`src/scene/dog.ts`)
- Complete SDF + Marching Cubes rebuild of the scruffy wire-coated corgi + beagle mix (`body`, `head`, `ears`, `tail`).
- Per-vertex baked markings, fur length, comb direction, and ticking (`FurSample`), rendered with 16-layer alpha-tested instanced shell fur (`FUR_SHELL_COUNT = 16`, `noAO = true`) over opaque shadow-casting skin meshes.
- Black head with narrow white blaze, fluffy white muzzle/beard, black floppy ears, white chest/legs with gray/black ticking, black saddle on back-left haunch, speckled curled tail, glossy clearcoat eyes with catchlights, leathery black nose, navy patterned harness with copper-pink round tag.
- Preserves the full `DogController` API (`group`, `hitTarget`, `triggerHappy`, `setSteppedAside`, `update`) and all animations (breathing, tail wag, head tilt, ear bob, step-aside hop when doors open).

---

## 4. Remaining Work Before Initial Commit

### Optional Polish (Small / Cosmetic)
1. **Hero pecan trunk step:** In `e10.png` (front view), there is a slight radius discontinuity where the upper fork segments join the two lower pecan trunks in `src/scene/trees.ts`. Smoothing that transition is an easy polish win if desired.
2. **Side eave return boxes:** Front-corner boxed eave returns in `src/scene/shed.ts` are slightly blocky (cosmetic, carried over from earlier).
3. **Door color check:** `doorColor` in `src/scene/textures.ts` is `#6e7073`. In `e10.png` and `final_pup.png` it reads as a clean medium-dark cool gray; lighten slightly (e.g. `#787b7f`) only if you want it closer to the sun-washed door in `IMG_3781.heic`.
4. **Debug URL param:** `src/main.ts` has a small `?hide=Name1,Name2` debug helper (lines 349–354). Harmless to keep alongside `?pos=&tgt=`, or remove if you want strictly user-facing params.
5. **Interactive check:** Visually verified via static screenshots across all presets (`front` day/night, `quarter` golden + open doors, `interior`, `pup` + dog closeups). Optionally do a quick interactive browser pass (click doors, click dog, toss ball, drag time slider).

### Final Steps
1. Stop the temporary screenshot Vite server on port 5174 if still running (`pkill -f "vite.*5174"`).
2. Decide whether to delete `HANDOFF.md` or include it in the repo.
3. Run `nix develop path:. --command npm run build` to confirm a clean build.
4. Create the descriptive initial git commit on `master`.

---

## 5. Tooling & Reference Artifacts
- **Build/typecheck:** `nix develop path:. --command npm run build` (use `path:.` until `flake.nix` is tracked by git).
- **Screenshot dev server:** `nix develop path:. --command npx vite --host 127.0.0.1 --port 5174` (currently running as PIDs 41071/41198; user's own dev server is on 5173).
- **Screenshot helper (`/tmp/shot.sh`):**
  ```bash
  #!/usr/bin/env bash
  out=$1; q=$2; w=${3:-1280}; h=${4:-840}
  timeout 90 google-chrome --headless=new --no-sandbox --disable-gpu-sandbox \
    --enable-webgl --ignore-gpu-blocklist --use-gl=angle --use-angle=swiftshader \
    --window-size=$w,$h --virtual-time-budget=6000 --hide-scrollbars \
    --screenshot=$out "http://127.0.0.1:5174/?$q&hud=hidden" >/dev/null 2>&1
  ls -la $out
  ```
  Run at most 1–2 shots concurrently under SwiftShader (~25–60s per shot).
- **URL params:** `cam=front|quarter|interior|pup`, `time=afternoon|golden|night`, `doors=open`, `hud=hidden`, `quality=low`, `pos=x,y,z&tgt=x,y,z`, `hide=Name1,Name2`.
- **Latest verified screenshots (in `/tmp`, may not survive reboot):**
  - `/tmp/e10.png` — front, afternoon
  - `/tmp/n2.png` — front, night
  - `/tmp/gq.png` — quarter, golden hour, doors open
  - `/tmp/int.png` — interior
  - `/tmp/dogshots/final_pup.png`, `/tmp/dogshots/final_close_front.png`, `/tmp/dogshots/final_three_quarter.png` — rebuilt SDF + shell-fur dog
- **Viewing primary `.heic` reference:**
  `nix shell nixpkgs#libheif -c heif-dec images/IMG_3781.heic /tmp/IMG_3781.jpg`
  `nix shell nixpkgs#imagemagick -c magick /tmp/IMG_3781.jpg -resize 1600x1600 /tmp/ref_small.jpg`
- **Three.js r187 notes:** Do not downgrade below `0.187` (`0.175` `ExtrudeGeometry` drops cap faces). `bumpScale` is screen-space normalized (~`0.3–1.0` for visible bump).
