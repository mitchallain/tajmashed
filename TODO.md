## Open Todos

- [ ] need barking sound effects timed with bark animation
- [ ] The flowers in the yard are cute but unrealistic for South Louisiana this time of year
- [ ] need to refine the interior slightly

## Feature Ideas

- [ ] Golden-hour light shafts through the open doorway and windows, dusty interior (High / Ultra only)
- [ ] Path-traced stills in photo mode (progressive refinement, e.g. `three-gpu-pathtracer`; needs the procedural materials mapped)
- [ ] Seasons — fall leaves on the lawn, spring camellia bloom
  - Snow with paw prints is done as Christmas mode (`C`)
- [ ] Rain, the rest — the pup sheltering *inside* the shed when the doors are open (it shelters under the eaves for now); rain on the window glass, drips from the trees
- [ ] More dog behaviours, the rest — sniffing along the fence, chasing falling camellia petals

## Closed Todos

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
