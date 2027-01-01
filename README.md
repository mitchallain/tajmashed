# Taj Ma-Shed

Interactive Three.js (r187, TypeScript, Vite) 3D showcase of a backyard shed ("Taj Ma-Shed") with a
procedural, GPU-skinned dog (Tuck) who plays fetch, explores the yard, shelters from rain and snow,
and naps on the mat. In dry daylight two northern cardinals take turns swooping across the lawn
and singing from fence posts. Tuck drinks from his bowl in the shed,
rolls in the grass (rub his belly while he's over) and watches the rain from the doorway. In rain, look
low across the puddles for the shed and its lights in the ripples.

Live site: https://mitchallain.github.io/tajmashed/

## Controls & Keyboard Shortcuts

- **Click / drag background:** orbit and zoom camera
- **Click doors:** open or close the shed doors
- **Drag yellow-green ball:** lift and throw for fetch; hold close to Tuck on the ground to tease,
  trigger jump-snaps, or play tug-of-war
- **Stroke / click Tuck:** pet him or trigger a happy reaction

| Key | Action |
|---|---|
| `H` | Toggle HUD |
| `Q` | Toggle Quality settings panel |
| `M` | Toggle sound |
| `W` | Whistle for Tuck |
| `P` / `Esc` | Enter / exit Photo mode |
| `G` | Freeze action & frame Tuck portrait (cycles 3 angles) |
| `C` | Toggle Christmas mode (snow, lights, decor) |
| `R` | Toggle Rain mode |
| `S` | Cycle seasons (winter / spring / fall) |
| `F` | Toggle night fireflies |

## URL Query Parameters

Parameters override defaults for a single visit without overwriting saved `localStorage` preferences:

- `cam=front|quarter|interior|pup` — starting camera preset (`interior` opens the shed doors)
- `time=afternoon|golden|night` — starting time of day
- `doors=open` — start with shed doors open
- `hud=hidden` — start with HUD hidden
- `quality=low|medium|high|ultra` — quality preset override
- `cycle=1` — start with the day/night cycle running
- `bounce=off` — skip the 421 KB room light download and use the simpler indoor lighting
- `attract=off|<seconds>` — disable attract mode or set idle delay (off by default with `debug`)
- `idle=on|off` — toggle Tuck's autonomous idle activities and blowing leaves (off by default with `debug`)
- `season=winter|spring|fall` — season override
- `xmas=on|off` — Christmas mode override
- `rain=on|off` — Rain mode override
- `fireflies=on|off` — fireflies override
- `pos=x,y,z&tgt=x,y,z` — custom camera position and look-at target
- `debug` — expose `window.__tj` debug API (see [docs/ball-fetch-and-gaits.md](docs/ball-fetch-and-gaits.md))

## Development & Deployment

```sh
npm install
npm run dev                                        # local Vite dev server
npm test                                           # run unit tests (node --test tests/*.test.ts)
npx tsc --noEmit --noUnusedLocals --noUnusedParameters
npm run build                                      # type-check + production bundle
npm run preview                                    # preview production build
```

Deploy to GitHub Pages (builds with `--base=/<repo>/` and force-pushes an orphan `gh-pages` branch;
supports `BASE`, `REMOTE`, `BRANCH` overrides):

```sh
npm run deploy
```

## Repository Layout

- `index.html`, `src/main.ts`, `src/style.css` — inline splash screen, async staged boot, input/camera
  wiring, main loop, and `?debug` API.
- **Rendering & Photo Mode:** `src/quality.ts`, `src/settings.ts`, `src/dofPass.ts`,
  `src/lightShafts.ts`, `src/accumulatePass.ts`, `src/stillRefiner.ts`, `src/stillSampler.ts`.
- **Cameras & UI:** `src/cameraFraming.ts`, `src/pupFollowCam.ts`, `src/pupPortrait.ts`,
  `src/attract.ts`, `src/ui/` (`hud.ts`, `loader.ts`, `photoMode.ts`, `settingsPanel.ts`).
- **Shed & Interior:** `src/scene/dimensions.ts`, `shed.ts`, `interiorFurnishings.ts`,
  `interiorLayout.ts`, `interiorProps.ts`, `propGeometry.ts`, `interiorLightMask.ts`,
  `roomShadows.ts`, `roomBounce.ts`, `dustMotes.ts`. The room's indirect light is baked offline
  (`scripts/room-light/bake.mjs`), then mixed in real time as the sun, sky, doors and bulb change.
- **Yard, Foliage & Seasons:** `src/scene/yard.ts`, `environment.ts`, `grass.ts`, `trample.ts`,
  `fence.ts`, `foliage.ts`, `trees.ts`, `camellia.ts`, `blowingLeaves.ts`, `butterflies.ts`,
  `butterflyFlight.ts`, `birds.ts`, `cardinal.ts`, `fireflies.ts`, `lighting.ts`, `sunArc.ts`, `season.ts`,
  `seasonGround.ts`, `merge.ts`, `textures.ts`, `noise.ts`.
- **Weather (Rain & Christmas):** `src/rain.ts`, `src/christmas.ts`, `src/scene/shaderDefines.ts`,
  `rainShader.ts`, `rainUniforms.ts`, `puddleReflection.ts`, `rainfall.ts`, `rainGlass.ts`,
  `canopyDrips.ts`, `wetCoat.ts`,
  `snowShader.ts`, `snowUniforms.ts`, `snowfall.ts`, `snowCoat.ts`, `breath.ts`, `breathPuffs.ts`,
  `xmasLights.ts`, `xmasDecor.ts`, `santaHat.ts`.
- **Dog & Fetch:** `src/scene/dog.ts`, `dogFur.worker.ts`, `dogFurMesh.ts`, `dogHair.ts`, `dogSkeleton.ts`,
  `dogGait.ts`, `dogBehavior.ts`, `ball.ts`, `mathUtil.ts` — detailed architecture in
  [docs/ball-fetch-and-gaits.md](docs/ball-fetch-and-gaits.md).
- **Audio:** `src/audio/soundscape.ts`, `acoustics.ts`, `wind.ts`, `thunder.ts`, `vocalClips.ts`,
  `tuck-vocals.mp3`, `CREDITS.md`.
- **Tests & Scripts:** `tests/*.test.ts`, `scripts/deploy-pages.sh`.
