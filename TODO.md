## Open Polish & Backlog

### Review & Polish
- [ ] Listen to the lapping and rolling sounds (`__tj.fetch.startActivity('drink' | 'roll')` with `?debug`)
- [ ] Review the cardinals' flight, Tuck's gaze and the perched call by ear; check puddle reflections in motion at dusk (local preview URLs in [session 56](docs/handoff-archive.md#session-56--2026-12-31--pages-deploy-northern-cardinals-and-puddle-reflections))
- [ ] User review of automatic shed pacing, fence sniffing patrols, doorframe peeking, and jump-snap / tug-of-war feel + growl/clack audio by ear
- [ ] Test on a real phone (mobile UI & performance)

### Photorealism — recommended order

Compare against the current look from matching cameras and times of day. Preserve the default winter view from `IMG_3781` and check performance on lower presets before enabling new effects by default.

1. [x] **AgX vs. Neutral tone mapping** (`src/main.ts`): keeping Neutral. Same-frame stills on High (afternoon, midday, golden hour, night, inside looking out, rainy dusk, Christmas night) with AgX at exposure 1.0 and matched at 0.61: matched AgX cuts mean chroma by 32–48%, greys the winter sky and washes out the Christmas bulbs, while Neutral clips at most 0.05% of pixels. Neutral's sunlit siding is within 3/255 of `IMG_3781`.
2. [x] **Exterior reflections and window glass** (`src/scene/yardProbe.ts`): the panes and door hardware reflect the lawn, tree line, camellia and sky from a cached 512 px cube map, corrected for parallax, with a slight bow in the glass. High / Ultra ("Yard reflections" in the Quality panel); lower presets keep the sky map. One face is redrawn per frame, only after the light, weather, season or doors change (~2 ms on an RTX 3070 Ti, nothing at rest). The metal roof still uses the sky map: not compared yet.
3. [x] **Interior reflections** (`src/scene/roomProbe.ts`): the vinyl floor, hardware, painted and metal props, glazed water bowl and the panes seen from inside reflect the room from a second cached 512 px cube map, with rays followed to the walls, floor and roof slopes. Replaces the dimmed open sky, which greyed the floor at low angles; at night the windows now mirror the lit room. Same "Reflections" knob (High / Ultra). The two probes share a budget of one face per frame (room: 1.1 ms median, 2.6 ms worst of 120 on an RTX 3070 Ti; nothing at rest; no measurable cost in the main pass). Checked against a fresh capture after changing time, doors, rain, Christmas and season. Tuck and the ball are not in it.
4. [x] **Interior / exterior exposure balance** (`src/roomExposure.ts`): the camera opens up when the daylit room fills the view: 1.75x with the doors open, 3x with them shut, less over snow, and not at all at night, with the bulb on, or for views of the yard. It follows the camera, doors and light directly, with no lag, so paused stills and saved photos match the live frame. Local highlight compression wasn't needed: looking out from the room, 0.02% of pixels clip at 2x. Compared on High: afternoon and golden hour (doors open and shut), dusk, night, rain and Christmas. Seen from the yard, the room behind shut doors stays dark by day, as real windows do.
5. [x] **Seasonal sun angles** (`src/scene/sunArc.ts`): spring and fall use South Louisiana elevations for April 1 and November 5; winter is unchanged. Afternoon sun: 28° in winter, 46° in spring, 33° in fall; golden hour: 12°, 18° and 14°. Shadows shorten, and in spring the sunlight through the doorway falls on the mat instead of reaching the dog bed. The bearing stays as in the photo, because the real spring sun (about 30° further north) leaves the shed's front in shade. Nap spots checked against the real shadows from above in every season. The sun moves with the 4 s season change, and paused stills and both reflection probes follow.
6. [x] **Selective scanned CC0 PBR textures**: compare brick, gravel, wood and concrete close-ups with the procedural originals. Tune roughness per material and try normal-derived occlusion for fine detail where GTAO misses it. Track download size and cold boot time.
   - [x] Brick apron (`src/scene/scannedBrick.ts`): 16 worn clay bricks cut from Poly Haven's Short Bricks Floor (CC0), with normal, roughness and occlusion maps. Much better close up than the speckled original, and nearer the brick red of `IMG_3781`. 266 KB in three WebP files; boot on a local production build unchanged (median 1.57 s with the scan, 1.61 s with it blocked). The painted bricks remain as the fallback
   - [x] Interior wood (`src/scene/scannedWood.ts`): knotty pine planks from Poly Haven's Hinoki Planks on the rafters, plates, bench, shelves and pegboard frame, each board cut from its own part of the scan at real size; plywood sheets with staggered joints under the roof. Replaces one painted board whose knots repeated everywhere. Colour only (the planed faces are flat to about 2°), 306 KB in two WebP files; boot on a local production build unchanged within noise (median 1.54 s, 1.52 s with the files blocked). The scan also showed up a green cast on everything facing down indoors: the sky light's lower half is the lawn. It now has the floor's warm tint at the same brightness (`tjFloorBounce` in `src/scene/interiorLightMask.ts`)
   - [x] Concrete piers and gravel (`src/scene/gravel.ts`): no scan. Close up, what was missing was shape, not texture. The piers are now two courses of solid block with a dark joint (`IMG_0576`), and the smooth white pebbles are broken, mixed white / grey / tan stones, dense in the bed and along the left wall and heaped under the shed's edges, where they show above the bricks as in `IMG_3781`. Nothing to download; about 0.05 to 0.2 ms a frame on Low and 0.05 to 0.1 ms on High on an RTX 3070 Ti
7. [ ] **Baked indirect light prototype** (`src/scene/interiorLightMask.ts`): compare a coarse irradiance grid (~9 in spacing) with the current analytic bounce. Bake open / closed skylight, bulb bounce and representative sun angles separately; blend at runtime while keeping direct light and shadows dynamic. Check colour bleed, ceiling light, shelf and bench shadows, and Tuck moving through the room. Measure bake size and runtime cost.
   - [x] Offline bake (`scripts/room-light/`): path-traces the shed's own triangles, doors open and shut, onto a 17x14x14 grid for sky, ground and bulb (16384 rays per point) and a 9x8x7 grid for 15 sun directions (8192 rays). Packed to 421 KB from 1.7 MB of floats
   - [x] Opt-in preview (`?bounce`, `src/scene/roomBounce.ts`): blends the lights when they change; three texture samples per indoor pixel. Softer shadows under the shelves and bench, no white halo round the transom, no black beam undersides at night. At rest: within 0.1 ms of the original in the room on Low and High (RTX 3070 Ti). Blending while the light changes takes ~0.6 ms on the CPU here
   - [ ] Decide on replacing the analytic bounce after checking Tuck in motion, weather, changing lights, boot time and the winter facade. The transom seen from outside is now too dark relative to the original; check against `IMG_3781`

**Keep unless profiling or comparisons show a problem:** fixed yard-centred sun shadows (no camera snapping needed), GTAO contact shading, shadow-map ray-marched sunbeams rather than radial blur, distance fog, real 3D views through the windows, existing LOD and leaf cards, and 64-sample refinement for paused photos. Profile distant interior props before adding window-based culling; avoid visible pop-in.

### Optional Ideas
- [ ] Soft shadow edges show a fine dot pattern close up (lawn, stones, siding): it's the noise in three's soft shadow filter, seen at pixel ratio 1. Refined stills should average it out (not checked)
- [ ] The liriope's wide, flat blades look like plastic from under 1.5 m, and its snow cover comes in hard patches
- [ ] The right-hand tree's shadow seems to end in a straight edge near the back fence corner, in every season: the crown's top is outside the sun's 20 m shadow box (`src/scene/lighting.ts`). Extending the box's top would cost some shadow sharpness
- [ ] UX / behaviour polish: keyboard petting equivalent, idle/nap timing tuning (`IDLE_AFTER`, weights in `startIdleActivity`, nap lengths), optional trample trail visibility, Christmas plaid scarf / lit tree

## Closed Todos

- [x] Deployed `cbf2d53` to [GitHub Pages](https://mitchallain.github.io/tajmashed/) (`gh-pages` commit `a70ee2f`): cardinals, puddle reflections, Tuck's new rig and behaviours. Verified the live bundle and desktop boot.

- [x] Tuck's rig (reviewed): shoulder blades, real joint angles, linked stifle and hock, thigh and shoulder muscle that moves with the leg, girdle motion, spine curving into turns, ears that hang
- [x] Drinking from the water bowl, rolling in the grass (belly rubs welcome), a two-part stretch after sleep, watching the rain from the doorway
- [x] Northern cardinals: low flights across the yard, perching and singing on the cedar fence, Tuck watching, and takeoff when he or the ball gets close
- [x] Puddle reflections of the shed and its lights, distorted by raindrop rings on the lawn and brick apron

- [x] Reduce ~250 ms main-thread wait for the body fur worker at boot (`src/scene/dogFurMesh.ts`, `src/scene/dog.ts`, `src/scene/dogFur.worker.ts`, `vite.config.ts`: split body marching cubes across parallel z-slab workers on cold boot + content-hashed IndexedDB bake cache in prod; cold prod boot ~2.9 s → ~1.97 s, warm cache hit ~1.26 s)
- [x] Visual polish: gable transom luminance vs. reference photo, closed-door glazing & inner-leaf brightness (`INDOOR_SKY_DOORS_CLOSED`), telephoto half-res GTAO halo (`src/quality.ts`: FOV-aware world-pixel plane/depth tolerances + symmetric plane check + `depthPhi: 0.028`; `src/scene/shed.ts`: near-black diffuse float glass with tree-shaded `specularIntensity: 0.45`; `src/scene/interiorLightMask.ts`: `INDOOR_SKY_DOORS_CLOSED: 0.16`, closed-door `-Z` return bounce for inner leaves/front wall, warm upward gable transom daylight bounce)
- [x] Consolidate duplicated measurements into `SHED` / `LIRIOPE_CLUMPS` in `src/scene/dimensions.ts` (door-leaf/lite/sash/transom dimensions in `interiorLightMask.ts` & `shed.ts`; step nosing & offsets across `shed.ts`, `yard.ts`, `dogBehavior.ts`; liriope clump positions in `environment.ts` and `yard.ts`)
- [x] Type-check `tests/` (added `@types/node`, included `"tests"` in `tsconfig.json`, cleaned up narrowing/optional-field checks in `dogBehavior.test.ts`, `doorPeek.test.ts`, `fencePatrol.test.ts`)
- [x] `src/scene/dog.ts`: removed dead `MC_NARROW_BAND` dense reference branch and split plain SDF polygonization (`polygonizeSdfLod`) from fur attribute baking so `polygonizePlain` skips allocating/baking fur attributes

- [x] Close-up AO teeth on the mat, baseboard, broom, and shelf (`src/quality.ts`: depth+normal joint-bilateral half-res upsample using full-res depth-reconstructed normals and plane distance, plus `depthPhi: 0.05` and half-res denoise `radius: 4`)
- [x] Snowy coat build-up tuning (`COAT_FILL: 45 → 20` in `src/scene/snowCoat.ts`) and in-motion verification of build-up + shake-off spray
- [x] Low-quality pass over recent features (interior, doorframe peek, shed visit on mat, indoor portrait, fence sniffing patrol, tug-of-war, butterflies, rain/Christmas/fall-night switches, and mobile viewport; fixed `.compact .quality-panel` z-index so the onboarding toast no longer covers the bottom sheet)
- [x] More dog behaviours & interactions
  - [x] Whistle for Tuck (`W` or the toolbar whistle): ears perk, head tilt, bark, trots over for pets or brings the ball (`f0825d5`)
  - [x] Tug / teasing play when holding the ball just above the ground near him: ball dips lower near him on the ground; crouches and jump-snaps with jaw clack / snatch, or grips for a brief tug-of-war with growls, head shakes and bracing steps (`7aa5d2d`)
  - [x] Butterflies on sunny afternoons: a yellow sulphur in winter, a tiger swallowtail and sulphurs in spring, gulf fritillaries in fall. They settle on the camellias and the liriope, and fly off when Tuck or the ball comes near (`a1f8a86`)
  - [x] Tuck watches a passing butterfly from his seat, ears perked (`ac6aad6`)
  - [x] Peeking around the doorframe when the doors open (leans in on the top step, looks left/right with ears perked and a head tilt, then enters or hops off; matching look-out before leaving into rain or snow) (`c75aef8`)
  - [x] Chasing falling camellia petals in winter and spring (`259e5df`)
  - [x] Sniffing along the fence: dog-only bounds out to the back and right cedar runs (clearing pecan and right tree trunks), nose-down patrols with Pup-camera framing and snow/grass trample coverage (`1a29a92`)

- [x] Cozy / lived-in interior refinements
  - [x] Woven mat inside the doorway, dog bed in the afternoon sun patch, water bowl (`src/scene/interiorProps.ts`)
  - [x] Occasional visits on dry days when the doors are open, sometimes with a nap on the mat (`87cf608`)
  - [x] Coiled cord and work gloves
  - [x] Cleaner shading in the corners and round the props (`c476363`)
- [x] Tuck sheltering *inside* the shed during rain or snow when the doors are open
  - [x] Walkable floor and open doorway in `yard.ts`, with sill and mat heights and clearance around the workbench, ladder, bed and bowl (`99851e3`; geometry only)
  - [x] Paw placement over the sill, planks and mat (`9fc32d7`; `setShedFooting`, shed visits only)
  - [x] Climb the steps, walk in, sit on the mat looking out, and come back out; doors wait for him (`SHED_VISIT`)
  - [x] Shake off on the mat when wet, and lie down there on longer stays
  - [x] Goes in by himself in rain or snow and falls asleep on the mat (`87cf608`); dries faster indoors (`52ae523`)
  - [x] Dart out for a thrown ball: he springs over the sill, off the mat in ~1.5 s
  - [x] Goes straight back in after a fetch in the rain or snow (`87cf608`)
  - [x] Pup follow camera frames him through the fully open doorway from outside (`8d8ec58`; tested with staged positions)
- [x] Audio pass & indoor acoustics — tune recorded barks, rain/snow ambience, paw steps, and door creak; muffle/warm the soundscape when `cam=interior` or when Tuck barks/shakes inside the shed
  - [x] Yard muffled and warmer from inside, opening up towards the doorway; a small-room echo; doors and roof clear from inside (`db4c8c8`)
  - [x] Quieter birds and rain, louder door creak, softer claw ticks (`db4c8c8`)
  - [x] Listened to it all, including the barks: all good
  - [x] Paw and landing sounds for vinyl, mat and sill (`8785438`)
  - [x] Sounds checked on the actual crossing: good
- [x] need barking sound effects timed with bark animation
  - Recorded barks (`9634205`, then real clips); confirmed by ear
- [x] Tuck's hind paws re-stepping forever when he stands facing the doors on the top step (`5c25b56`)
- [x] Cold-weather / Christmas touches — subtle breath vapor puffs from Tuck, snow dusting on his back that clears when he shakes off
  - [x] Breath vapor in Christmas mode: slow at rest, quick after a run, a burst with each bark (`6241456`)
  - [x] Snow gathers on his back while he's out in it, and flies off when he shakes at home (`adc34fd`)
  - [x] Warm light from the doorway and window on the snow, and on the lawn on any night; the doors shade it as they swing (`54950d4`)
  - [x] Tuck, the ball and the snowman cast shadows in that light (`121135a`)
- [x] Path-traced stills in photo mode (progressive refinement)
  - Built as refined stills instead of a path tracer: paused pictures and saved photos average 64 frames of the normal renderer for real lens blur, soft sun shadows and clean fur and edges. No bounced light (`f925863`)
- [x] mobile optimized UI, along with general desktop UI optimizations
  - Phones and tablets: a tabbed dock (View / Time / Scene / Shed) with finger-sized buttons, Quality as a bottom sheet, the whole shed in frame on an upright phone. Desktop: scene toggles and app tools grouped, lower bottom bar. Still to be tried on a real phone
- [x] Photo-mode polish — quick "freeze action" / portrait framing shortcut that works mid-run or asleep
  - `G` or Portrait in the photo toolbar: freezes him and frames him, three angles (`ddb75b2`)
  - [x] Portraits inside the shed and through the open doors (`4c26506`; staged on the mat, floor and sill, not a live crossing)
- [x] Seasons — fall oak leaves on the lawn, spring camellia bloom, and South Louisiana seasonal flower accuracy
  - Snow with paw prints is done as Christmas mode (`C`)
  - [x] Season switch (`S`): spring and fall lawn, background trees that turn, no camellias in fall (`31f370f`)
  - [x] Pecan leaves: out in spring, golden and thinning in fall (`c8decca`)
  - [x] On the ground: pecan leaves in fall (and falling), live oak leaves, clover and more camellias in spring (`3f46011`)
- [x] Golden-hour light shafts through the open doorway and windows, dusty interior (High / Ultra only)
  - Sunlight through the window, transom and door glass, with muntin shadows (`5110c61`); visible beams in the dusty air (`67df525`); drifting dust motes that catch the light, and an attract-mode shot from inside (`d9925a2`)
- [x] need to refine the interior slightly
  - Daylight falls off from the doorway and windows, floor plank seams fixed, camera lowered, cozy props (`c01a5ea`); real tools on a drilled pegboard, toolbox, lidded tote, canvas bins (one full of tennis balls), shelf brackets, proper step ladder, peg rail with broom, dustpan and Tuck's leash (`1fb3692`); the grain along corners and props came from a bug in three's AO denoiser (`c476363`)
- [x] The flowers in the yard are cute but unrealistic for South Louisiana this time of year
  - Rebuilt from the December photo as fallen Camellia japonica: crimson, crumpled, bedded in the grass, with loose petals and a drift under the shrub (`src/scene/camellia.ts`)
- [x] wind sounds too much like waves (volume changes are too extreme) - and in general wind is too loud
  - Replaced the ~3 s single-octave grass-gust surge and white-noise leaf swells with slow, decorrelated 3-octave `fbm2` drift (`src/audio/wind.ts`), quieter warm air bed (`70–310 Hz`) and pink-noise canopy rustle (`3.1–3.6 kHz`)
- [x] the pup cam doesn't actually follow him as he moves
  - The pup camera rides along with him (orbit / zoom stay relative to him), keeps out of the shed and fences, and swings round when the shed would hide him
- [x] the transparency of the fur looks a bit strange up close
  - Soft, antialiased strand edges (alpha-to-coverage), finer strands, the outer shells thinned where the coat is seen edge-on, and fins of strands along the silhouette (Medium and up)
- [x] Tuck's (the dog) tail wags a little too quickly, like the frequency is wrong
  - Slowed to 1.25–3.8 Hz and a phase-jump buzz fixed (`25599e4`); confirmed
- [x] Verify on the real 2016 MacBook Pro (auto-detected preset, frame rate, loading time) and tune presets if needed
  - low worked okay, not medium
- [x] The dog is see-through
  - The dog is in the ambient-occlusion pre-pass now (`2ae47c3`)
- [x] When I pick up the ball the dog slides on the ground even when not in a walking gait
  - Paws stay planted while it turns or shifts in place (`2cdb6c3`, `1492c98`)
- [x] Opening the doors should wait until the dog leaves the step
  - The doors wait up to 1.2 s for the pup to clear their swing (`51b6f80`)
- [x] the animation getting back on the step needs work
  - Two hops: a diagonal one onto the low step, then onto the top step (`2cdb6c3`)
- [x] when you click the dog he enters into a very strange levitating state
  - Fixed the tippy-tap levitation (`2cdb6c3`)
- [x] there's some strange specular reflection on the roof at nighttime
  - The interior light no longer leaks through the shed's walls (`0ef46a2`, `b4bd6ea`)
- [x] Rain, the rest
  - Raindrops and running drops on the window glass (`cf258b0`)
  - Drips from the tree canopy, wet-grass droop, occasional soft distant thunder (`2e7a2f1`)
- [x] Weather: rain — wet/glossy brick and roof, puddle ripples on the brick apron, roof-edge drips, rain streaks, overcast sky; the pup sheltering inside when the doors are open and shaking off when it comes out
  - Rain mode (`R` or the ☂ Rain button): overcast sky, streaks, eave drips, splashes, wet glossy yard, puddles on the bricks and in hollows in the lawn with raindrop rings, rain sounds; the pup's coat gets wet, it shakes off when it gets home and shelters under the eaves (`52758a0`)
- [x] Interactive grass — the dog and ball flatten trails that slowly spring back (top-down "trample" texture sampled by the grass shader next to wind)
  - Paw trails, the nap nest and the ball's track spring back over ~10–20 s (`4f61891`)
- [x] More dog behaviours — spontaneous zoomies without the ball (gallop laps), sniffing along the fence, a sunny-spot nap, chasing falling camellia petals, wandering when nobody plays
  - Zoomies without the ball, naps in a sunny patch, strolls sniffing the liriope / shed / fallen blooms, chasing dead leaves blowing across the lawn (`4f61891`); petals added in `259e5df` and fence patrols in `1a29a92`
- [x] We need to focus on the loading experience. When I first navigate to the website, I see a plain white HTML page with black text while the JS loads for 10 seconds
  - Inline-styled splash in `index.html` paints before any JS (~180 ms); staged async boot with progress; `compileAsync` shader warm-up
- [x] We need to add some performance knobs which are stored in browser local storage. I can't even run this on an older laptop (2016 Macbook Pro)
  - Quality panel (Q): Low / Medium / High / Ultra + per-knob overrides, saved in `localStorage`; GPU auto-detection; adaptive resolution; automatic step-down
- [x] We need to optimize the performance without sacrificing visual fidelity
  - Static mesh merging (1,868 → ~440 draw calls), fur shell + mesh LOD, chunked grass LOD, foliage depth pre-pass, narrow-band marching cubes
