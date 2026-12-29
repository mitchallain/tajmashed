## Open Todos

- [ ] need barking sound effects timed with bark animation

## Feature Ideas

- [ ] Tuck sheltering *inside* the shed during rain or snow when the doors are open
  - Walkable interior floor and doorway opening in `yard.ts`, keeping clear of the workbench and corner ladder
  - Climb the steps, shake off at the threshold (drying faster indoors), and sit or curl up inside watching the weather through the open doorway
  - Fetch and door handoff: dart out for a thrown ball and return inside; doors wait for him to trot back out before closing
  - Update `pupFollowCam.ts` to frame him cleanly through the open doorway when indoors
- [ ] Cozy / lived-in interior refinements
  - [x] Woven mat inside the doorway, dog bed in the afternoon sun patch, water bowl (`src/scene/interiorProps.ts`)
  - Occasional sunny-day indoor visits when doors are open (quick sniff or nap in a doorway sunbeam)
  - [x] Coiled cord and work gloves
  - [x] Cleaner shading in the corners and round the props (`c476363`)
- [ ] Path-traced stills in photo mode (progressive refinement, e.g. `three-gpu-pathtracer`; needs the procedural materials mapped)
- [ ] Cold-weather / Christmas touches — subtle breath vapor puffs from Tuck, snow dusting on his back that clears when he shakes off, warm doorway glow spilling onto the snow
- [ ] More dog behaviours & interactions
  - Whistle / call Tuck button or key (ears perk, head tilt, bark, trots toward the camera or doorway)
  - Tug / teasing play when holding the ball just above the ground near him (playful jump-snap or brief tug-of-war before release)
  - Ambient wildlife & curiosity: wandering butterfly or dragonfly on sunny afternoons to watch or lazily stalk; peeking around the doorframe when the doors crack open
  - Sniffing along the fence, chasing falling camellia petals
- [ ] Audio pass & indoor acoustics — tune recorded barks, rain/snow ambience, paw steps, and door creak; muffle/warm the soundscape when `cam=interior` or when Tuck barks/shakes inside the shed

## Closed Todos

- [x] mobile optimized UI, along with general desktop UI optimizations
  - Phones and tablets: a tabbed dock (View / Time / Scene / Shed) with finger-sized buttons, Quality as a bottom sheet, the whole shed in frame on an upright phone. Desktop: scene toggles and app tools grouped, lower bottom bar. Still to be tried on a real phone
- [x] Photo-mode polish — quick "freeze action" / portrait framing shortcut that works mid-run or asleep
  - `G` or Portrait in the photo toolbar: freezes him and frames him, three angles (`ddb75b2`). Inside the shed will need the walkable interior (first feature idea above)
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
  - Zoomies without the ball, naps in a sunny patch, strolls sniffing the liriope / shed / fallen blooms, chasing dead leaves blowing across the lawn (`4f61891`); the fence and petals are still open above
- [x] We need to focus on the loading experience. When I first navigate to the website, I see a plain white HTML page with black text while the JS loads for 10 seconds
  - Inline-styled splash in `index.html` paints before any JS (~180 ms); staged async boot with progress; `compileAsync` shader warm-up
- [x] We need to add some performance knobs which are stored in browser local storage. I can't even run this on an older laptop (2016 Macbook Pro)
  - Quality panel (Q): Low / Medium / High / Ultra + per-knob overrides, saved in `localStorage`; GPU auto-detection; adaptive resolution; automatic step-down
- [x] We need to optimize the performance without sacrificing visual fidelity
  - Static mesh merging (1,868 → ~440 draw calls), fur shell + mesh LOD, chunked grass LOD, foliage depth pre-pass, narrow-band marching cubes
