# AGENTS.md — Taj Ma-Shed

Guidance for coding agents working in this Three.js (r187, TypeScript, Vite) 3D backyard showcase.
For detailed ball-fetch, dog rig, gait, and behaviour design (plus the `?debug` API), see
`docs/ball-fetch-and-gaits.md`.

## Development & Verification

- **Checks:** run from repo root (use `nix develop` if tools are missing):
  - `npm test` (231+ Node tests in `tests/*.test.ts`)
  - `npx tsc --noEmit --noUnusedLocals --noUnusedParameters` (checks both `src/` and `tests/`)
  - `npm run build`
  - `git diff --check`
- **Deployments:** `npm run deploy` (`scripts/deploy-pages.sh`) force-pushes `gh-pages`. Never deploy
  without explicit user approval.
- **Dev servers & Vite:**
  - Leave the user's Vite server on port **5173** untouched.
  - Vite bound to `localhost` may listen on `::1` only; always use `http://localhost:<port>`.
  - Editing source files while a scripted browser run is active triggers HMR reload and breaks the run.
  - Symlinking `node_modules` into a second Vite worktree shares `node_modules/.vite` and can
    invalidate the user's 5173 server cache (requiring a browser reload).
- **Headless Chrome (real GPU):**
  ```sh
  google-chrome --headless=new --no-sandbox --disable-gpu-sandbox --enable-webgl \
    --ignore-gpu-blocklist --use-gl=angle --use-angle=gl-egl --window-size=1440,900 \
    --hide-scrollbars --remote-debugging-port=PORT --user-data-dir=$(mktemp -d) about:blank
  ```
  - Navigate from `about:blank`, then wait until `#app` loses the `booting` class.
  - Use `?debug` for deterministic runs (disables attract mode and idle activities by default).
  - `cam=interior` opens the shed doors on load — wait ≥ 6 s before capturing interior stills.
  - Freeze wind via `ENV_UNIFORMS.uWind` (`src/scene/noise.ts`) when comparing screenshots.
  - Avoid `pkill -f` with patterns that match your own shell command line (use `[f]oo` brackets or `ss -ltnp`).
- **A/B against a commit:** `git worktree add --detach /tmp/tj-base <rev>`, symlink `node_modules`,
  run Vite on an unused port, then stop the server and `git worktree remove --force /tmp/tj-base`.
- **Profiling caveats:**
  - NVIDIA downclocks at 60 fps; render multiple times per frame or compare medians of in-page toggles
    (single GPU readings have ±0.5 ms noise).
  - `Emulation.setCPUThrottlingRate` is a no-op under `--headless=new`.
  - Draw calls cost ~12 µs CPU each on weaker machines (`mergeStaticMeshes` in `src/scene/merge.ts`);
    leaf shadow cost is pure fill (trimming cards to alpha hulls and sorting casters toward the light in
    `src/scene/foliage.ts` helps, cheaper shaders do not).
- **Context hygiene:** `src/scene/dogBehavior.ts`, `src/main.ts`, `src/scene/environment.ts`,
  `src/scene/trees.ts`, `src/scene/dog.ts`, `src/scene/foliage.ts`, `src/scene/lighting.ts`,
  `src/scene/snowfall.ts`, `src/scene/interiorLightMask.ts`, and `docs/handoff-archive.md` are large —
  prefer targeted reads and greps over reading them whole.

## Architecture & Invariants

### Rendering & Post-Processing (`src/quality.ts`, `src/main.ts`)
- **Composer chain:** `Render → [GTAO] → [Sunbeams] → [DOF] → [Bloom] → Output` into a HalfFloat HDR
  target. Canvas context uses `antialias: false`; MSAA (0/2/4) lives on the HDR target.
- **Shader warm-up:** `compileForComposer()` in `src/main.ts` must compile against a 1×1 HalfFloat
  render target (compiling without a target compiles unused tone-mapped canvas variants).
- **GTAO normal pre-pass:**
  - Wind-animated grass, fur shells, tufts, and leaf cards opt out with `userData.noAO`.
  - GPU-skinned meshes (dog body/head skin, harness) carry `userData.aoMaterial` (a skinned
    `MeshNormalMaterial` with `allowOverride = false`), swapped in around GTAO visibility overrides.
  - `noAO` alone does not suppress the final AO blend: fur shells, cards, and guard hairs keep opaque
    RGB/depth while writing zero alpha via custom blending; GTAO blends scale intensity by `tScene.a`
    from `readBuffer.texture` (copying to `writeBuffer` first — never sample the active draw target),
    and `OutputPass` restores opaque alpha. Preserve these shader patches across Three.js upgrades.
  - Do not raise GTAO samples above 16 (24/32 darken the far lawn by ~12%).
- **Refined stills (`src/stillRefiner.ts`):** any new state that can visually change a paused photo-mode
  frame must be added to the `scenery` key string in `src/main.ts`, or progressive refinement will not
  restart.
- **Exposure (`src/roomExposure.ts`):** `toneMappingExposure` is set every frame from the camera, doors, daylight, bulb
  and snow; it is exactly 1 outdoors, except within 1.2 m of the open doorway looking in. Keep it free of time state (cuts and refined stills rely on that), and tune
  materials and lights from outside, where it is 1. To force a value in a test, redefine the property on `renderer`.
- **Sun (`src/scene/sunArc.ts`):** spring and fall raise the sun to real South Louisiana elevations; winter is the photo's
  light and must not change. The bearing is the same all year on purpose: the true spring bearing puts the shed's front in
  shade. After changing it, check `SHADE_CROWNS` (nap spots, `src/main.ts`) against the real shadows from above.
- **Shadows:** `shadowMap.autoUpdate = false`; updates skip when `sun.intensity <= 0.01`; thin door
  leaves use `shadowSide: FrontSide`; window glass casts no shadow; **never toggle `castShadow`
  dynamically** (it recompiles every lit shader).

### Scanned Textures (`src/scene/scans.ts`, `scannedBrick.ts`, `scannedWood.ts`, `src/scene/scans/`)
- CC0 only; list source and licence in `scans/CREDITS.md`. Loading starts at the top of `boot()`; if a file fails or takes
  over 5 s, `createShed` gets `null` and uses the painted texture from `textures.ts`, so keep both paths working.
- The brick atlas is made by `scripts/bake-brick-atlas.py`. Turning a piece of a normal map also means turning its vectors.
- Interior boards come from `board(w, h, d)` in `shed.ts`, which cuts each from its own part of the pine scan
  (`scripts/bake-wood.py`). Call it per board: a shared geometry repeats the same knots. Faces wider than a plank show
  whole planks with their seams.
- Gravel and piers (`src/scene/gravel.ts`) are geometry, not scans. Stones are only laid where they can be seen (the shed's
  edges), cast no shadows, and carry their own shading in vertex colours. `tests/gravel.test.ts` caps their triangles.

### Interior Lighting & Doorway Geometry (`src/scene/interiorLightMask.ts`, `src/scene/shed.ts`)
- The hanging bulb has no shadow map; `interiorLightMask.ts` analytically clips it to shed openings and
  dims indoor skylight (`tjInteriorLight` shared `Float32Array` uniform). **Assumes this is the scene's
  only `PointLight`** (Christmas bulbs are emissive + analytic `tjXmasGlowAt`, not `PointLight`s).
- Baked indirect light (`src/scene/roomBounce.ts`): see `scripts/room-light/bake.mjs` for rebuilding after layout
  changes. `installInteriorLightMask` runs once at boot; the 3D texture is shared by all lit materials, including
  the dog. Its inputs belong in `shedView`. Keep the skylight transition across the open sill soft for Tuck.
- `?bounce=off`, a missing bake or a 5 s timeout selects the analytic fallback. There, `tjFloorBounce` replaces
  the lawn's green in the diffuse sky light on downward faces indoors with the floor's tint at the same brightness.
  Both paths boost the daylight on the wood behind the transom, not the wall facing into the room.
- Doorway stack: floor subframe stays 1 cm clear of floor and wall bottoms; door sill runs 2 mm proud of
  the floor. Do not re-introduce coplanar faces on `y = floorTopY` or `wallBaseY`.

### Reflections (`src/scene/cubeProbe.ts`, `yardProbe.ts`, `roomProbe.ts`)
- Two cached cube maps (High / Ultra, `reflections` knob) replace only the *specular* sky light of their receivers:
  the yard (layer 2, `TJ_YARD_PROBE`) for `shed.mirrorMaterials` outdoors, and the room (layer 3, `TJ_ROOM_PROBE`)
  for `shed.roomMirrorMaterials` indoors. No explicit `envMap`, so diffuse IBL and `scene.environmentIntensity`
  work as before.
- The shed stays out of the yard capture. The room capture does contain its own receivers: the sampler is unbound
  (1x1) while a probe is drawn, and the shader then falls back to the sky map. Moving things (pup, ball, birds,
  leaves) stay out of both, or they leave stale images. New still scenery belongs in `environment.group`.
- Anything new that changes how the yard or room is lit or coloured must be added to `yardView` in `src/main.ts`.
  Both probes' `version` are part of the refined-still `scenery` key.
- Only the room's +z face draws the yard (three shares one `Layers` between a `CubeCamera`'s faces; `cubeProbe.ts`
  splits them): `ROOM_ORIGIN` must keep every opening inside it (`tests/roomProbe.test.ts`).

### Weather Shader Variants (`src/scene/shaderDefines.ts`, `snowShader.ts`, `rainShader.ts`)
- Christmas (`TJ_XMAS`) and rain (`TJ_RAIN`) stay behind shader defines for zero cost when off.
  Switching compiles via `compileAsync` while `xmas.holding` / `rain.holding` holds the previous frame;
  `prewarm()` temporarily reveals hidden meshes because `compile` traverses visible objects only.
- Render-target textures cannot live in `ShaderLib` uniforms (`UniformsUtils.clone` nulls them); attach
  them per-material via `onBeforeCompile` with an explicit cache key (as in `enableSnowPrints`).
- GLSL gotchas: `out` is a reserved keyword; rain streak quads require `DoubleSide` or every quad is
  culled; `TJ_RAIN_SOFT` clamps roughness ≥ 0.52 on double-sided foliage and soil so wet grass does not
  read as frost.

### Audio (`src/audio/soundscape.ts`, `src/audio/acoustics.ts`)
- `AudioContext` is created inside the first user gesture (`setEnabled(true)`); off calls `ctx.suspend()`.
- Buses are `outdoor`, `room`, and `shell` — route new spatial one-shots through `at(pos)` and pass
  `shell` for sounds emitted by the shed structure itself.

### Settings Persistence (`src/settings.ts`)
- Stored in `localStorage` under `tajmashed.quality.v1` (`?quality=` overrides for one visit only).
- **Migration rule:** any newly added knob missing from a stored blob must fall back to the stored
  preset's value inside `sanitize()`.

### Dog, Ball, Doors & Tests (`src/scene/dog*.ts`, `src/scene/yard.ts`, `tests/`)
- `vFurRest` stays unskinned so fur patterns never swim; every skinned shadow caster carries a skinned
  `customDepthMaterial`.
- **Fur bake workers & cache (`src/scene/dogFurMesh.ts`, `vite.config.ts`):** on cold boot, `body`
  marching cubes splits across 2–3 parallel z-slab workers alongside `head + ears`; in prod builds,
  baked buffers are cached in IndexedDB (`tajmashed.dogFur.v1`) keyed by `__DOG_FUR_HASH__` (SHA-256
  of `dog.ts`, `dogFurMesh.ts`, `dogSkeleton.ts`, `noise.ts`, `mathUtil.ts`). If a new module affects
  dog SDF/fur baking, add it to `computeDogFurHash()` in `vite.config.ts`.
- Keep `tests/dogSkeleton.test.ts` carry-fit invariants green (`BALL_SOCKET`, `NOSE_CENTER`,
  `EYE_CENTER`, `MOUTH_SLIT_Y`) whenever head landmarks change.
- Shoulder blades are bones 25–26 but parent the fore limbs: walk bones in `UPDATE_ORDER`, not by id.
- The fore leg has only ~1.3 cm of spare reach at a walk. Raising the trunk or shoulder (`VAULT`,
  `WALK_DIP`, blade lift) pulls it taut and cuts the stance short; `tests/dogGait.test.ts` checks slip.
- `behavior.update` takes `gait.poseWeight` as its 7th argument so Tuck stands up before turning/walking.
- `DOOR_MAX_ANGLE` is owned by `src/scene/yard.ts` and imported by `shed.ts`.
- Do not replace `src/scene/mathUtil.ts` `smoothstep` with `THREE.MathUtils.smoothstep` (different
  argument order).
- Pure modules imported by `tests/*.test.ts` must use explicit `.ts` extensions so `node --test` runs
  them directly.

### Three.js r187 Notes
- Pin `three >= 0.187` (`0.175` `ExtrudeGeometry` drops cap faces).
- `envMapIntensity` is overwritten with `scene.environmentIntensity` on every draw when `envMap === null`
  — per-material IBL dimming requires an explicit `envMap` or shader patch.
- `diffuseColor.rgb` in fragment shaders is linear, not sRGB.
- Avoid `bumpMap` on sub-pixel thin tubes feeding HalfFloat + `UnrealBloomPass`.
- `UniformsUtils.clone` copies typed arrays by reference (shared uniform arrays rely on this).

## Visual Reference & Art Direction

Local git-ignored reference photos live in `images/`:
- **Shed & yard:** `IMG_3781.heic` (primary), `IMG_0576.jpeg` (facade & piers), `IMG_0579.jpeg`
  (transom, ridge cap, soffit lights), `IMG_0583.jpeg` (night soffit downlights), `View #7.5.JPEG`
  (CAD side-wall depth).
- **Tuck:** `IMG_2428.jpeg` (head/coat portrait), `IMG_3534.jpeg` (full-body sit & harness).

**Tuck's likeness:** scruffy black/white/grey terrier-corgi-beagle mix with feathered dark drop ears,
white blaze and beard, black saddle, black tail with white plume tip, and a denim-blue step-in harness
with a copper-rose tag.

**Scene preferences:**
- Omit white plastic stools, wooden bench, utility pole, tarps, and anything dilapidated.
- No fence run on the left side.
- Keep the brick apron, gravel, liriope, lawn, trees, fallen pink camellias, and yellow-green ball.
