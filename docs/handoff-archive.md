# Handoff archive: older session logs

Moved out of `HANDOFF.md` unedited (newest first). "Next" lists here are superseded, and "session N below"
or "§N" means this file or the matching section of `HANDOFF.md`.

### Session 57 — 2026-12-31 — Tuck's rig and gait, and four new behaviours

Session 56's work was committed and pushed (`0677477`, `dac1e47`). This session's work was reviewed by
the user ("all looks good"), then committed and pushed to `master`. **Not deployed:** the live site is still
`befabdd`, without the cardinals, puddle reflections, new rig or new behaviours. Do not deploy without approval.

**Rig and gait:** 27 bones (two shoulder blades), new limb landmarks, leg SDFs and skin weights, pantograph hind
leg, girdle yaw / roll, spine curve in turns, neck reach, quicker trot cadence. See "Dog rig" and "Gait engine"
in `docs/ball-fetch-and-gaits.md`. **Behaviours:** drink, roll, stretch, watch (same doc). The seated ear-scratch
already existed; with the new rig the paw reaches the ear.

**Measured** (treadmill-style sweep, 0.3–4.1 m/s): no slip running straight, at most 1.1 mm in a frame on a 1.2 rad/s
curve at 1 m/s. Tightest elbow angle at a trot (1.5 m/s) 67 deg, was 51. Trot airborne share at 1.5 m/s 29 %, was 25 %.
Gait engine 7.1 µs a frame, was 6.5. Coming out of a pivot a planted fore paw can still peel up ~1.5 cm for a few frames.

**Verified:** 248 tests, strict TypeScript, production build. Looked at in headless Chrome: every pose and gait in
`doglab.html`, and live walk, run, lunge, roll, drink and doorway shots. The user approved the result. Not
confirmed specifically: the lapping and rolling sounds by ear, and a real phone.

**Next:** ask whether to deploy. Then the open items in `TODO.md` (sounds by ear, a real phone, the cardinals and
puddles at dusk). Possible polish: the paw peel after a pivot, slip on tight curves near 1 m/s.

### Session 56 — 2026-12-31 — Pages deploy, northern cardinals and puddle reflections

At the user's request we deployed `befabdd` **before** adding the birds and reflections. Remote `gh-pages` is `b80cef3` (verified
with `git ls-remote`; the local tracking ref is stale). The new features were
committed and pushed to `master` afterwards but are **not deployed**. Do not redeploy without user approval.

**What changed:**
- Male and female northern cardinals take turns flying across the lawn and perching on three cedar
  posts in dry daylight through golden hour. Tuck watches a low pass when sitting quietly; interactions
  take priority. The ball or Tuck can flush a bird. `src/audio/soundscape.ts` positions the existing
  nearby cardinal call on the post for the next phrase. Fireflies were already present; unchanged.
- `puddleReflection.ts` renders just the shed and its lights from below the lawn into a cached 384²
  HDR target. Layer 1 excludes all water receivers to avoid texture feedback. `rainShader.ts` distorts
  the projection with existing rings and blends over the sky before Fresnel. No dry-weather mirror
  pass. This is not a full-yard mirror (no Tuck or ball). Keep the material hooks chained with snow
  prints and the scenery/cache keys in `src/main.ts` current when changing lighting or doors.

**Verified:** 240/240 tests, strict TypeScript including unused checks, production build (usual chunk
warning), `git diff --check`. Headless Chrome: saw both birds and Tuck tracking, checked the audio
panner coordinates (not by ear), Low/High rain views, lit windows and open doors, mirror reuse and
weather switches; no WebGL errors. The temporary preview server and Chrome were stopped.

**Next:** review locally with the user, not on Pages. Temporary screenshots: `/tmp/tj-bird-rain/pair.jpg`.
- `/?debug&idle=on&rain=off&xmas=off&time=afternoon`: look for the first crossing around 5 s;
  `__tj.birds.summon()` shortens the wait while away. Enable sound with `M` to judge the call.
- `/?debug&rain=on&time=night&doors=open&pos=-2.96,0.58,6.59&tgt=-2.3,0.08,5.1` starts with full
  puddles. Try `__tj.setTimeOfDay(0.74)` for dusk. Check motion and reflections on a real phone.
- See `TODO.md` for the earlier Tuck behaviour/audio review and remaining device checks.

### Session 55 — 2026-12-30 — cleanups, visual polish, and parallel/cached fur bake

**Note:** `HANDOFF.md` was retired in `9ec856d` in favour of `AGENTS.md` (repo invariants and dev guide),
`README.md` (controls and layout), and `TODO.md` (living backlog).

**Commits (`0bf1e18..082c52f`, pushed to `master`, no deploy):**
- `9ec856d` docs: replace `HANDOFF.md` with `AGENTS.md`, `README.md`, and `LOOP.md`.
- `67a572e` fix: consolidate duplicated shed/step/liriope dimensions into `SHED` / `LIRIOPE_CLUMPS`
  (`src/scene/dimensions.ts`); FOV-aware world-pixel plane/depth tolerances + symmetric plane check +
  `depthPhi: 0.028` for half-res telephoto GTAO (`src/quality.ts`); near-black diffuse float glass
  (`color: 0x05080b`, `opacity: 0.52`, `specularIntensity: 0.45` in `src/scene/shed.ts`);
  `INDOOR_SKY_DOORS_CLOSED: 0.16`, closed-door `-Z` room-return bounce for recessed inner door leaves,
  and warm upward gable daylight behind the transom (`src/scene/interiorLightMask.ts`); snow coat
  `COAT_FILL: 45 → 20` (`src/scene/snowCoat.ts`); mobile `.compact .quality-panel` z-index (`src/style.css`).
- `3f64709` chore: add `@types/node`, include `"tests"` in `tsconfig.json`, and fix test narrowing checks.
- `082c52f` perf: remove dead `MC_NARROW_BAND` branch and wasted fur attribute bake in `polygonizePlain`;
  split `body` marching cubes across 2–3 parallel z-slab workers alongside `head + ears` and cache prod
  bakes in IndexedDB (`tajmashed.dogFur.v1`) keyed by `__DOG_FUR_HASH__` (`src/scene/dogFurMesh.ts`,
  `src/scene/dog.ts`, `src/scene/dogFur.worker.ts`, `vite.config.ts`, `tests/dogFurMesh.test.ts`).

**Verified:** 231/231 tests, strict `tsc` across `src/` and `tests/`, clean `npm run build` and
`git diff --check`. Headless Chrome prod (`vite preview`): cold boot 2,929 ms → 1,967 ms, warm IDB
cache hit ~1,260–1,315 ms, exact `11,764` body triangles, 0 console errors; visual checks on front
facade, transom close-up, closed/open interior, night facade, telephoto half-vs-full GTAO diffs, and
Tuck close-up.

**Next (from `TODO.md`):**
- User review of automatic shed pacing, fence sniffing patrols, doorframe peeking, jump-snap / tug-of-war
  feel + audio, and real-phone mobile test.
- Optional UX/behaviour polish: keyboard petting equivalent, idle/nap timing tuning, optional trample
  trail visibility, puddle reflections of the shed, Christmas plaid scarf / lit tree.

### Loop 3, session 13/20 (session 53) — 2026-12-29 — Tuck uses the shed by himself

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**The user has reviewed (all good):** session 20's dog movement (`8c1c554`), all the audio including the
barks, and a hand-started shed visit (walk in, leap, sounds on the crossing).

**Commits:** started at `81e7399`. `5c25b56` hind paws no longer re-step on the top step; `52ae523` coats dry
and shed snow faster indoors (`wetCoat.ts`, `insideShed`); `87cf608` he goes in by himself, back in after a
fetch, and sleeps on the mat; `e17e1c8` docs; `527a887` & `ec1fa23` handoff plan for fence, doorframe and tug. No deploy.

**How it behaves** (details: `docs/ball-fetch-and-gaits.md`, "Shed visit"). Node simulation, 20 min, one
seed, doors open: inside 88 % of the time in rain, 48 % in snow, 15 % on a dry day. Only with the idle activities on,
which `?debug` turns off: use `?debug&idle=on`, or `__tj.fetch.setIdle(true)`.

**Checked:** 213/213 tests (10 new), strict `tsc`, `npm run build` (usual chunk warning). Chrome, High, stills:
the leap's touchdown on the step (clean, fore paws first), a snowy shake on the mat (snow flies off), going in
by himself in the rain and sleeping on the mat, a fetch in the rain and back in (on the mat, shaking, 7.8 s after
dropping the ball).

### Loop 3, session 12/20 (session 52) — 2026-12-29 — quicker way out, shaking off and lying down in the shed

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 12 at `52f9721`; `601faaa` (behaviour, tests, docs) plus this handoff / TODO commit.
Earlier this loop: `9836a5f` shed visit, `9fc32d7` shed footing, `6241456` breath, `13cb854` hat fix,
`adc34fd` snowy coat, `f0825d5` whistle, `259e5df` petals, `ac6aad6` watching a butterfly, `99851e3` indoor walk
geometry, `8d8ec58` doorway camera, `8785438` paw sounds, `4c26506` indoor portraits. No deploy.
The loop's time budget ran out in this session.

**Done, all inside `SHED_VISIT` (still started by hand only: `__tj.fetch.startActivity('shed')`, `?debug`, doors
fully open).** Details in `docs/ball-fetch-and-gaits.md`, "Shed visit".
- Phase `leap`: a ball or whistle sets `visitRush`; from the mat he springs to the top step, then hops off.
  Chasing 1.5 s after a throw, sitting or lying (was ~5 s). Doors closing and an ordinary end still walk out.
- Phase `shake`: once per visit on the mat, if the coat is over `WET_SHAKE`; a ball breaks it off.
- Lying down on ~60 % of visits. `cmd.sitWeight` is led by `0.52 * exp(-2.4 t)` so sit + lie stay near 1 in the
  gait; if the easing rates in `dogGait.ts` change (5/s, 2.4/s), change it too.
- Shed footing must stay off for `leap` as for the other hops: its eased ground height would lag the body.

**Checked:** 203/203 tests (5 new in `tests/shedVisit.test.ts`), strict `tsc`, `npm run build` (usual chunk warning).
Chrome, High, stills: a whole visit through the Pup camera in the afternoon and on a rainy night, framed well
throughout; the shake in rain with drops flying; sit to lie; the leap from crouch to above the sill, clear of
the sill and leaf.
**Not checked:** motion (stills only); the leap's touchdown on the step (the stills stop just before it);
snow flying off in the shed (his coat only held 0.07, too little to shake); sounds by ear; Low quality; phones.

**Known limits:** called while still walking in, he goes on to the mat first, then turns and leaps. While the
doors wait for him the button already says "Open doors".

**Next recommended unit:** stills of the touchdown on the step (`/tmp/tj52/mk.py` writes the steps files; its
`__slow(f)` slows the page clock, which makes fast moves easy to catch; use more shots than 8) and a snowy shake
(`setInterval(()=>__tj.dog.setCoatSnow(1),50)` before he goes in). Then drying faster indoors, and going back
in after a fetch. Independent fallback: close-up AO teeth on mat and baseboard (archive session 23).

**Still outstanding:**
1. User review of session 20's dog movement (`8c1c554`), and listening to session 35's audio
   (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`),
   the barks timed with the animation, and thunder (session 24). Don't mark these reviewed.
2. After that review: let the AI choose the visit (rain, snow, sunny days: add `'shed'` to
   `startIdleActivity`), tug, fence sniffing, optionally stalking. Keep movement changes in separate commits.
   Fence runs at z −6.4, x 11.5 are beyond `YARD_BOUNDS`.
3. Live, older: standing on the top step facing the doors, his hind paws re-step forever (session 50 in the
   archive has the cause and a one-line fix; it changes live movement, so it waits for the review).
4. Session 42's snowy coat: shake and build-up not judged in motion; `COAT_FILL` in `snowCoat.ts` may be low.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj53 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=interior&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. `cam=interior` opens the doors by itself. The tool call
times out at 120 s: run longer step files with `setsid nohup … &` and poll the log. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

### Loop 3, session 11/20 (session 51) — 2026-12-29 — a scripted visit to the shed

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 11 at `f590bbb`; "feat: scripted shed visit" (state, door hold, tests, docs)
plus this handoff commit. Earlier this loop: `9fc32d7` shed footing, `6241456` breath, `13cb854` hat fix,
`adc34fd` snowy coat, `f0825d5` whistle, `259e5df` petals, `ac6aad6` watching a butterfly, `99851e3` indoor
walk geometry, `8d8ec58` doorway camera, `8785438` paw sounds, `4c26506` indoor portraits. No deploy.

**Done: Tuck can go into the shed, started by hand only.** With `?debug` and the doors fully open and him at
rest: `__tj.fetch.startActivity('shed')`. New state `SHED_VISIT` (`dogBehavior.ts`), phases
`go, climb, up, face, in, rest, turn, out, off`: round to the gap between the leaves, two hops up, over the
sill at 0.3 m/s, sits on the mat looking out for 14-24 s (can be petted), and back. The idle scheduler never
picks it, so ordinary play is unchanged. Details in `docs/ball-fetch-and-gaits.md`, "Shed visit".
- `visiting()` (from the first hop until he has hopped down) defers everything that would move him: a held or
  thrown ball, a whistle, idle off, doors closing. They set `visitLeave` and are honoured on the lawn.
  **Any new controller method that calls `enter()` needs that guard**, or the yard's collision ejects him.
- `holdsDoors`: `main.ts` (`doorCloseWait`) keeps the leaves open until he's down.
- Shed footing must be off during the hops (their landings use the yard's ground), hence phase `up`.

**Checked:** 198/198 tests (4 new in `tests/shedVisit.test.ts`), strict `tsc`, `npm run build` (usual chunk
warning). In Chrome at High, afternoon: a whole visit including "Close doors" while he sat inside; he came
out first, the doors shut, he sat on the step. Stills of the crossing both ways: paws on tread, sill and mat,
no visible toe clipping, belly clear. **Not checked:** motion (stills only), the Pup camera during a live
visit, paw sounds by ear, rain / snow, Low quality, phones.

**Known limits:** called from the mat, he needs ~5 s to come out (up to ~8 s if he was just walking in),
slow for a throw. While the doors wait for him the button already says "Open doors". After "Close doors" he
turns straight back toward the step as the leaves shut (only keep-outs nudge him, as before).

**Next recommended unit:** the live visit seen through the Pup camera and at night / in rain (steps files
`/tmp/tj51/mk.py`, `mk2.py`; the latter has the good side view from between the leaves). Then a quicker exit
for a throw: a hop from the mat over the sill to the tread instead of the walk. After that, in the visit:
shaking off on the mat when wet or snowy, and lying down for longer stays.
Independent fallback: close-up AO teeth on mat and baseboard (archive session 23).

**Still outstanding:**
1. User review of session 20's dog movement (`8c1c554`), and listening to session 35's audio
   (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`),
   the barks timed with the animation, and thunder (session 24). Don't mark these reviewed.
2. After that review: let the AI choose the visit (rain, snow, sunny days: add `'shed'` to
   `startIdleActivity`), tug, fence sniffing, optionally stalking. Keep movement changes in separate commits.
   Fence runs at z −6.4, x 11.5 are beyond `YARD_BOUNDS`.
3. Live, older: standing on the top step facing the doors, his hind paws re-step forever (session 50 in the
   archive has the cause and a one-line fix; it changes live movement, so it waits for the review).
4. Session 42's snowy coat: shake and build-up not judged in motion; `COAT_FILL` in `snowCoat.ts` may be low.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj52 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=interior&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. `cam=interior` opens the doors by itself. The tool call
times out at 120 s: run longer step files with `setsid nohup … &` and poll the log. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

### Loop 3, session 9/20 (session 49) — 2026-12-29 — photo-mode portraits in the shed

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 9 at `07fb62a`; `4c26506` indoor portraits, tests and docs, plus this
handoff / TODO commit. Earlier this loop: `6241456` breath, `13cb854` hat fix, `adc34fd` snowy coat,
`f0825d5` whistle, `259e5df` falling petals, `ac6aad6` watching a butterfly, `99851e3` indoor walk geometry,
`8d8ec58` doorway follow camera, `8785438` paw sounds. No deploy.

**Done: indoor G portraits, staged only.** `src/pupPortrait.ts` cuts to a shot of Tuck on
the mat, floor or fully open crossing. Sightlines use `canWalkInShed` up to the sill, then clear
the flared leaves rather than requiring tread underneath. The room may need a wider lens than 28°
to fit a profile on a tall screen (`view.fov` in `main.ts`); leave room for the tail. Angles are
best effort against walls. Ordinary outdoor portraits keep the old framing. No AI / gait changes.

**Checked:** 189/189 tests (4 new), `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`,
`npm run build` (usual chunk warning), diff check. High Chrome staged Tuck: from **cam=front**
run `/tmp/tj49/open/{desktop,mobile}.json` (window 900,720 / 500,1220, actual viewport 900×577 /
500×1077). The script selects Interior; starting at Interior already requests doors open.
Pictures/logs in `/tmp/tj49/final`. Mat, floor, sill, G ×3, refinement, 2700×1731 PNG in ~1.5 s,
back to Interior; clean console, camera, sun and GL state. Not a physical phone.
- Also verified session 37's **10 s sampling budget** indoors (`/tmp/tj49/slow/run.mjs` and
  `steps.json`): 80× CDP CPU throttle predicted 43 samples, took 43; `late/steps.json` in rain
  switched to 120× after the first few samples and hit the cutoff at 37/64. Valid stills,
  no cover left behind. PNG encoding is outside the budget (total ~14 / 19 s). No slow GPU test.

**Next recommended unit: opt-in indoor paw placement for the shelter TODO.** Keep it isolated
and test-only (no change to live movement pending review). See sessions 46–48 and
`docs/ball-fetch-and-gaits.md` Indoor walk geometry.
- Inspect `src/scene/dogGait.ts` around 586 (`groundAt`, `groundStep`, neutral plants, other
  callers) and `tests/dogGait.test.ts`. With explicit opt-in only, sample `getShedSurface` and
  let a paw on the top tread reach the sill rather than clamping it to the tread. Don't change
  normal step turns, yard ground or ball physics. Try scripted roots both ways STEP_POS ↔
  DOOR_MAT, check planted pad heights, slip, no drop through floor and mat, and dt=0.05.
- Later, deliberate climb/descent, door handoff and opt-in path for the AI; verify camera and
  sounds on the real crossing. Keep full swing required, with doors held until he's clear.
- Independent fallback: close-up AO teeth on mat and baseboard (archive session 23, scratch
  `/tmp/tj23/`, compare denoiser settings in `quality.ts` with controls and GPU cost).

**Still outstanding:**
1. User review of session 20's dog movement (`8c1c554`), and listening to session 35's audio
   (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`),
   the barks timed with the animation, and thunder (session 24). Don't mark these reviewed.
2. After movement review: using the new geometry for shelter, fetching and door handoff,
   occasional sunny visits; tug, fence sniffing and optionally stalking.
   Keep movement changes in separate commits. Fence runs at z −6.4, x 11.5 are beyond `YARD_BOUNDS`.

**Open from session 42 (snow on his back):** the shake and the build-up weren't judged by eye in motion, nor GPU time measured. How often
ordinary play gets the coat past 0.6 (where he shakes at home) is unknown; if too rarely, lower `COAT_FILL` in `snowCoat.ts`.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj50 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=interior&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

### Loop 3, session 8/20 (session 48) — 2026-12-29 — indoor paw sounds

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 8 at `fe55ce6`; `8785438` indoor paw sounds, tests and docs, plus this
handoff / TODO commit. Earlier this loop: `6241456` breath, `13cb854` hat fix, `adc34fd` snowy coat,
`f0825d5` whistle, `259e5df` falling petals, `ac6aad6` watching a butterfly, `99851e3` indoor walk geometry,
`8d8ec58` doorway follow camera. No deploy.

**Done: sound for staged indoor contacts.** `src/main.ts` passes `getPawSurface` from `src/scene/yard.ts`
to both footfall and land. Sill wins over tread only with actual swing fully open; floor and mat
don't depend on swing. No changes to yard heights, ball physics, gait or AI. `shedPaw` in
`src/audio/soundscape.ts` uses the usual `at(pos)` path: short bright tap on the sill board,
lower hollow knock and ticks on vinyl, soft brush on the mat. The existing roof tests keep
the paws dry. **Not heard by a person or tried on a real walk** (he can't go in yet).

**Checked:** 185/185 tests (2 new), `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`,
`npm run build` (usual chunk warning), diff check. Chrome High 900×600 Interior with doors open:
in `/tmp/tj48`, run `steps.json` with `PRE=/tmp/tj48/isolated.js` for staged dog callbacks
without ambience (8 steps/s at 1.2 m/s: tread −57, sill −49, vinyl −47, mat −56 dB RMS).
`mix.json` with `PRE=/tmp/tjnew/audiotap.js` for the whole mix (staged steps and landings):
peaks 0.107 dry / 0.177 rain / 0.078 snow. Wet/snow flags only on the lawn. Clean console.

**Next unit: photo-mode portraits in the shed** (see TODO's closed photo polish item).
- Read `src/pupPortrait.ts`, `tests/pupPortrait.test.ts`, and `src/main.ts` around 626. The
  outdoor planner sees the room as solid and the open doorway as overlapping hinge circles.
  Support `G` for a staged subject on the mat and nearby clear floor. Reuse the shared dimensions
  and `canWalkInShed` where appropriate. Prefer cutting to the shot over flying through walls,
  leaves or props. Don't change Tuck's movement. Keep ordinary outdoor portraits working.
- Test the angles, clearance and aspect ratios; stage him with the approach in `/tmp/tj47/door.json`
  (session 47), try `G`, paused refinement and a save (session 37, `/tmp/tj37/a.json`).
- For the later movement work see sessions 46–47, `docs/ball-fetch-and-gaits.md` Indoor walk
  geometry. Full swing only, STEP_POS ↔ DOOR_MAT. Need deliberate climb/descent and opt-in
  indoor footing for paws (`dogGait.ts` around 586). Verify camera and sound on the real crossing.

**Still outstanding:**
1. User review of session 20's dog movement (`8c1c554`), and listening to session 35's audio
   (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`),
   the barks timed with the animation, and thunder (session 24). Don't mark these reviewed.
2. After movement review: using the new geometry for shelter, fetching and door handoff,
   occasional sunny visits; tug, fence sniffing and optionally stalking.
   Keep movement changes in separate commits. Fence runs at z −6.4, x 11.5 are beyond `YARD_BOUNDS`.
3. Also without the user: refined stills from inside the shed and with the CPU / GPU throttled to
   exercise the time limit; AO teeth on the baseboard and mat edges (session 23).

**Open from session 42 (snow on his back):** the shake and the build-up weren't judged by eye in motion, nor GPU time measured. How often
ordinary play gets the coat past 0.6 (where he shakes at home) is unknown; if too rarely, lower `COAT_FILL` in `snowCoat.ts`.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj49 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=interior&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

### Loop 3, session 7/20 (session 47) — 2026-12-29 — Pup follow camera through the doorway

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 7 at `932d057`; `8d8ec58` doorway camera, tests and docs, plus this
handoff / TODO commit. Earlier this loop: `6241456` breath, `13cb854` hat fix, `adc34fd` snowy coat,
`f0825d5` whistle, `259e5df` falling petals, `ac6aad6` watching a butterfly, `99851e3` indoor walk geometry.
No deploy.

**Done: camera sub-item of sheltering inside.** No new dog movement yet. `src/pupFollowCam.ts`
uses the actual `shed.doorSwing`, not the request. With both leaves fully open and Tuck between
them or inside, selecting Pup no longer orders the doors shut. Projects the jambs and leaf tips
from him to limit the view (including a tween endpoint) and returns to the user's orbit outside.
See Indoor walk geometry in `docs/ball-fetch-and-gaits.md`. The separate photo portraits are unchanged.
The mat / adjacent floor are good spots, not every corner can be seen from outside. Extreme reverse
orbits on the lawn can still catch on the hinge circles as he approaches the steps; check again
on the real climb. Normal preset eases into the shot. No general change to door handoff yet.

**Checked:** 183/183 tests (7 new), `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`,
`npm run build` (usual chunk warning), diff check. Headless Chrome 900×600 High, clean console:
`/tmp/tj47/door.json` freezes his AI, stages him on the mat, selects Pup from Front, verifies full
swing, then stages him on tread, sill, nearby floor, mat again in rain. PNGs in `/tmp/tj47/`.
`sim.mjs` in there probes the approach at 1.2 m/s on mock positions.

**Next unit: paw sounds for the interior surfaces** (audio TODO). Can prepare and test with
staged contacts while waiting on the user's movement review. Don't change locomotion or ball physics.
- Read `src/main.ts` near `dog.onFootfall` / `dog.onLand` (~1230) and `src/audio/soundscape.ts`
  around 976. They only know `getYardSurface`, which reads as lawn in the room. Add a paw-only
  surface selection using `getShedSurface` in `src/scene/yard.ts` for full swing / indoor contacts;
  leave the outdoor SurfaceKind and ball untouched. Check sill vs. tread overlap and paws overhanging
  the step with doors shut. Don't emit wet or snowy paw effects inside.
- Differentiate click-vinyl, soft mat, sill. Route through existing room acoustics. Test surface
  choices and measure staged `__tj.dog.onFootfall` / land via `/tmp/tjnew/audiotap.js` (session 35).
  Document that it's staged only, don't mark the listening or actual indoor walks done.
- For future movement work see **session 46**: only full swing, deliberate climb/descent needed;
  yard collision circles overlap the opening. Use STEP_POS ↔ DOOR_MAT, not a diagonal through a jamb.
  Note `dogGait.ts` near 586 still samples the yard for paws; opt in to indoor footing separately.

**Still outstanding:**
1. User review of session 20's dog movement (`8c1c554`), and listening to session 35's audio
   (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`),
   the barks timed with the animation, and thunder (session 24). Don't mark these reviewed.
2. After movement review: using the new geometry for shelter, fetching and door handoff,
   occasional sunny visits; tug, fence sniffing and optionally stalking.
   Keep movement changes in separate commits. Fence runs at z −6.4, x 11.5 are beyond `YARD_BOUNDS`.
3. Also without the user: refined stills from inside the shed and with the CPU / GPU throttled to
   exercise the time limit; AO teeth on the baseboard and mat edges (session 23).

**Open from session 42 (snow on his back):** the shake and the build-up weren't judged by eye in motion, nor GPU time measured. How often
ordinary play gets the coat past 0.6 (where he shakes at home) is unknown; if too rarely, lower `COAT_FILL` in `snowCoat.ts`.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj48 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

### Loop 3, session 6/20 (session 46) — 2026-12-29 — walkable shed geometry

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 6 at `24a6063`; `99851e3` indoor walk geometry + tests + docs,
plus this handoff / TODO commit. Earlier this loop: `6241456` breath, `13cb854` hat fix, `adc34fd`
snowy coat, `f0825d5` whistle, `259e5df` falling petals, `ac6aad6` watching a butterfly. No deploy.

**Done: walkable floor and doorway** (first sub-item of sheltering inside). Pure geometry only;
no change to Tuck's AI, movement, or the ball. In `src/scene/yard.ts` use
`canWalkInShed(from, to, radius, shed.doorSwing)` to check a whole leg, then
`getShedSurface(x, z)` for footing. Route `STEP_POS` ↔ `DOOR_MAT` ↔ clear floor, tested with
his 0.22 m radius. See Indoor walk geometry in `docs/ball-fetch-and-gaits.md`. Measurements for
rendering and walking now in `src/scene/interiorLayout.ts` (including BENCH, DOG_BED, DOOR_MAT).

**Gotchas for later:** only full swing allows the crossing. Wait for actual swing 1, not the request.
The sill stands 44 mm above the tread and laps it by 15 mm; the mat is 12 mm above the floor.
Support over the left half of the doorway ends at the sill. No change to the outdoor swing circles:
they overlap the crossing and are NOT usable on the stairs with open doors. The old three passes
of `resolveYardCollision` can leave a disc a cm or two into the shed's padded margin by the hinges
(centre outside). Future AI needs a deliberate climb/descent between the clear yard and top step,
not a call to ordinary outdoor steering at the door. Keep the doors fully open until he's out.

**Checked:** 176/176 tests (6 new), `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`,
`npm run build` (usual chunk warning), diff check. Compared with `24a6063` (before files in
`/tmp/tj46/before`): all 172 prop index/attribute buffers match byte for byte, yard surfaces
and 132,300 collision queries identical (ball/dog radii × 3 swings × with/without steps).
No visual or movement changes to check in the browser.

**Next unit: pup follow camera through the open doorway** (last sub-item of sheltering inside).
Can be implemented and tested on mock positions without changing dog behaviour or waiting on review.
- Read `src/pupFollowCam.ts`, `tests/pupFollowCam.test.ts`, the host in `src/main.ts` near line 359
  and the door visibility logic in `src/pupPortrait.ts`. Currently `SHED_VIEW_BOX` blocks every ray
  from inside, and the host passes `doorsWanted`, not the actual swing.
- Keep the camera outside. Frame the mat / nearby indoor floor through the opening with both
  leaves fully open; avoid clipping the lintel, jambs and leaves. Preserve the user's orbit and
  normal outdoor handling, including when the doors are moving. Test both directions along the
  crossing and a stationary pup on the mat, plus a preset tween. For visual checks, stage Tuck on
  the mat in the debug scene (or temporary harness) without committing a new dog behaviour.

**Still outstanding:**
1. User review of session 20's dog movement (`8c1c554`), and listening to session 35's audio
   (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`),
   the barks timed with the animation, and thunder (session 24). Don't mark these reviewed.
2. After movement review: using the new geometry for shelter, fetching and door handoff,
   interior floor sound, occasional sunny visits; tug, fence sniffing and optionally stalking.
   Keep movement changes in separate commits. Fence runs at z −6.4, x 11.5 are beyond `YARD_BOUNDS`.
3. Also without the user: refined stills from inside the shed and with the CPU / GPU throttled to
   exercise the time limit; AO teeth on the baseboard and mat edges (session 23).

**Open from session 42 (snow on his back):** the shake and the build-up weren't judged by eye in motion, nor GPU time measured. How often
ordinary play gets the coat past 0.6 (where he shakes at home) is unknown; if too rarely, lower `COAT_FILL` in `snowCoat.ts`.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj47 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

### Loop 3, session 5/20 (session 45) — 2026-12-29 — watching a butterfly

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 5 at `08de763`; `ac6aad6` watching a butterfly + tests + docs, plus this
handoff / TODO commit. Earlier this loop: `6241456` breath, `13cb854` hat fix, `adc34fd` snowy coat,
`f0825d5` whistle, `259e5df` falling petals. No deploy.

**Done: watching a butterfly** (TODO, More dog behaviours). Watching rather than stalking. No gait,
locomotion, RNG draw or idle scheduling changes. `main.ts` passes the live flight slots to `createDog`.
When quietly seated at home Tuck can notice one flying within 3 m, perk his ears and follow it
for up to 4 s. He keeps the same target even as another passes closer. See `watchButterfly` in
`dogBehavior.ts` and Attention in `docs/ball-fetch-and-gaits.md`. Flight seed changed to 5317: the
first one now approaches from the left, in view of Tuck on the step; the old first approach was
outside his head yaw range. If he heads off on another activity first, he won't watch it.

**Checked:** 170/170 tests (5 new), `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`,
`npm run build` (usual chunk warning), diff check. Headless Chrome High: front winter natural
arrival, spring front and nearer side view, idle off → on, time, rain / Christmas and season switches.
GL error 0. `?debug&idle=on&season=spring`, `__tj.fetch.getState().expression === 'butterfly'`.
Nose within 1–3° of the flyer in settled samples. Tiny from front, clearer from the side.
Steps and shots in `/tmp/tj45` (side.json advances the flight manually; winter.json just waits).
`node /tmp/tj45/new-sim.mjs`: seated throughout, first watch ~15–18 s all seasons, 30/60/120 Hz.

**Next unit: walkable shed geometry** (first sub-item of sheltering inside, TODO). Work on the
spatial model and tests only, without changing Tuck's current movements. No human gate on this.
- Read `src/scene/yard.ts` and `tests/yard.test.ts`. Keep the ordinary yard / ball and outside
  routing blocked by `SHED_BOX`; add an opt-in path for Tuck from the top step through the fully
  open doorway, with the sill and indoor floor at the right heights. The open doors' current
  circular keep-outs are for outside, not usable as the sides of the passage.
- Use `dimensions.ts`, `shed.ts`, `interiorProps.ts` and `interiorFurnishings.ts` for real wall,
  threshold, bench, ladder, bed and bowl measurements. Share constants rather than importing
  render code into the yard. Test both directions, walls, props, closed / partial doors and
  unchanged outdoor behaviour. Keep the geometry independent of future AI decisions.

**Still outstanding:**
1. User review of session 20's dog movement (`8c1c554`), and listening to session 35's audio
   (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`),
   the barks timed with the animation, and thunder (session 24). Don't mark these reviewed.
2. After movement review: using the new geometry for shelter, fetching and door handoff, pup camera,
   interior floor sound, occasional sunny visits; tug, fence sniffing and optionally stalking.
   Keep movement changes in separate commits. Fence runs at z −6.4, x 11.5 are beyond `YARD_BOUNDS`.
3. Also without the user: refined stills from inside the shed and with the CPU / GPU throttled to
   exercise the time limit; AO teeth on the baseboard and mat edges (session 23).

**Open from session 42 (snow on his back):** the shake and the build-up weren't judged by eye in motion, nor GPU time measured. How often
ordinary play gets the coat past 0.6 (where he shakes at home) is unknown; if too rarely, lower `COAT_FILL` in `snowCoat.ts`.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj46 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

### Loop 3, session 4/20 (session 44) — 2026-12-29 — falling camellia petals

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 4 at `c34b80e`; `259e5df` petals + tests, plus this docs commit. Earlier in this loop:
`6241456` breath, `13cb854` hat fix, `adc34fd` snow on his back, `f0825d5` whistle. No deploy.
(`8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done: falling camellia petals** (TODO, More dog behaviours). In winter and especially spring, a gust
can dislodge a loose outer petal instead of a dead oak leaf. `environment.ts` saves the positions of four
yard-facing flowers. A petal (`camellia.ts`) glides from one toward the far edge of `FALLEN_BLOOMS`.
The shrub is behind the camera; earlier tests aiming for the whole drift lost the chase off the bottom
of the frame. The petal only becomes a target below 2.1 m. Same snapshot, gusts, pounce / pin and
automatic spawn switch as oak leaves (`blowingLeaves.ts`), no gait or behaviour changes. As with
leaves, rain and Christmas stop new releases but don't remove one in flight; fall hides it with the flowers.

**Checked:** 165/165 tests (3 new, including a real petal through `LEAF_CHASE`), strict unused checks
(`npx tsc --noEmit --noUnusedLocals --noUnusedParameters`), build (usual chunk warning), diff check.
Headless Chrome High front, `?debug&idle=on&season=spring`, `__tj.fetch.dropPetal()`: notice → chase →
inspect on screen, tiny red petal (about 5 px) pinned at x −1.96, z 5.64. Also season / rain / Christmas
switches, GL error 0. Debug drops work even with idle off but he won't chase then; use
`__tj.fetch.setIdle(true)`. Steps / shots in `/tmp/tj44` (front.json, f6.png, f8.png, f10.png, switch.json).
Not checked on a phone.

**Next unit: Tuck watching a butterfly** (TODO, More dog behaviours). Do just the watching, no
stalking / locomotion changes before the movement review. Use the existing head-look / ears while
resting, yield to the ball, pointer, petting and the whistle, and don't interrupt naps. See
`src/scene/butterflies.ts` (`flight.flyers`), `main.ts` (`butterflies.update`, `dog.setLeaf`), and
grep the attention / gaze priorities in `dogBehavior.ts`. Test a nearby flyer and the priorities;
check seasons, time of day, weather, idle off. No human gate on reusing the existing expressions.

**After that:**
1. **The user's review:** session 20's dog movement (`8c1c554`), and listening to session 35's audio
   (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`),
   the barks timed with the animation, and thunder (session 24).
2. After the movement review: sheltering inside, tug, stalking, fence sniffing. Fence runs are at
   z −6.4, x 11.5 (`environment.ts`), beyond `YARD_BOUNDS` (minZ −4.6, maxX 7.6), so don't just add
   sniff spots there. When he can walk inside, give the floor its own paw-step sound (`footfall`).
3. Also without the user: refined stills from inside the shed, and with the CPU / GPU throttled to
   exercise the time limit; AO teeth on the baseboard and mat edges (session 23); a dragonfly in spring and fall.

**Open from session 42 (snow on his back):** the shake and the build-up weren't judged by eye in motion, nor GPU time measured. How often
ordinary play gets the coat past 0.6 (where he shakes at home) is unknown; if too rarely, lower `COAT_FILL` in `snowCoat.ts`.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj45 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

### Loop 3, session 3/20 (session 43) — 2026-12-29 — whistle for Tuck

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens; it used up this session),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 3 at `d66eec8`; `f0825d5` whistle, plus this docs commit. Earlier in this loop:
`6241456` breath, `13cb854` hat fix, `adc34fd` snow on his back. No deploy.
(`8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done: whistle for Tuck** (W or the first round button at the top right, even when muted).
- `main.ts` snapshots a place in view via `pickOfferSpot`, falling back to outside the doorway from inside, or
  toward the camera. `dogBehavior.ts` keeps it clear of the open doors. `CALLED`: hear (perk, tilt, answer
  with the normal bark cooldown), come, here (tap, sit facing you, pettable), then home. Jump, shake and
  return climb finish first. During a fetch he brings the ball to you instead, via DROP_BALL and BEGGING.
  A grab wins. See `docs/ball-fetch-and-gaits.md`. Debug: `__tj.fetch.call()`, `__tj.dog.activity`.
- `soundscape.ts` plays two breathy slides at the listener through the room / yard bus. The button lights
  briefly. At ≤370px wide the title hides to make room for the five full-size touch targets.

**Checked:** 162/162 tests including 8 new behaviour + gait tests in `tests/dogExpressions.test.ts`;
`npx tsc --noEmit --noUnusedLocals --noUnusedParameters`, build (usual chunk warning), diff check.
Headless Chrome High front: W → hear → here, button worked muted too, GL error 0. With sound on:
−25.8 dB RMS / 0.117 peak over 460 ms vs −43.7 dB ambience (not listened to). Low mobile emulation at
320/375/390: no overlap; clicked the button at 390, he sat just above the dock. Scripts, logs and shots in
`/tmp/tj43` (check.json, mobile.mjs + mobile.json, here.png, phone.png). Not checked: real phone, subjective
sound, extreme orbit angles; the interior preset faces *away* from the doorway so turn to see him there.

**Next unit: falling camellia petals** (TODO, More dog behaviours). Start with the existing blowing leaves
(`src/scene/blowingLeaves.ts` and its environment wiring) and bloom positions in `yard.ts`. In flowering
seasons only, add occasional fluttering pink petals, sharing the leaf snapshot / pounce path for a chase
without changing the gaits. Check season switches, rain / Christmas suppression, and that existing leaf
chases and paw movement tests still pass. No human gate on this.

**After that:**
1. **The user's review:** session 20's dog movement (`8c1c554`), and listening to session 35's audio (`M`, Interior view, doors open
   and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`), the barks timed with the animation, and thunder (session 24).
2. After the movement review, anything that changes how he moves: sheltering inside, tug, watching a butterfly (feed him
   `flight.flyers` the way `dog.setLeaf` gets the leaf). When he can walk inside, give the floor its own paw-step sound (`footfall`).
3. Also without the user: refined stills from inside the shed, and with the CPU / GPU throttled to exercise the time limit; the AO
   teeth on the baseboard and mat edges (session 23); a dragonfly in spring and fall; falling camellia petals he can chase like the leaves.

**Open from session 42 (snow on his back):** the shake and the build-up weren't judged by eye in motion, nor GPU time measured. How often
ordinary play gets the coat past 0.6 (where he shakes at home) is unknown; if too rarely, lower `COAT_FILL` in `snowCoat.ts`.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** run step files with
`OUT=/tmp/tj44 PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`
(make the `OUT` folder first; steps are `{js}`, `{wait}`, `{shot}`, `{key}`; `/tmp/tj42/d.json` is an example). Contact sheets:
`nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by another program.** Don't read a picture in the
same batch of tool calls that makes it.

### Loop 3, session 2/20 (session 42) — 2026-12-29 — snow on his back

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`, `dog.ts`,
`foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`, `TODO.md` (grep `- [ ]`) or this file whole, don't grep
"bark" in `src`, and don't `ls /tmp/tj*`. **Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits this session:** `13cb854` hat fix, `adc34fd` snow on his back, plus this docs commit. Earlier in this loop: `6241456` breath.
(`8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done:**
- **Snow on his back** (Christmas mode). `src/scene/snowCoat.ts` (pure): `coat` 0..1 fills in 45 s out in the snow (half as fast at a
  run), melts in 150 s under the roof, in 8 s once the mode is off, and flies off in a shake. `christmas.ts` steps it (`amt.coat`; the
  Christmas shaders stay until it is 0). Above 0.6 he shakes when he gets home (`snowAsWet` goes into `behavior.setCoatWet`; `dog.ts`
  keeps wet and snow apart). The spray in `onShake` scales with it.
- The look is `COAT_VERTEX` / `COAT_APPLY` in `snowShader.ts`, behind `TJ_XMAS` and `TJ_SNOW_COAT` (`markSnowCoat`, next to `markWetCoat`
  in `main.ts`). It uses the rest pose, so it stays put as he moves. Each coat material says where it is on the hair with the defines from
  `snowCoatDefines` in `dog.ts` (`TJ_COAT_TIP`, `TJ_COAT_AMOUNT`, `TJ_COAT_REST` for the guard hairs). A full coat is kept a dusting on
  purpose (`0.46 * k + 0.2`): anything more read as a flat grey blanket, and larger clumps read as cow patches.
- **Santa hat:** the two open cones left a hole on the outside of the fold; a felt ball fills it (`santaHat.ts`).

**Checked:** 154/154 tests (new: `tests/snowCoat.test.ts`), `tsc`, build. Headless Chrome on High: dustings of 0.25 / 0.5 / 1 by day, full at
night, on the run; a real trip out filled it, he shook at home (0.77 → 0.07) with the spray, and with the mode off it reached 0 and no
material kept `TJ_XMAS`. Low quality, and switching straight to rain: fine. No GL errors.
**Not checked:** the shake and the build-up by eye in motion; GPU time; the user's opinion. In the browser the coat was set by hand to 0.8 before
the shake (a trip of about 6 s gave 0.075), so how often ordinary play gets him past 0.6 is unknown; if too rarely, lower `COAT_FILL`.

**Next, in the recommended order:**
1. **Whistle / call Tuck** (`TODO.md`, "More dog behaviours"): a key and a button; ears up, head tilt, then he trots to the camera's side of the
   lawn and looks up. It reuses the gaits and expressions he has, so it needn't wait for the movement review. Not designed yet: start from
   how `setAttention`, `express` and the begging / wander states work in `dogBehavior.ts`, and synthesize the whistle in `soundscape.ts`.
2. **The user's review:** session 20's dog movement (`8c1c554`), and listening to session 35's audio (`M`, Interior view, doors open
   and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`), the barks timed with the animation, and thunder (session 24).
3. After the movement review, anything that changes how he moves: sheltering inside, tug, watching a butterfly (feed him
   `flight.flyers` the way `dog.setLeaf` gets the leaf). When he can walk inside, give the floor its own paw-step sound (`footfall`).
4. Also without the user: refined stills from inside the shed, and with the CPU / GPU throttled to exercise the time limit; the AO
   teeth on the baseboard and mat edges (session 23); a dragonfly in spring and fall; falling camellia petals he can chase like the leaves.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart. (The breath and the snow on his back don't move while paused.)

**Scratch tooling:** `/tmp/tj42/d.json` (zoomies, coat, shake at home, thaw; `__side()` puts the camera beside him) and `e.json` (Low, then rain). Run with
`OUT=/tmp/tj42/new PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`.
`__tj.xmas.state.coat = 1` sets the snow. Contact sheets: `nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by
another program.** Don't read a picture in the same batch of tool calls that makes it.

### Loop 3, session 1/20 (session 41) — 2026-12-29 — the pup's breath in the cold

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`, `dog.ts`,
`foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts` or this file whole, don't grep "bark" in `src`, and don't
`ls /tmp/tj*`. **Reading §1 is enough to start** (§1b–§5 are long; grep them when needed). This session used up its context on
reading, and stopped at half of the item because of it.

**Commits this session:** `6241456` breath, plus this docs commit. (`8c1c554`, the dog movement, is **still not reviewed by the
user**; this session's work doesn't touch how he moves.)

**Done:** his breath shows while Christmas mode is on (`cold` = the mode's `weather`), day and night:
- `src/scene/breathPuffs.ts` (pure): an exhale every 3 s at rest to 0.55 s flat out (`REST_PERIOD`, `PANT_PERIOD`), following an
  `effort` that builds in seconds and takes about half a minute to calm down. `blow(seconds, strength)` is a breath out now: `main.ts` calls it for barks
  (not the muffled dream ones) and yawns.
- `src/scene/breath.ts`: one Points draw, hidden with no puffs alive. Lit by the sky, the Christmas lights and the room, plus a
  soffit downlight term worked out in `christmas.ts` (without it the breath was invisible at night). Opacity: `emit()` in `breathPuffs.ts`.
- `dog.getNose(pos, dir)` is new. `xmas.update` takes the soffit level as a fifth argument.

**Checked:** 150/150 tests (new: `tests/breath.test.ts`), `tsc`, build. Headless Chrome on High: visible by day and at night with him
sitting on the step, no GL error, gone after switching the mode off.
**Not checked:** the motion by eye; a bark's puff (the bark still was taken without confirming that he barked, and shows no clear
puff); after a run in the browser; Low quality; GPU time; the user's opinion.

**Next, in the recommended order:**
1. **Snow dusting on his back**, the other half of the same `TODO.md` item. Designed, no code written:
   - State: `coat` 0..1 in `christmas.ts`, about 45 s out in the open to fill (`amt.fall`, `snowOpenness` at his body), slower while he
     runs, melting over about 150 s under the roof and 8 s once the mode is off (include it in `fadedOut` / `active`). While he shakes:
     `coat *= exp(-2.3 * dt * dog.shakeAmount)`. Scale the `snowfall.spray` count in `main.ts` `onShake` by it.
   - Shader: `tjSnow` is full, so add a `snowCoatState` array to `snowUniforms.ts` and a uniform next to `tjSnow` in `installSnowShader`.
     Behind `TJ_XMAS` and a new define `TJ_SNOW_COAT` (mark the materials where `main.ts` calls `markWetCoat`), mix `diffuseColor` to
     `SNOW_ALBEDO` in `SNOW_APPLY`. Use the **rest pose** (attributes `position` and `normal.y`, passed as a varying from the `common`
     and `project_vertex` chunks), so that it stays put on the coat as he moves. Guard hairs are instanced: their rest position
     is `hairRoot`, not `position`. Clumps from `tjSnowNoise`, more on the strand tips (`vFurH`, `vCardTip`), about half as much on the head.
   - Shake when he gets home: `rain.ts` calls `dog.setCoatWet` every frame, so keep wet and snow apart in `dog.ts` and pass
     `max(wet, 0.5 * snow)` to `behavior.setCoatWet` (it shakes above 0.3). No change in `dogBehavior.ts`.
2. **The user's review:** session 20's dog movement (`8c1c554`), and listening to session 35's audio (`M`, Interior view, doors open
   and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`), the barks timed with the animation, and thunder (session 24).
3. After the movement review, anything that changes how he moves: sheltering inside, whistle, tug, watching a butterfly (feed him
   `flight.flyers` the way `dog.setLeaf` gets the leaf). When he can walk inside, give the floor its own paw-step sound (`footfall`).
4. Without the user: refined stills from inside the shed, and with the CPU / GPU throttled to exercise the time limit; the AO
   teeth on the baseboard and mat edges (session 23); a dragonfly in spring and fall.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart. (The breath doesn't move while paused, so it isn't in it.)

**Scratch tooling:** `/tmp/tj41/a.json` (breath close-ups by day, barking, at night, then the mode off). Run with
`OUT=/tmp/tj41/new PORT=96xx WIN=900,600 LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`.
Contact sheets: `nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by another program.** Don't
read a picture in the same batch of tool calls that makes it.

### Loop 2, session 10/10 (session 40) — 2026-12-29 — butterflies (last session of this loop)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`,
`foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts` or this file whole, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long, and printing §5 costs a lot of context; grep them when needed).

**Commits this session:** `a1f8a86` butterflies, plus this docs commit. Earlier in this loop: `c8decca`, `3f46011` seasons,
`ddb75b2` portraits, `a5c0881` small-screen UI, `db4c8c8` shed acoustics, `e007f00` door leak, `f925863` refined stills,
`54950d4` room light in the yard, `121135a` shadows in it. (`8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done:** butterflies over the front lawn on dry, sunny afternoons:
- `src/scene/butterflyFlight.ts` (pure): the flight and the states `away → fly ⇄ perch → leave`. `CAST` says who is about in
  each season: winter a lone cloudless sulphur, spring a tiger swallowtail and two sulphurs, fall two gulf fritillaries and a
  sulphur. The first arrives 3–7 s after loading. They leave when `sunny` drops to 0.5 (about time 0.42), in rain, or with
  Christmas weather or snow cover. `flightMinZ(x)` keeps them clear of the steps and the doors' swing. They fly up and away
  from the pup (0.75 m) and the ball (0.3 m), the `threats`.
- `src/scene/butterflies.ts`: two wings and a body per butterfly, coloured per vertex; about 1.25 x life size. The patterns are
  the `paint` functions. A little sunlight comes through the wings (`onBeforeCompile`).
- Always on, no button. `__tj.butterflies.flight.summon()` brings in the ones that are away; `.flight.flyers` has their states.

**Gotchas:** in three r187 `vColor` is a vec4 in the fragment shader (use `diffuseColor.rgb`). `THREE.MathUtils.smoothstep`
takes `(x, min, max)` and does not work with min > max; the one in `mathUtil.ts` takes `(e0, e1, x)` and does. The liriope perches
are leaf tops read off the generated plants, so they must be measured again if the clumps in `environment.ts` change (or its `rng`
draws before them); `/tmp/tj40/lir.json` prints them. Parallel tool calls race: don't read a picture in the same batch that makes it.

**Checked:** 147/147 tests (new: `tests/butterflies.test.ts`), `tsc`, build. In headless Chrome on High: every species flying and
sitting, close up; they leave in rain and at golden hour and don't come at Christmas; no GL errors. On Low: they hold still while
photo mode is paused; no GL errors. GPU time with them shown / hidden (winter, one butterfly): 5.50, 5.43 / 5.36, 5.44 ms, no
difference above the noise; 3 to 6 more draw calls.
**Not checked:** the motion itself, by eye (only stills and the simulated paths); GPU time with three about; a real laptop or
phone; the user's opinion.

**Next, in the recommended order:**
1. **The user's review**, since most of what is left waits on it: session 20's dog movement (`8c1c554`), and listening to session
   35's audio (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`), the barks
   timed with the animation, and thunder (session 24).
2. After the movement review, anything in the dog modules: sheltering inside, whistle, tug, breath vapour, snow on his back,
   watching a butterfly (feed him `flight.flyers` the way `dog.setLeaf` gets the leaf). When he can walk inside, give the floor
   its own paw-step sound (`footfall`).
3. Without the user: refined stills from inside the shed, and with the CPU / GPU throttled to exercise the time limit.
4. AO polish: session 23 in the archive (the baseboard and mat edges still show small dark teeth in close-ups).
5. A dragonfly in spring and fall: clear wings (needs a transparent material), straight darts and hovering, perching on the liriope.

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart. (The butterflies don't move while paused, so they aren't in it.)

**Scratch tooling:** `/tmp/tj40/`: `gen.py` writes `a.json` (each season, flying and sitting), `genb.py` `b.json` (GPU on / off, rain,
golden hour, Christmas; takes over 2 minutes, run it in the background), `d.json` (paused). Run with
`OUT=/tmp/tj40/new PORT=96xx LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`.
Contact sheets: `nix shell nixpkgs#imagemagick -c magick montage`. 5180 was serving. **5181 is taken by another program**: use
another port (5197 worked) for an A/B worktree, and check that it serves the page first. Importing a module in the page can give a
second copy: change shared uniforms through `__tj.renderer.properties.get(material).uniforms`.

### Loop 2, session 9/10 (session 39) — 2026-12-29 — shadows in the light from the shed

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`,
`foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts` or this file whole, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long, and printing §5 costs a lot of context; grep them when needed).

**Commits this session:** `121135a` shadows, plus this docs commit. Earlier in this loop: `c8decca`, `3f46011` seasons,
`ddb75b2` portraits, `a5c0881` small-screen UI, `db4c8c8` shed acoustics, `e007f00` door leak, `f925863` refined stills,
`54950d4` room light in the yard. (`8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done:** the pup, the ball and the Christmas snowman now cast shadows in the bulb's light outside the shed at night
(`src/scene/roomShadows.ts`):
- Each is one or more round cones in a shared uniform array, `roomBlockers` (`tjRoomBlockers` in GLSL): seven for the pup
  (trunk, neck and head, tail, legs), one each for the ball and the snowman. `tjInteriorLightReach` tests the ray to the
  bulb against them, only where the beam lands and only with the glow on (`tjInteriorLight.z > 0.03`, so not by day).
- `main.ts` refreshes them every frame, after the pup and Christmas mode update: `dog.castRoomShadow()` (reads the skeleton,
  changes nothing in the pup's behaviour), `setBallBlocker`, `setSnowmanBlocker`.
- To add another blocker, raise `COUNT` there. Values must stay finite: three reads the first number of a uniform array to
  tell its type, so a NaN would break the upload (`setRoomBlocker` guards this).

**Checked:** 139/139 tests (new: `tests/roomShadows.test.ts`), `tsc`, build. Looked at in headless Chrome at night: on High,
the pup on the step and held mid-trot on the lawn from three sides with his cones on and off, the ball lying and held up,
and the snowman in the snow; on Low, one of the lawn views. No false shading seen on the coat. No GL errors. GPU time with the
pup's cones on / off: 5.22, 5.57 / 5.24, 5.46 ms on High, 3.94, 4.41 / 4.10, 4.21 on Low, so no difference above the noise. That
compares empty cones, not the previous commit.
**Not checked:** day and rain pictures (by day the new code is skipped); a real laptop or phone (21 more fragment uniform
vectors per lit material); the user's opinion.
**Left as is:** the soft glow from the doorway and window (`tjRoomGlow`), and falling snow, ignore the blockers. The
snowman's arms and hat cast no shadow of their own.

**Next, in the recommended order:**
1. A butterfly / dragonfly on sunny afternoons, not started. As its own module like `fireflies.ts`: added to the scene next
   to it (before the warm-up compile), updated next to `fireflies.update` in `main.ts` with the weather factors used there,
   but by day. Off in rain, snow and at night; keep clear of the shed. Perches: `FALLEN_BLOOMS` in `yard.ts` (gone in fall,
   see `setBloomsOnLawn`) and the liriope. The pup watching it touches the dog modules, so leave that for item 5.
2. Refined stills from inside the shed, and with the CPU / GPU throttled to exercise the time limit.
3. AO polish: session 23 in the archive (the baseboard and mat edges still show small dark teeth in close-ups).
4. The user needs to listen to session 35's audio: `M`, Interior view, doors open and shut, rain on. Knobs:
   `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`. Same time: the bark item and thunder (session 24).
5. After the user has reviewed session 20's movement: anything in the dog modules (sheltering inside, whistle, tug,
   breath vapour, snow on his back). When he can walk inside, give the floor its own paw-step sound (`footfall`).

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** `/tmp/tj39/`: `gen.py` writes `a.json` (step, chase, held ball, Christmas), `gen2.py` `b.json` (the pup held
in the beam, cones on / off, GPU), `sheet.py <out> <cols> <pngs>` a contact sheet. `/tmp/tj38/`: `gen.py` writes `b.json`
(day, night, side, inside, rain, doors, dusk). Run with
`OUT=/tmp/tj39/new PORT=96xx LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`.
5180 was serving. **5181 is taken by another program**: use another port (5197 worked) for the A/B worktree, and check
that it serves the page first. Importing a module in the page can give a second copy: change shared uniforms through
`__tj.renderer.properties.get(material).uniforms`.

### Loop 2, session 8/10 (session 38) — 2026-12-29 — the lit shed shines into the yard

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`,
`foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts` or this file whole, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits this session:** `54950d4` room light in the yard, plus this docs commit. Earlier in this loop: `c8decca`,
`3f46011` seasons, `ddb75b2` portraits, `a5c0881` small-screen UI, `db4c8c8` shed acoustics, `e007f00` door leak,
`f925863` refined stills. (`8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done:** the interior bulb used to stop at its 4.4 m cutoff, so almost nothing reached the lawn. Now, on any night (not
only in the snow), all in `src/scene/interiorLightMask.ts`:
- The bulb carries on outside (`tjBulbThrough`, fading out at 9–14 m) as crisp patches through the doorway, the four
  window panes and the closed doors' top lites. Each door leaf casts its real shadow, so the beam widens as the doors swing.
- The lit room is a soft area light in the doorway and window (`tjRoomGlow`), less what the open leaves hide. Knob:
  `ROOM_RADIANCE`.
- Snowflakes and kicked-up snow light up in it (`roomSpillGlsl`, `tjRoomSpill` in `snowfall.ts`). Raindrops don't yet.
- `maskState[2]` is the room's radiance (`setInteriorLightGlow`, set with the bulb's intensity); below 0.03, as by day, the
  soft part is skipped. The bulb's colour, place and falloff are `INTERIOR_LIGHT`; **the shed's light must keep using it**.

**Checked:** 136/136 tests (new: `tests/interiorLight.test.ts`, which fails if a three update moves a shader hook), `tsc`,
build. In headless Chrome on High, before / after: day and dusk unchanged (mean difference under 0.5 of 255); night, rain,
from inside, doors shut. After only: five fixed door positions, Christmas night. No GL errors on High or Low.
**Not checked:** GPU cost (the timer swung between 3.3 and 5.4 ms with the change, 4.8 and 14 ms without, so it only rules
out a big jump); the Low pictures weren't looked at; a real laptop; the user's opinion of the brightness.
**Seen, not fixed:** only the door leaves block this light, so the ball, the pup and the snowman cast no shadow in it.

**Next, in the recommended order:**
1. Shadows in the room light: a few spheres (ball, pup, snowman) tested against the ray to the bulb in `tjBulbThrough`,
   through a second shared uniform next to `maskState`.
2. A butterfly / dragonfly on sunny afternoons, as its own module like `fireflies.ts` (off in rain, snow and at night;
   avoid the shed). The pup watching it touches the dog modules, so leave that for item 6.
3. Refined stills from inside the shed, and with the CPU / GPU throttled to exercise the time limit.
4. AO polish: session 23 in the archive (the baseboard and mat edges still show small dark teeth in close-ups).
5. The user needs to listen to session 35's audio: `M`, Interior view, doors open and shut, rain on. Knobs:
   `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`. Same time: the bark item and thunder (session 24).
6. After the user has reviewed session 20's movement: anything in the dog modules (sheltering inside, whistle, tug,
   breath vapour, snow on his back). When he can walk inside, give the floor its own paw-step sound (`footfall`).

**Refined stills (session 37), still true:** anything new that can change the picture while paused must go into the
`scenery` string in `main.ts`, or the still won't restart.

**Scratch tooling:** `/tmp/tj38/`: `gen.py` writes `b.json` (day, night, side, inside, rain, doors, dusk), `gen3.py`
`m.json` (fixed door positions), `sheet.py` compares `base/` and `new/`. Run with
`OUT=/tmp/tj38/new PORT=96xx LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&cam=front&hud=hidden&attract=off&quality=high" <steps>`.
5180 was serving. **5181 is taken by another program**: use another port (5197 worked) for the A/B worktree, and check
that it serves the page first. Importing a module in the page can give a second copy: change shared uniforms through
`__tj.renderer.properties.get(material).uniforms`.

### Loop 2, session 7/10 (session 37) — 2026-12-29 — refined stills in photo mode

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`,
`foliage.ts` or this file whole, and don't `ls /tmp/tj*`. **Reading §1 is enough to start** (§1b–§5
are long; grep them when needed).

**Commits this session:** `f925863` refined stills, plus this docs commit. Earlier in this loop: `c8decca`, `3f46011`
seasons, `ddb75b2` portraits, `a5c0881` small-screen UI, `db4c8c8` shed acoustics, `e007f00` door leak. (`8c1c554`,
the dog movement, is **still not reviewed by the user**.)

**Done:** paused in photo mode, once the view has rested 0.25 s, the picture is refined from 64 frames, one per animation
frame; then nothing is drawn until something changes. "Save photo" always takes such a still (also when not paused; the
scene is held meanwhile). It averages the normal renderer, so there is no bounced light: don't call it path tracing.
- `src/stillSampler.ts` (pure, tested): spots on the lens, sun and pixel; lens radius; projection shear; `viewShift`.
- `src/accumulatePass.ts`: the sum (float, or half float without `EXT_float_blend`; alpha counts the frames).
- `src/stillRefiner.ts`: when to start, restart and stop on screen. The last live frame stays up for the first 15 frames.
- `quality.ts`: `addStillFrame` (moves camera, sun, shadow radius, DOF and AO noise, restores them), `showStill`, `capture`.
- `main.ts`: `renderFrame` returns early while `photo.capturing`. **Anything new that can change the picture while paused
  must go into the `scenery` string there**, or the still won't restart.

**Gotchas:** composer order is Render → GTAO → shafts → DOF → still → bloom → output (`insertBeforeAny`). `capture()`
covers the canvas with a 2D copy, because resizing wipes it. Saving starts from a live frame, so a refined picture
goes back to live for the save and is refined again afterwards.
The live blur stops growing at 0.012 of the frame height and the still doesn't, so with the slider above about 40 % a far
background gets softer in the still than in the live view.

**Checked:** 133/133 tests, `tsc`, build. In headless Chrome: High by day, golden hour, rain, Christmas night, fireflies, and Low
at golden hour: mean brightness within about 1 of 255 of the live frame, no GL errors. Camera, sun and shadow radius are identical
after a still and after a save. A 3840 × 2018 save took 1.6 s on this machine; `P`, `G` and a resize event during a save are
ignored. **Not checked:** slow GPUs (the 10 s limit never came into play), phones, half-float fallback, Medium / Ultra,
the interior, hidden tabs.
**Seen, not fixed:** a strongly blurred firefly has a slightly scalloped edge (the 64 lens spots).

**Next, in the recommended order:**
1. Non-dog parts of the feature ideas: warm doorway glow on the snow, a butterfly / dragonfly on sunny afternoons.
2. Refined stills from inside the shed, and with the CPU / GPU throttled to exercise the time limit.
3. AO polish: session 23 in the archive (the baseboard and mat edges still show small dark teeth in close-ups).
4. The user needs to listen to session 35's audio: `M`, Interior view, doors open and shut, rain on. Knobs:
   `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`. Same time: the bark item and thunder (session 24).
5. After the user has reviewed session 20's movement: anything in the dog modules (sheltering inside, whistle, tug,
   breath vapour, snow on his back). When he can walk inside, give the floor its own paw-step sound (`footfall`).

**Scratch tooling:** `/tmp/tj37/`: `a.json` (portrait, still, save), `b.json` (all modes), `l.json` (Low), run with
`OUT=/tmp/tj37 PORT=96xx LOGS=1 node /tmp/tjnew/run.mjs "http://localhost:5180/?debug&quality=high" <steps>`;
`cmp.py <a> <b> x0,y0,x1,y1 <out>` compares means and crops; `/tmp/tj23/grid.py <dir> <out> names…` makes contact sheets.
5180 was serving.

### Loop 2, session 6/10 (session 36) — 2026-12-29 — door leak fixed, refined stills designed

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`,
`foliage.ts` or this file whole, and don't `ls /tmp/tj*`. **Reading §1 is enough to start** (§1b–§5 cost
this session half its context; grep them when needed).

**Commits this session:** `e007f00` the door fix, plus this docs commit. Earlier in this loop: `c8decca`, `3f46011`
seasons, `ddb75b2` portraits, `a5c0881` small-screen UI, `db4c8c8` shed acoustics. (`8c1c554`, the dog
movement, is **still not reviewed by the user**.)

**Done:** the dotted sunlit lines on the open left door leaf (sessions 28–35 "Next" lists). They were the ledges of
the recessed panels: three draws the *far* faces into the shadow map, and the ledge sits within the depth bias of that
face. `doorMat` in `shed.ts` now has `shadowSide: THREE.FrontSide`. The same one-liner fits other thin parts that
leak; check the sunlit side for acne.

**Checked:** 125/125 tests, `tsc` and build clean; High preset, before / after pictures from inside and outside at golden
hour and with the doors shut by day; doors shut at golden hour looked at after the change only. No acne seen, no GL
errors. **Not checked:** other presets (smaller shadow maps), night, rain, Christmas.

**Next, in the recommended order:**
1. **Refined stills in photo mode** ("Path-traced stills" in `TODO.md`): design below, nothing written yet.
2. Non-dog parts of the feature ideas: warm doorway glow on the snow, a butterfly / dragonfly on sunny afternoons.
3. AO polish: session 23 in the archive (the baseboard and mat edges still show small dark teeth in close-ups).
4. The user needs to listen to session 35's audio: `M`, Interior view, doors open and shut, rain on. Knobs:
   `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`. Same time: the bark item and thunder (session 24).
5. After the user has reviewed session 20's movement: anything in the dog modules (sheltering inside, whistle, tug,
   breath vapour, snow on his back). When he can walk inside, give the floor its own paw-step sound (`footfall`).

**Design: refined stills (recommended instead of a real path tracer).** Average many frames of the *existing* renderer,
each with a slightly different pixel offset, lens position and sun position. That gives real lens blur, sun shadows that
soften with distance, and clean fur / grass edges, and keeps every shader, weather and season. It does **not** give
bounced light, so don't call it path tracing in the UI. Why not `three-gpu-pathtracer`: the front view has about 2.55 M
visible triangles and about three quarters are drawn by materials with their own shader code (wind, fur, skinning, snow,
rain), all of which would need baking or rewriting. (Counted live; the library itself wasn't tried.)
- **Sampler** (new pure module + tests): fixed N (64–96). Lens and sun: golden-angle discs visited in a permuted order
  (`i * k mod N`, a different `k` coprime to N for each) so that a run cut short still covers the disc. Pixel: R2.
- **Lens:** move the camera by (dx, dy) along its right / up, and keep the focus plane still with
  `projectionMatrix.elements[8] -= dx / focus * elements[0]`, `[9] -= dy / focus * elements[5]`. Pixel offset: add
  `2 * jx / width` and `2 * jy / height` to the same two. Then update `projectionMatrixInverse` (GTAO and sunbeams read
  it). Restore the camera afterwards; `resize()` resets the projection.
- **Matching today's blur slider:** `DofPass` has radius `aperture * 2.5 * 0.012 h` at infinity (capped at `0.012 h`), so
  lens radius ≈ `0.06 * aperture * focus / elements[5]` m. Keep `DofPass` on at about `1.5 / sqrt(N)` of the aperture
  per sample to fill the gaps between lens positions, or large blur shows as separate copies.
- **Sun:** turn `sun.position` about its target within ~0.0047 rad, set `shadowMap.needsUpdate` for each sample, restore.
  In clear weather the shadow `radius` can go down towards 1; leave the wide overcast / rain radius alone.
- **Averaging:** a new composer pass between DOF and bloom in `quality.ts` that adds into one target and hands sum / n
  on, so bloom and tone mapping run on the average. Float target when `EXT_float_blend` and `EXT_color_buffer_float`
  exist (~123 MB at 3840 × 2000), else half float.
- **On screen:** in photo mode while `frozen`, once the view has been still ~250 ms, one sample per frame; stop drawing when
  done. Restart on a change of camera, focus, aperture, size, settings or sun. Still moving while frozen: `camTween`,
  `fovTween`, `timeTween`, the day cycle and the fireflies' fade (wall time).
- **Save photo:** `quality.capture()` is one synchronous frame now. Make it N samples, one per `requestAnimationFrame`, with
  progress on the button and a time budget (~10 s, then use what there is). Meanwhile `renderFrame` must skip
  `quality.render` (as with `xmas.holding`), hold `frozen`, and not resize. Use a snapshot of the camera taken at the start.
- **Check:** the average of N samples against one plain frame for brightness; the pup against a busy background at full
  blur; rain, Christmas, night; Low; that leaving photo mode restores the camera, sun and shadow radius exactly.

**Scratch tooling:** `/tmp/tj36/`: `lib.js` (`__v(pos, target, fov)` view helper), `c.json` (door views) for
`OUT=/tmp/tj36 PORT=96xx LOGS=1 node /tmp/tjnew/run.mjs <url> <steps>`; `/tmp/tj23/grid.py <dir> <out> names…` makes contact
sheets. Audio tools: session 35 in the archive. 5180 was serving.

### Loop 2, session 5/10 (session 35) — 2026-12-29 — shed acoustics and sound balance (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`,
`foliage.ts` or this file whole, and don't `ls /tmp/tj*`.

**Commits this session:** `db4c8c8` the audio, plus this docs commit. Earlier in this loop: `c8decca`, `3f46011`
seasons, `ddb75b2` portraits, `a5c0881` small-screen UI. (`8c1c554`, the dog movement, is **still not reviewed by
the user**.)

**Done ("Audio pass & indoor acoustics"):**
- **`src/audio/acoustics.ts`** (pure, `tests/acoustics.test.ts`): `insideShed`, `openness` (how much passes through the
  doorway, by distance to it and door swing), `shellFilter` (low-pass, gain, a lift at 170 Hz), `roomWet`, and
  `roomImpulse` (first echoes from the room's real dimensions plus a short tail; seeded, unit energy).
- **Three buses in `soundscape.ts`:** `outdoor`, `room` and `shell` (doors, latch, roof drumming). `at(pos)` picks yard or
  room from the position, so a bark or shake made inside the shed already sounds right from both sides (tested by
  calling `sound.bark` there; the pup can't go in yet). The shell bus fixes the doors being muffled from inside.
  One `ConvolverNode`; the yard and shell sends are disconnected from it while the listener is outside.
- **Balance:** birds −5.5 dB (they peaked above the bark from the front camera), rain outdoors −5 dB (it was as loud as
  the bark), thunder scaled down with it, door creak +3 dB, ball on brick −2 to −3 dB, claw ticks band-passed
  (single samples jumped by up to the full scale close up). Bark level itself unchanged.

**Checked:** 125/125 tests, `tsc` and build clean. Recorded headless from the front, inside with doors shut and inside
with doors open, before and after; A-weighted loudness of each event compared. Flying in and out adds no clicks.
**Not checked:** nobody has listened to any of it; the reverb's CPU cost was not measured; Firefox and Safari.

**For the user to listen to:** `M`, then the Interior view with doors open and shut, rain on; is the reverb
(`roomWet`, `YARD_WET`) right, are birds and rain (`BIRD_LEVEL`, `RAIN_*`) too quiet now. Same time: the bark item and
thunder (session 24).

**Next, in the recommended order:**
1. The dotted sunlit line on the open left door leaf, and AO polish: sessions 28 and 23 in the archive.
2. "Path-traced stills" in `TODO.md` can be started without the user.
3. After the user has reviewed session 20's movement: anything in the dog modules (sheltering inside, whistle, tug,
   breath vapour, snow on his back). When he can walk inside, give the floor its own paw-step sound (`footfall`).

**Scratch tooling:** `/tmp/tj35/`: `rec.js` as `PRE=` records the mix to WAV (`rec_nb.js`: without birds, which otherwise
mask the events); `go.sh <outdir>` runs the scenes from `mk.py` (env `SRV` port, `P0` debug port, `REC`, `VS`; ~3.5 min, run
it in the background); `an.py <dir> <dir>` compares; `clk.py file.wav from to` lists clicks. `base/`, `v2/` hold before /
after WAVs (`v2` predates the claw tick change). 5180 was serving.

### Loop 2, session 4/10 (session 34) — 2026-12-29 — small-screen dock, tidier desktop HUD, upright-phone framing

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`,
`foliage.ts` or this file whole, and don't `ls /tmp/tj*`.

**Commits this session:** `a5c0881` the UI, plus this docs commit. Earlier in this loop:
`c8decca`, `3f46011` seasons, `ddb75b2` portraits. (`8c1c554`, the dog movement, is **still not reviewed by the
user**.)

**Done (the user's "mobile optimized UI, along with general desktop UI optimizations"):**
- **Compact layout** (≤ 1080 px wide or ≤ 520 px high). The breakpoint lives only in `src/ui/hud.ts`, which sets
  `compact` on `#app`; the CSS keys on that class. The bottom bar becomes a dock with View / Time / Scene / Shed
  tabs and one open group (the open tab again folds it). Tabs sit beside the group, or under it at ≤ 640 px.
  Buttons are 40 px high. Quality is a bottom sheet on upright phones and a side panel in short windows.
- **`#grp-scene` (season, rain, Christmas, fireflies) moves in the DOM**: top corner in roomy windows, the dock in
  compact ones. Sound / photo / quality / hide are icon buttons (`.tool-btn`, inline SVG; no more ☂ ❄ glyphs).
- **Desktop:** the time slider is in line with its buttons, so the bar is lower and no longer covers the ball.
- **Shared CSS:** all sliders are `.range`; edges use `--edge-*` (include the notch, `viewport-fit=cover`);
  `--dock-h` is measured by `hud.ts` and keeps toasts and the Quality panel off the dock; `:hover` styles only
  under `(hover: hover)`.
- **Framing (`src/cameraFraming.ts`, pure):** below aspect 0.75 the lens widens from 42° up to 56° (`walkFov`), and
  presets with a `fit` step back (`stepBack`), so an upright phone shows the whole shed. Landscape is unchanged.
  Turning the phone re-frames front / 3/4 unless the user has moved the view.
- Small windows get the hints once as a toast (`tajmashed.hint.v1`); touch screens read "Tap", not "Click".

**Checked:** 121/121 tests, `tsc` and build clean. Headless with touch emulation: 320×568, 390×844, 667×375, 844×390,
700×900, 768×1024 (every tab, folded, photo toolbar) and mouse sizes 1100, 1280, 1920: no control in the HUD or dock
outside the screen or its panel. By emulated taps at 390: all four cameras, doors, season, time slider, sound,
Quality open / close, hide / show, portrait, turning the screen. No GL errors. **Not checked:** a real phone (notch
insets, Safari's collapsing toolbar, dragging the ball by touch), Firefox's slider styles, frame rate on a phone.

**Known limits:** the interior view on an upright phone shows only the end of the workbench. Leaving a portrait after
turning the phone goes back to the camera position for the old orientation.

**Next, in the recommended order:**
1. The dotted sunlit line on the open left door leaf, and AO polish: sessions 28 and 23 in the archive.
2. "Audio pass & indoor acoustics" or "Path-traced stills" in `TODO.md` can be started without the user; the bark
   item and the thunder level (session 24) need the user to listen.
3. After the user has reviewed session 20's movement: anything in the dog modules (sheltering inside, whistle, tug,
   breath vapour, snow on his back).

**Scratch tooling:** `/tmp/tj34/`: `run.mjs` is `/tmp/tjnew/run.mjs` plus `DEV=w,h,dpr` (phone emulation) and the steps
`{tap: selector | [x, y]}` and `{size: [w, h, dpr, mobile]}`; `go.sh <outdir> <steps>`; steps `tabs` (all layouts, with an
overflow check; made by `mk.py`) and `act` (interactions). `/tmp/tj33/sheet.py out.png cols width files…` makes contact
sheets. `/tmp/tj33/det.js` as `PRE=` renders the same 90 frames every time. 5180 was serving.

### Loop 2, session 3/10 (session 33) — 2026-12-29 — seasons checked and closed, portrait shortcut

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Older session logs are now in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`,
`foliage.ts` whole, and don't `ls /tmp/tj*`.

**Commits this session:** `ddb75b2` portrait shortcut, plus this docs commit. Earlier in this loop: `c8decca`
pecan leaves, `3f46011` seasons on the ground. (`8c1c554`, the dog movement, is **still not reviewed by the
user**.)

**Done:**
- **Seasons closed.** Spring and fall looked right at golden hour and night (High) and in the afternoon at
  Low / Medium / Ultra; falling leaves move between stills. Winter from the front matches `c21f6d0` (before seasons)
  apart from the new button and faint AO noise. Loading time against `c21f6d0`, six runs each: mean 1.80 vs 1.74 s.
- **Portrait (`ddb75b2`)**: `G` anywhere, or the button in the photo toolbar, freezes the pup and frames it. Again
  while frozen: the next of three angles (three-quarter, face, profile; a running pup starts in profile).
  - `src/pupPortrait.ts` is pure: `planPortrait` picks the angle, testing the view line against the yard model
    (`resolveYardCollision`), preferring the camera's side and the sunny side. `null` = no clear view (toast).
  - `main.ts`: `framePortrait` / `leavePortrait`, `moveCamera` (now also used by `goToPreset`), `moveFov`. The lens
    goes from 42° to 28° on its own tween, so grabbing the view mid-flight can't leave it half-way. The camera jumps
    instead of flying when the shed or the pup is in the path (`clearFlight`).
  - Leaving photo mode goes back to the earlier view and lens. The pup camera is stopped during portraits and
    restarted after.
  - Letter keys now also work while a slider has focus. In photo mode, toasts show at the top.

**Checked:** 118/118 tests, `tsc` and build clean. Headless at High: on the step, mid-run (twice, once with the pup
camera on), asleep, at night with the doors open, saving from a portrait, resume then `G`, grabbing the view during
the flight in and out; Low at 560 and 1440 px wide. No GL errors or exceptions. **Not checked:** a real touch screen,
reduced motion, rain and Christmas (hat) portraits, a pup behind the shed on screen (unit test only), the flight in
motion (stills only), carrying the ball.

**Known limits:** night portraits are dark when the pup is away from the shed's lights. A freeze can catch a blink.
When the pup can go inside the shed, `planPortrait` needs the yard model to know the interior, or it finds no view.

**Next, in the recommended order:**
1. "Mobile optimized UI, along with general desktop UI optimizations" (`TODO.md`, the user's own open item). Start with
   390 px and landscape phone stills of the HUD, photo toolbar and Quality panel, then decide what to change.
2. The dotted sunlit line on the open left door leaf, and AO polish: sessions 28 and 23 in the archive.
3. After the user has reviewed session 20's movement: anything in the dog modules (sheltering inside, whistle, tug,
   breath vapour, snow on his back). The bark item and the thunder level (session 24) need the user to listen.

**Scratch tooling:** `/tmp/tj33/`: `g.json`, `n.json` (portraits) for `/tmp/tjnew/run.mjs` (one at a time: it uses a
fixed debug port); `det.js` as `PRE=` makes a page render the same 90 frames every time (fake clock, seeded random), so
two builds can be compared pixel by pixel; `sheet.py out.png cols width files…` for contact sheets. 5180 was serving.

### Loop 2, session 2/10 (session 32) — 2026-12-29 — seasons, slice 3 (the ground)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Don't print this file or the big modules (`main.ts`, `environment.ts`, `trees.ts`, `foliage.ts`) whole**,
and don't `ls /tmp/tj*` (hundreds of `tjchrome-*` directories).

**Commits this session:** `3f46011` the ground, plus this docs commit. (`8c1c554`, the dog movement, is
**still not reviewed by the user**.)

**Done (`3f46011`), new `src/scene/seasonGround.ts`:**
- Fall: 3,400 pecan leaflets on the lawn, bricks and roof (110 there), and 56 on a falling loop.
- Spring: 2,600 live oak leaves, 15 clover patches (heads and trefoils), 22 more fallen camellias under
  the shrub, and 90 instead of 46 blooms on it (`environment.ts`; the count follows the season).
- Nothing new is drawn in winter: the meshes are invisible and the shrub is back to 46 blooms.

**How it works / gotchas:**
- Leaves are vertex-coloured meshes, not alpha-tested cards. They lie 2–5 cm up: the old `LeafLitter`
  at 1–2 cm is mostly hidden by the blades.
- `aWhen` per instance against `uAmount` (spring or fall) scales them in unevenly.
- Falling leaves move in the vertex shader (`TJ_FALLING`) and always land in the same 56 places.
  `placeFalls` rejects paths through the shed; `fallPoint` mirrors the shader's centre line. The pup ignores
  them (he only chases `blowingLeaves.ts`), and they keep falling in the rain.
- Counts follow the grass density setting (30 % + 70 % × density).

**Checked:** 111/111 tests, `tsc` and build clean. Headless at High, afternoon: spring and fall from the
front and close up, fall from above, fall in rain; mesh visibility and counts in winter, half-way into
spring, spring, and Christmas from fall. No GL errors or exceptions. GPU at High, front view, two rounds: winter
1.163 / 1.202, spring 1.240 / 1.277, fall 1.236 / 1.247 ms (session 31: 1.158, 1.22, 1.217; the rounds
differ by as much as the change). **Not checked:** night and golden hour (the attempt at night stayed in
the afternoon: `#btn-night` is not the button's id), other presets on screen, the falling leaves in
motion (stills only), the extra shrub blooms from their sunny side (few show from the yard side),
loading time, a pixel comparison of winter.

**Next, in the recommended order:**
1. The unchecked cases above and in sessions 30–31, in one pass; then the seasons item in `TODO.md` can close.
2. Photo-mode framing shortcut.
3. The dotted sunlit line on the open left door leaf, and AO polish: see sessions 28 and 23.
4. After the user has reviewed session 20's movement: anything in the dog modules. The bark item and
   the thunder level (session 24) need the user to listen.

**Scratch tooling:** `/tmp/tj32/a.json` (stills), `b.json` (counts, rain, Christmas) for
`/tmp/tjnew/run.mjs` (`OUT=/tmp/tj32 LOGS=1`); `/tmp/tj30/g.js` (GPU per season) for
`/tmp/tjprof/evalfile.mjs`. 5180 was serving.

### Loop 2, session 1/10 (session 31) — 2026-12-29 — seasons, slice 2 (the pecan) (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Don't print this file or the big modules (`main.ts`, `environment.ts`, `trees.ts`, `foliage.ts`) whole.**

**Commits this session:** `c8decca` pecan leaves, plus this docs commit. (`8c1c554`, the dog movement,
is **still not reviewed by the user**.)

**Done (`c8decca`):** 4,200 leaf cards on the pecan's twigs (26,945 terminals, picked at random; own
random stream, so the fern and ball moss are where they were).
- New `'pecan'` leaf texture in `foliage.ts` (compound leaves).
- `CardInstance.leafOut` → attribute `aLeaf` on every foliage card (0 = always there). `foliageSway`
  scales a card by it from `uSeason` (spring full, fall about 60 % left, winter none), so the colour,
  shadow and pre-pass positions agree. No new program or define.
- The mesh `PecanLeaves` is invisible in winter (`environment.ts`), so it isn't drawn then.

**Checked:** 106/106 tests, `tsc` and build clean. Headless stills at High, afternoon, all three seasons:
no GL errors or exceptions. GPU at High, front view: winter 1.158–1.159, spring 1.220–1.226, fall
1.216–1.217 ms. **Not checked:** leaves growing and dropping in motion, a view with more of the pecan in
frame for GPU cost, other presets, other times of day, rain or Christmas with the leaves, loading time.

**Next, in the recommended order:**
1. Seasons slice 3, the ground: design in session 29 below (more and yellower litter in fall, live oak
   leaves in spring, more spring camellias, clover; extra falling leaves as their own mesh, since the pup
   chases the `blowingLeaves.ts` ones). The bloom sniff spots are already gated (`setBloomsOnLawn`).
2. The unchecked cases above and in session 30.
3. Photo-mode framing shortcut.
4. The dotted sunlit line on the open left door leaf, and AO polish: see sessions 28 and 23.
5. After the user has reviewed session 20's movement: anything in the dog modules. The bark item and
   the thunder level (session 24) need the user to listen.

**Scratch tooling:** `/tmp/tj30/p.json` (pecan, three seasons) for `/tmp/tjnew/run.mjs`; `g.js` (GPU
per season) for `/tmp/tjprof/evalfile.mjs`. 5180 was serving.

### Loop session 10/10 (session 30) — 2026-12-28 — seasons, slice 1 (switch and colours) (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`. `LOOP.md` is untracked, leave it. This was the loop's last
session; the goal is **not** finished, `TODO.md` still has open items.

**Commits this session:** `31f370f` seasons slice 1, plus this docs commit. (Earlier in the loop: see
sessions 21–29 below. `8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done (`31f370f`):** winter (the photo, default) → spring → fall with `S` or the corner button.
- `src/scene/season.ts` holds the state and the 4 s easing; `environment.setSeason`. The eased amounts are
  `ENV_UNIFORMS.uSeason` (x spring, y fall), so nothing recompiles. `localStorage`
  `tajmashed.season.v1`; `?season=` for one visit (it beats a remembered Christmas, not `?xmas=on`).
- Christmas switches to winter, and choosing spring or fall switches Christmas off. Turning Christmas
  off does not bring the earlier season back. Rain goes with any season.
- Lawn: `tjSeasonGrass` in `GLSL_NOISE` (`noise.ts`). Any material that includes `GLSL_NOISE` must be given
  `uSeason`.
- Trees: every leaf card has an `aFall` attribute (linear colour, alpha 0 = evergreen), from
  `CardInstance.fall` / `fallColors`. Four background trees turn (`bgFall` in `environment.ts`, by
  seed). The backdrop ring turns in patches of noise. Spring brightens about half of all cards.
- Fall hides the camellias on the shrub and the lawn, and `setBloomsOnLawn` (`yard.ts`) drops those sniff spots.

**Checked:** 106/106 tests, `tsc` and build clean. Headless at High: each season, rain in fall, Christmas
from fall, spring from Christmas; fall at Low in a 560 px window; no GL errors or exceptions. Winter looks
the same as `fa5393b` by eye (front view, no pixel diff). GPU at High, front view, all seasons: 1.152–1.174 ms
vs 1.140–1.157 ms before, about 1 % more, in winter too. **Not checked:** Medium and Ultra, night and
golden hour in spring and fall, GPU cost at Low, the change-over in motion, the sniff spots in a live run.

**Known gaps:** the pecan is bare in every season, which is wrong for spring and fall. The live oak hardly
shows its spring flush because it stands in shade.

**Next, in the recommended order:**
1. Seasons slices 2 (pecan leaves) and 3 (ground), designed in session 29 below. For slice 2, put the
   leaf-out threshold in an attribute of all foliage rather than a define, so no new program is needed.
2. Photo-mode framing shortcut.
3. The dotted sunlit line on the open left door leaf, and AO polish: see sessions 28 and 23.
4. After the user has reviewed session 20's movement: anything in the dog modules. The bark item and
   the thunder level (session 24) need the user to listen.

**Scratch tooling:** `/tmp/tj30/`: `s.json` (seasons), `m.json` (keys and mode switches) for
`/tmp/tjnew/run.mjs`; `g.js` (GPU per season) for `/tmp/tjprof/evalfile.mjs`. 5180 was serving.

### Loop session 9/10 (session 29) — 2026-12-28 — seasons researched, no code written (superseded "Next" list; slice 1 is done)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`. `LOOP.md` is untracked, leave it.

**Commits this session:** this docs commit only. (Earlier in the loop: see sessions 21–28 below.
`8c1c554`, the dog movement, is **still not reviewed by the user**.)

**No feature was delivered.** Reading this file and the big modules whole used up the session's
context before any code was written. **Next session: don't print this file or `main.ts`,
`environment.ts`, `trees.ts`, `foliage.ts` in full.** Read this entry, then only the places named below.

**Baseline:** `c21f6d0`, 103/103 tests, `tsc` clean, in sync with `origin/master`. Nothing was run in a
browser.

**Next, in the recommended order:**
1. Seasons, in the slices below, one commit each. **The design is untested.**
2. Photo-mode framing shortcut; the smaller choice if session 10 should end on something finished.
3. The dotted sunlit line on the open left door leaf, and AO polish: see sessions 28 and 23.
4. After the user has reviewed session 20's movement: anything in the dog modules. The bark item and
   the thunder level (session 24) need the user to listen.

**Seasons: what is true here** (LSU AgCenter, through a search summary; the pages were not opened)
- Pecan: dull yellow to brown, drops September–November, leafs out early to mid March.
- Live oak: evergreen; old leaves yellow and drop February–April as the new ones come. So oak leaves
  on the lawn belong mostly to spring, pecan leaves to fall.
- *Camellia japonica* November–April, best December–March; *C. sasanqua* October–December; azaleas
  March–April; white clover grows in lawns October–April; St. Augustine greens up in March.
- Tree line in fall: cypress rust, sweetgum yellow to burgundy, tallow red and yellow.

**Seasons: proposed design**
- `season: 'winter' | 'spring' | 'fall'`. Winter is today's scene (the photo) and stays the default,
  and should look exactly as now. No summer, since `TODO.md` doesn't ask for it.
- Slice 1, switch and colours. One HUD corner button and `S` (unused in the `keydown` handler in
  `main.ts`) step through the seasons; `tajmashed.season.v1` in `localStorage`; `?season=`. Copy how
  `setRain` / `setChristmas` switch each other off: Christmas means winter, rain goes with any season.
  Ease shared uniforms next to `uSnow` in `ENV_UNIFORMS` (`noise.ts`), so nothing recompiles.
  - Lawn: `tjLawnAlbedo` in `GLSL_NOISE` colours both ground and blades, but the blades also have
    `strawBlade` / `greenBlade` hard-coded in `grass.ts`. `GLSL_NOISE` is only included there (twice);
    both materials must be given the new uniform.
  - Trees: a tint uniform per `createFoliageMaterial`. The background trees share `bgOakMats` and
    `bgBroadMats`, so vary fall colour by instance position. The backdrop ring is one canvas texture
    with its own `onBeforeCompile` (`backdropMat`). Oak and camellia stay green in fall.
- Slice 2, the pecan. `createHeroPecan` returns only its group; its `terminals` are local. Add leaf
  cards on them with `buildCardMesh`, hidden in winter. Count the terminals first and cap the cards.
  A per-instance threshold against a "leaf-out" uniform would let them grow and drop unevenly; it must
  go in the shared `foliageSway` GLSL so the colour, shadow and pre-pass positions match.
- Slice 3, the ground. More, yellower litter in fall (`LeafLitter`, 2,600 instances); `blowingLeaves.ts`
  has 3 slots and drops one every 20–60 s off the live oak only. The pup may chase each of these, so
  extra falling leaves for looks should be a separate mesh. Spring: more blooms on the shrub
  (`CamelliaBlooms`, up to 46), clover heads in the lawn. In fall hide `FallenCamellias`; the pup still sniffs
  at `FALLEN_BLOOMS` in `yard.ts`, so those spots need gating or he sniffs at nothing.
- Check: winter against `c21f6d0` (pictures and GPU time), each season at Low and High, rain in each,
  Christmas from fall and back, and the console.

**Scratch tooling:** `/tmp/tjnew/run.mjs` with `/tmp/tj28/m.json` as a step-file example. 5180 was
listening.

### Loop session 8/10 (session 28) — 2026-12-28 — dust motes, sunbeams finished (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`. `LOOP.md` is untracked, leave it.

**Commits this session:** `67c6e03` baseboard light leak, `d9925a2` dust motes and attract shot, plus this docs
commit. (Earlier in the loop: see sessions 21–27 below. `8c1c554`, the dog movement, is **still not
reviewed by the user**.)

**Done:** the light-shafts item is closed.
- `src/scene/dustMotes.ts` (`d9925a2`): 3,200 points wrap round a box the size of the room; the vertex
  shader reads the sun's shadow map (set in `onBeforeRender`) and throws unlit ones off screen. Sprites
  are at least 3 px and dim instead of shrinking, so 4K captures match the live view. Blending leaves
  scene alpha alone (it carries AO participation). `update()` hides them under the same conditions
  as the beams: `lightShafts` knob, shadows, `shaftStrength`, `roomInView`. `LEVEL` is the brightness.
- Attract mode has a `sunbeams` shot, second in the loop. A shot can have `when()`; this one is
  skipped unless the doors are open and the sun is bright. (Attract mode runs the day cycle, 75 s from
  afternoon to night, so later in the loop it would nearly always have been skipped.)
- Baseboards, light-switch plate and pendant never received shadows, so the sun lit them through the
  walls (`67c6e03`). Any new mesh in `shed.ts` needs `setShadow` or the two flags.
- `lightShafts.ts` imports with `.ts` extensions so `tests/sunbeams.test.ts` can load it.

**Checked:** 103/103 tests, `tsc` and build clean. Headless stills with no GL or console errors: High
(golden hour, afternoon, front, photo DOF, 4K capture with and without DOF, night, rain, Christmas, doors
shut), the Ultra preset, Low (no beams or motes). The attract shot was run live. GPU at High, motes on vs
off (4 readings each): inside 1.015–1.026 vs 1.004–1.023 ms, front 1.218–1.232 vs 1.231–1.243 ms: no
measurable cost. **Not checked:** the motes' motion at playback speed (only stills under a second
apart), Medium, GPU cost of the baseboard change, other views with the baseboards at other times of day.

**Next, in the recommended order:**
1. Seasons (fall oak leaves, spring camellias). Nothing is designed yet. Look first at how the modes
   switch each other off in `main.ts` (`setRain` / `setChristmas`), and at `blowingLeaves.ts`,
   `foliage.ts` and `camellia.ts`. `TODO.md` asks for South Louisiana accuracy (live oaks are evergreen
   and drop their old leaves in spring, so check which trees should turn).
2. Photo-mode framing shortcut ("freeze action" / portrait); smaller, if a short session is wanted.
3. Small flaw seen: from inside, a dotted line of sunlit pixels low on the open left door leaf
   (golden hour, view (1.75, 1.45, 0.2) to (-0.9, 1.35, 1.5), fov 62). Cause not looked into.
4. Optional AO polish: see session 23.
5. Better after the user has reviewed session 20's movement: sheltering inside, whistle, tug,
   breath vapour, snow on his back, anything else in the dog modules. The bark item and the thunder
   level (session 24) need the user to listen.

**Scratch tooling:** `/tmp/tj28/`: `a.json` (views), `m.json` (every mode, DOF and capture), `at.json`
(attract shot timing) for `/tmp/tjnew/run.mjs` with `OUT=/tmp/tj28`; `gpu.js` (motes on / off) for
`/tmp/tjprof/evalfile.mjs`. 5180 was serving.

### Loop session 7/10 (session 27) — 2026-12-28 — sunbeams in the shed (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`. `LOOP.md` is untracked, leave it.

**Commits this session:** `67df525` sunbeams, plus this docs commit. (Earlier in the loop: see sessions
21–26 below. `8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done (`67df525`, `src/lightShafts.ts`):** `LightShaftsPass`, after GTAO and before DOF / bloom.
- Half resolution (R = scattered light, G = view depth): the view ray is clipped to the room and the
  scene depth, then takes 24 steps through the sun's shadow map (a `sampler2DShadow`;
  `sun.shadow.map.depthTexture`), with drifting noise as dust. A 4×4 Bayer step offset is averaged out
  by the depth-aware, sliding 4×4 box in the full-resolution blend.
- `needsSwap` is set per frame. After GTAO the beams are added straight onto the read buffer; with AO
  off the read buffer owns the scene depth, so the frame is copied to the write buffer first.
- Skipped when the sun is dim (`shaftStrength`: dusk, moon, rain), when the camera is outside and not in
  front of the shed (`roomInView`), or with shadows off. From in front it is scissored to the facade.
- Knob `lightShafts` ("Sunbeams" in the panel): on for High / Ultra, off for Low / Medium. Stored
  presets without it take their own preset's value. While on, it keeps the scene depth texture.
- `DENSITY` (0.07) is the overall strength, chosen by eye.

**Checked:** 99/99 tests, `tsc` and build clean. Headless pictures at t 0.5 and 0.18, doors open, from
the High preset with AO half / off / full and MSAA 0 / 2 / 4: no GL or console errors. GPU at High, on
vs off in one page (4 readings each): inside 0.974–0.989 vs 0.920–0.932 ms; front 1.182–1.204 vs
1.182–1.208 ms (no measurable cost). **Not checked:** the real Ultra preset, photo-mode DOF and
high-resolution capture with the beams on, rain / Christmas / night, doors shut, the dust's motion at
playback speed. `shaftStrength` and `roomInView` have no unit tests.

**Next, in the recommended order:**
1. Finish the shafts item:
   - The unchecked cases above, DOF and capture first (both use the scene depth).
   - Dust motes: one `Points` draw inside the room as in `fireflies.ts`, lit in the vertex shader from
     the shadow map (set its uniform in `onBeforeRender`). Use custom blending that leaves scene alpha
     alone (it carries GTAO participation), `noAO`, a minimum size of about 1.5 px with the brightness
     scaled down to match, and hide them with the same conditions and knob as the beams.
   - `cam=interior` faces the back-right corner and shows no beams. The good view is
     (1.75, 1.45, 0.2) looking at (-0.9, 1.35, 1.5), fov 62. Consider an attract-mode shot from there
     rather than changing the preset.
2. Seasons (fall oak leaves, spring camellias), or the photo-mode framing shortcut.
3. Optional AO polish: see session 23.
4. Better after the user has reviewed session 20's movement: sheltering inside, whistle, tug,
   breath vapour, snow on his back, anything else in the dog modules. The bark item and the thunder
   level (session 24) need the user to listen.

**Scratch tooling:** `/tmp/tj27/`: `s2.json` (six views and quality mixes for `/tmp/tjnew/run.mjs`),
`gpu.js` (on / off GPU toggle for `/tmp/tjprof/evalfile.mjs`), `sheet2.png`. 5180 was serving.

### Loop session 6/10 (session 26) — 2026-12-28 — sunlight through the window glass (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`. `LOOP.md` is untracked, leave it.

**Commits this session:** `5110c61` sun through the glass, plus this docs commit. (Earlier in the loop:
see sessions 21–25 below. `8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done (`5110c61`, `shed.ts`):** first step of the light shafts. The panes used to cast solid shadows,
so the sun only came in through the open doorway.
- `setShadow` skips transparent materials, so sun patches with sash and muntin shadows now land on
  the right wall, floor and dog bed, also with the doors shut.
- Interior props therefore always cast (they were switched off while the doors were shut). That was
  the only use of the interior material clones, so those are gone and more meshes merge.
- The glass does not dim or tint the sun (a shadow map can't).

**Checked:** 99/99 tests, `tsc` and build clean; pictures at High (inside, doors shut and open, t 0.18
and 0.5; the front view looks unchanged), no console errors. High against `0685a3e`: front 1.154 /
1.155 vs 1.125 / 1.132 ms (about +2%), 321 vs 326 draws; interior (one run) 0.784 vs 0.792 ms, 212 vs
220 draws. Low draws 162 / 221 vs 164 / 224. **Not looked at:** the inside at Low, Medium and Ultra,
or in rain and Christmas modes.

**Next, in the recommended order:**
1. The shafts themselves (High / Ultra). **Nothing is built; this plan is untested.** A pass before
   bloom (after GTAO, before the photo-mode DOF), like `dofPass.ts`:
   - Half resolution: clip each view ray to the room (`SHED` inner box and the two roof planes) and
     to the scene depth, take ~16–24 jittered steps through the sun's shadow map
     (`sun.shadow.map`, `sun.shadow.matrix`), add sun colour × a forward-scatter phase × slowly
     drifting dust noise. Then a depth-aware upsample, added to the frame. Skip the pass when the
     room is off screen or the sun is dim (dusk, night, rain).
   - The shadow map now holds the window, transom and lite openings, so no analytic openings are
     needed. Check how r187 stores a `PCFShadowMap` (depth texture with a compare sampler?) first.
   - Scene depth: ask for it in `syncSceneDepth()` (Ultra's full-resolution AO doesn't).
     `dofPass.ts` explains why its output goes through a target of its own.
   - Dust motes: a small `Points` draw as in `fireflies.ts`, lit only where the shadow map is.
   - Sun direction at t = 0.5–0.55 is mostly sideways (from the left, about 12–14° up), so shafts run
     from the doorway and window towards the right wall. `cam=interior` faces the back-right corner
     and barely sees them: judge from `/tmp/tj26/w.json`'s view, (-1.5, 1.7, -1.2) looking at
     (1.5, 1.25, 0.9), fov 62, and consider a small camera change.
   - A knob in `settings.ts` needs a preset value, `matchPreset`, `sanitize` and the panel; tying it
     to `ambientOcclusion !== 'off'` or adding `lightShafts: boolean` are the options (recommended:
     the boolean, off on Low / Medium).
2. Seasons (fall oak leaves, spring camellias), or the photo-mode framing shortcut.
3. Optional AO polish: see session 23.
4. Better after the user has reviewed session 20's movement: sheltering inside, whistle, tug,
   breath vapour, snow on his back, anything else in the dog modules. The bark item and the thunder
   level (session 24) need the user to listen.

**Scratch tooling:** `/tmp/tj26/`: `w.json` (inside, doors shut then open, two times of day),
`f.json` (front view), `base/` (before pictures of `v.json`). Start preview servers with `setsid`, or a
tool timeout kills them with the command.

### Loop session 5/10 (session 25) — 2026-12-28 — raindrops on the window glass (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`. `LOOP.md` is untracked, leave it.

**Commits this session:** `cf258b0` glass drops, plus this docs commit. (Earlier in the loop: see
sessions 21–24 below. `8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done:** the "Rain, the rest" item is closed.
- `src/scene/rainGlass.ts`: GLSL for the drops, included by `rainShader.ts` and compiled only for the
  glass material (`TJ_RAIN_GLASS`) in the rain variant. Three sizes of beads on turned grids, each
  arriving and drying on its own with `tjRain.x`; stick-slip runners with a trail, gated by
  `tjRain.w`, wiping beads off their path. Fewer beads on the transom, up under the roof.
- Drops are laid out in metres: every pane is made by `pane()` in `shed.ts`, which calls
  `layOutGlass`. Make any new pane that way.
- The glass is now `forceSinglePass`. three otherwise draws transparent double-sided materials twice,
  and `gl_FrontFacing` is then true in **both** passes, so the shader can't tell outside from inside.
- From outside, a drop is light in its lower half; from inside, it lets more daylight through there.
  Under a pixel or so, drops fade to a faint haze: from the front camera they are not visible.

**Checked:** 99/99 tests, `tsc` and build clean; headless pictures at High (day, night with the
interior light, from both sides, 22 s after the rain) and Low / Medium / Ultra (day, outside); no
console errors. GPU at High in rain against `758c210`, two runs each: front 1.215 / 1.215 vs 1.208 /
1.227 ms, filling the view with the window 0.894 / 0.908 vs 0.884 / 0.876 ms. Dry front (one run):
1.150 vs 1.170 ms, 326 vs 333 draws; the dry window picture matches the old one (largest difference
12/255). The indoor tilt was softened after those timings (one constant). **Not done:** the drops'
motion was only seen in stills, not at playback speed.

**Next, in the recommended order:**
1. Golden-hour light shafts through the doorway and windows, dust (High / Ultra only).
2. Seasons (fall oak leaves, spring camellias), or the photo-mode framing shortcut.
3. Optional AO polish: see session 23.
4. Better after the user has reviewed session 20's movement: sheltering inside, whistle, tug,
   breath vapour, snow on his back, anything else in the dog modules. The bark item and the thunder
   level (session 24) need the user to listen.

**Scratch tooling:** `/tmp/tj25/`: `g.json`, `r.json`, `n.json` (window views for
`/tmp/tjnew/run.mjs`), `gpuf.json` / `gpuw.json` (GPU timing; `PRE=rn.js` turns the rain on),
`sheet.py` (cropped contact sheets). Stop preview servers by PID: `pkill -f` with their command line
also matches the shell running it.

### Loop session 4/10 (session 24) — 2026-12-28 — rain: tree drips, thunder, wet grass (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`. `LOOP.md` is untracked, leave it.

**Commits this session:** `cc64e9c` interior camera, `2e7a2f1` rain, plus this docs commit. (Earlier in
the loop: see session 23 below. `8c1c554`, the dog movement, is **still not reviewed by the user**.)

**Done:**
- Interior camera moved from z 2.12 to 1.6, just inside the doorway: the jamb no longer covers the
  right edge at 1440×757. Don't put it at z 1.8–1.9: the leaf tips pass about 1 cm from it there.
- Tree drips: `src/scene/canopyDrips.ts` (pure) picks the lowest twig per 40 cm patch from the live
  oak, camellia and right tree (220 sites, `environment.canopyDrips`). They share the eave drips'
  draw: attribute `aFrom` = fall height, period, width; a splash's `aKind` is its drip's period.
- `rain.drip` / `rainfall.setDrip`: eaves and trees keep dripping after the rain stops, thinning out
  as the yard dries (`wet²`); the eave plips follow it (`sound.setRain(fall, drip)`).
- Wet grass hangs over, a little shorter and calmer in the wind (`grass.ts`, inside `TJ_RAIN`).
- Thunder: `src/audio/thunder.ts` (pure) shapes each roll; first 14–35 s into the rain, then every
  45–130 s. Audio only, no lightning. `THUNDER_LEVEL` 0.3 was set by calculation (RMS about 2–4× the
  rain's own low band). **Nobody has listened to it yet.**

**Checked:** 97/97 tests, `tsc` and build clean; headless pictures at High (rain by day, close-ups,
18 s after the rain) and Low (rainy night), no console errors. **Not done:** GPU cost was not
measured (220 more small instanced quads, a few more grass vertex instructions), no Medium / Ultra
pictures.

**Next, in the recommended order:**
1. Drops on the glass. Plan: a `TJ_RAIN_GLASS` define on `glassMat` (`shed.ts`), drawn in the
   `rainShader.ts` patch. Set `defines.USE_UV` and rewrite each pane's `uv` in metres plus a random
   offset, so drops stay put on swinging doors. Make drops part of `diffuseColor` (rgb and alpha,
   bright lower half, dark upper rim) and tilt the normal, so the existing lights work on them day
   and night. Static beads plus a few stick-slip runners gated by `tjRain.w`; fade out when a drop
   is under a pixel (`fwidth`). Glass is under the roof, so `tjOpen` is 0 there: use its own amount.
2. Golden-hour light shafts (High / Ultra).
3. Optional AO polish: see session 23.
4. Better after the user has reviewed session 20's movement: sheltering inside, whistle, tug,
   breath vapour, snow on his back, anything else in the dog modules. The bark item needs the user
   to listen.

**Scratch tooling:** `/tmp/tj23/r24.json` (rain views for `/tmp/tjnew/run.mjs`), `/tmp/tj23/lvl.mts`
(thunder and rain levels, run with node), pictures in `/tmp/tj24/`.

### Loop session 3/10 (session 23) — 2026-12-28 — shed interior finished, AO grain fixed (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`. `LOOP.md` is untracked, leave it.

**Commits since that SHA:** `7c112f0` camellias, `8c1c554` session 20's dog work (movement **still
not reviewed by the user**; revertible on its own), `4db1860` docs, `c01a5ea` interior first half,
`5363fec` docs, then this session: `c476363` AO grain, `1fb3692` furnishings, plus this docs commit.

**Done:**
- `src/scene/interiorFurnishings.ts` (`1fb3692`): hammer, wrenches, screwdrivers, framing square and
  saw on the pegboard; toolbox, tote, canvas bins, shelf brackets, step ladder; on the left wall a
  peg rail with a broom, dustpan and leash. `shed.ts` keeps only the wood-textured bench, pegboard
  and shelf boards, and takes their positions from `BENCH` / `PEGBOARD` / `WALL_SHELVES`.
- `src/scene/propGeometry.ts`: shared builders (`finishGeometry`, `gridSurface`, `outline`, new
  `loft`, `plate`, `bar`) and the finishes, now `matte` / `satin` / `metal` (one draw each).
  `loft` rings run bottom to top outside, then in and down for an inside. Tests check that solid
  parts are wound outward and that things rest on their surfaces.
- Pegboard holes are a 32 px texture tile per hole (`pegboardHole` in `textures.ts`).
- AO grain (`c476363`): it was **not** the bilateral upsample, as guessed last session; it was already
  in the denoised AO, at full resolution too. three r187's `PoissonDenoiseShader` rotates its sample
  disc by `mat2(x, -y, x, y)`, which is not a rotation. `createGtao()` in `quality.ts` patches that
  string: **recheck it when upgrading three** (if the string changes, the patch silently does nothing).

**Checked:** 94/94 tests, `tsc` and build clean; headless pictures of the interior at Low, Medium
(rain), High (day, night) and Ultra (Christmas), and the front view at High; no console errors. GPU
at High against `5363fec`, final code (one run) vs base: interior 0.805 vs 0.800–0.812 ms (229 vs 256
draws); front 1.160 vs 1.115–1.120 ms (333 vs 351 draws), about 4% more. Front was 1.128 before the
AO fix, but that is one run each, so the split is not established.

**Next, in the recommended order:**
1. Small: at wide windows (1440×757) the door jamb covers the right edge of `cam=interior`. It did
   before this session too. The camera is at z 2.12, outside the wall (`CAMERA_PRESETS` in `main.ts`);
   keep clear of the door leaves if moving it.
2. Rain, the rest: drops on the window glass, canopy drips, soft distant thunder.
3. Golden-hour light shafts (High / Ultra).
4. Optional AO polish: denoise `radius` 5 with `depthPhi` 0.05 looked slightly smoother still (tried
   live, one view only). The soft dark halo on the wall behind the ladder is GTAO itself.
5. Better after the user has reviewed session 20's movement: sheltering inside, whistle, tug,
   breath vapour, snow on his back, anything else in the dog modules. The bark item needs the user
   to listen.

**Scratch tooling:** `/tmp/tj23/` (`v.json` eight interior views for `/tmp/tjnew/run.mjs`, `grid.py`
contact sheets, `crop.py` enlarged side-by-sides, `ao2.json` live denoiser experiments). For an A/B,
`vite build` + `vite preview --port 5189` in a worktree avoids the shared dep cache, and `?debug`
works there. Don't edit sources while a capture runs against 5180: the page reloads mid-script.

### Loop session 2/10 (session 22) — 2026-12-28 — shed interior, first half (superseded "Next" list)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`. `LOOP.md` is untracked, leave it.

**Commits so far:** `7c112f0` camellias, `8c1c554` session 20's dog work (movement **still not
reviewed by the user**; revertible on its own), `4db1860` docs, `c01a5ea` interior (this session).

**Done (`c01a5ea`):**
- `src/scene/interiorProps.ts` (pure, `tests/interiorProps.test.ts`; helpers since moved to
  `propGeometry.ts`): dog bed, doormat, water bowl,
  coiled extension cord, leather gloves. World-space parts with vertex colours and two finishes
  (`matte`, `satin`), merged by `mergeStaticMeshes` into one draw each. Add new props there: every
  part needs exactly position / normal / uv / color plus an index. `DOG_BED` (with `padY`) and
  `DOOR_MAT` are exported for the pup's indoor visits; the bed sits where the afternoon sun lands.
- `interiorLightMask.ts`: `tjIndoorSky` now returns a **vec3** and varies across the room: an even,
  slightly warm bounce (`INDOOR_BOUNCE` 0.78) plus a form-factor term from the doorway, window and
  transom (`INDOOR_DIRECT` 2.6). It used to be one flat value. Both scale with the door opening as
  before. The room test now also runs with the doors open.
- Floor texture: planks changed tone mid-board at the tile edge; each row now has two joints and
  the plank crossing the edge matches on both sides.
- Pegboard is brown hardboard (it read as a black hole), the right-wall shelves moved 30 cm forward
  to clear the ladder, and the interior camera aims lower (target y 1.78 → 1.24).

**Checked:** 92/92 tests, `tsc` clean, build clean; headless captures at High (day, night, inside
looking out, front view with the doors shut) and Low; rain and Christmas shader variants compile with
no GL errors. GPU at High against `4db1860` (two runs each): front 1.165 / 1.153 → 1.135 / 1.140 ms,
interior 0.811 / 0.811 → 0.841 / 0.829 ms. Not looked at: Medium / Ultra, and rain or Christmas
pictures of the interior.

**Next, in the recommended order:**
1. Second half of the interior: rebuild the box-shaped furnishings in section 9 of `shed.ts` as parts
   in `interiorProps.ts` (toolbox with lid and latches, tapered bins with lids and labels, real
   outlines for the hammer / wrenches / saw, pegboard holes, shelf brackets, a properly splayed
   ladder). The empty left wall could take a broom, rake and Tuck's leash on a peg rail.
   Vertex colours would also cut the draws (toolbox, tote, bins and screwdrivers are separate
   materials now).
2. Grainy AO at the room's corners and window casings: `createBilateralBlendMaterial` in
   `quality.ts` weights by depth only, so two walls meeting at a corner blend together. Weighting by
   normal too is the idea to try (untested). Compare against `ambientOcclusion: 'full'` first.
3. Rain, the rest: drops on the window glass, canopy drips, soft distant thunder.
4. Golden-hour light shafts (High / Ultra).
5. Better after the user has reviewed session 20's movement: sheltering inside, whistle, tug,
   breath vapour, snow on his back, anything else in the dog modules. The bark item needs the user
   to listen.

**Scratch tooling:** `/tmp/tj22/` (`int.json`, `v1.json` interior step files for `/tmp/tjnew/run.mjs`,
`grid.py` contact sheets, `base/` captures from before this session).

### Loop session 1/10 (session 21) — 2026-12-28 — camellia blooms (superseded "Next" list above)

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. Loop starting SHA for rollback:
`75933e5d9cf52cd89de6e404bb718e42b402cd8f`.

**Session 20's dog work is committed as `8c1c554`, but the user has not reviewed the revised
movement.** The loop's post-session check asked for it to be committed. It is a separate commit, so
`git revert 8c1c554` undoes it without touching the camellias (`7c112f0`). Not deployed. The session
20 notes below that call it local or uncommitted, or say to ask before committing, predate this.
- The dog files are no longer held, but keep new dog work in separate commits so the review and
  any revert stay simple. Stage by name; `LOOP.md` is untracked, leave it.

**Done:** the yard's flowers (`src/scene/camellia.ts`, pure and tested in `tests/camellia.test.ts`).
- The full-size IMG_3781 shows crimson, crumpled *Camellia japonica* blooms low in the turf with
  loose petals. The species was right for December (LSU AgCenter: japonica drops whole flowers);
  the old model was a magenta water-lily shape sitting on the grass.
- `buildFallenCamellias(spots, seed)`: every fallen flower is unique (wilt, bruising, tilt, missing
  petals) and merged with the loose petals into one mesh, `FallenCamellias`: the 13
  `FALLEN_BLOOMS` plus 16 under the shrub, ~30k triangles, 1 draw call. The positions the pup
  sniffs are unchanged. Snow sinks them by lowering the mesh, not by rewriting matrices.
- `buildCamelliaBloom()`: a lighter flower instanced on the shrub's outer shoots. Few show, because
  the shrub's leaf cards are much larger than a 10 cm flower.
- Checked: 89/89 tests in the working tree, `tsc` clean, headless captures at High (ten close-ups, the shrub,
  rain, snow, front view), clean console. Low / Medium and GPU cost were not compared.

**Next, in the recommended order:**
1. "Refine the interior slightly" with the cozy interior details: mat or dog bed, coiled cord,
   gloves, inner window / door shading (`shed.ts`; keep the pup's indoor visits for later).
2. Rain, the rest: drops on the window glass, canopy drips, soft distant thunder.
3. Golden-hour light shafts (High / Ultra).
4. Better after the user has reviewed session 20's movement: sheltering inside, whistle, tug, breath vapour, snow on his
   back, and anything else in the dog modules. The bark item needs the user to listen.

### Session 20 — 2026-12-28 — Tuck's coat and movement (local, awaiting review)

**Start here.** The user liked the new appearance but thought the first movement pass was
worse: the climb always started from the same awkward spot, there was a random implausible
hop while running, and top speed looked about 20% too fast. They approved a **movement-only**
revision. That revision is implemented and tested, **not yet reviewed by the user**. Keep the
appearance work. The next decision is how the *revised* movement looks at normal playback
speed, not whether to implement those three fixes. Paw contact measurements alone missed the
awkward staging last time.

**Repository state at handoff**
- `/home/mallain/dev/tajmashed`, one worktree. `master` and local `origin/master` both point
  to `75933e5` (calmer backyard wind and canopy rustle, already there at session start), after
  `ab38adf` (session 19 handoff) and `5669f36` (recorded voice). Started clean. No commits,
  staging, pushes or deployments this session. `TODO.md` untouched. The last deployment
  documented here was session 19; don't use GitHub Pages to judge the local changes.
- Modified: `HANDOFF.md`, `docs/ball-fetch-and-gaits.md`, `src/quality.ts`,
  `src/scene/{dog,dogBehavior,dogGait,yard}.ts`, `tests/{dogBehavior,dogGait}.test.ts`.
  **Untracked, required:** `src/scene/dogHair.ts` (imported by `dog.ts`) and
  `tests/dogHair.test.ts`. `git diff` and `git commit -a` alone miss both. No skeleton edits.
  Both iterations are in the same working tree, not separate revisions. Don't reset or
  restore the tree to undo just one adjustment. Check `git status -sb` before proceeding.
- `doglab.html` is a local helper excluded by `.git/info/exclude`, not a deliverable. Its
  query knobs were updated from `fins` to `guardWidth`. Personal photos stay in `images/`;
  don't stage them or temporary captures. **Ask before committing, pushing or deploying.**

**Next steps, in priority order**
1. Ask how Tuck looks now in the [local front view](http://localhost:5180/?cam=front&quality=high).
   Throw the ball several times and watch the full runs, the last stride into the stairs,
   both bounds and the turn into the sit. Click while running to check the speed burst. Compare
   side and straight approaches; try doors open too (he returns beside the steps instead).
   [Pup view](http://localhost:5180/?cam=pup&quality=high) is good for the face, not for judging
   speed against the yard. `?debug&cam=front&quality=high` → `__tj.fetch.startActivity('zoomies')`
   starts a run without the ball from rest. See §5 for the three-way replay and scripts.
2. If something still looks off, narrow it to the activity, approach direction and camera.
   Reproduce before editing. A jump at the start of an outing, a pounce at a bouncing ball or
   leaf, and the two return bounds are intentional; a spontaneous jump on a flat run is not.
   Check `__tj.fetch.getState()` and `onStartJump` vs ordinary gallop suspension before tuning.
   Re-run the tests and inspect real-time motion, not just contact sheets. Keep scope to the
   user's feedback; if satisfied, ask whether to commit/push/deploy the local work.
3. Secondary, only if relevant: recorded bark review in the yard (`M`, session 19; the barking
   TODO remains open), the older idle/interaction and MacBook checks below. Wind was already
   addressed in `75933e5`. Don't treat old session plans below as new assignments.

**Appearance and rendering — retained through the movement revision**
- Revisited `images/IMG_2428.jpeg` (portrait) and `images/IMG_3534.jpeg` (sit/harness). Refined
  the blaze, grizzled crown, brow/cheek locks, ear curtains, eyes/sockets/reflections, nose and
  nostrils, beard, card lighting/mip edges and harness clearance. The user explicitly said the
  appearance is better. No need to roll back the groom to change locomotion.
- Reproduced a *second* cause of translucency beyond session 17's alpha-to-coverage issue:
  with GTAO on, door trim crossed the forehead and the underlying bare ear was outlined through
  the hair. Disabling AO removed both. The coat writes depth in the scene but is absent from
  the normal pre-pass. More shells alone wouldn't fix this. `markFurCoverage()` and both GTAO
  blend paths now use resolved scene alpha as a per-sample mask (§3). AO remains on elsewhere.
  This is **not** proof the older intermittent *missing entire shell draw* in doglab is fixed.
- Replaced silhouette fins (dotted rows / flat strips in close-ups) with continuous tapered,
  gently waved, camera-facing guard hairs over shells shortened to 0.74× extrusion. Retained
  cards and the steep coverage ramp. `buildGuardHairs()` samples indexed rest triangles by
  area, skipping bare/negative mouth regions and degenerates. Interpolate coat fields but take
  the complete skin ID/weight tuple from the dominant corner; never interpolate bone IDs.
  `createGuardHairMaterial()` grows four-segment ribbons on the GPU from those roots. The
  template's `position` is not a world-space bound; guards disable frustum culling and raycasts.
- Maximum 26k body + 22k head + 9k per ear. `syncGuards()` draws a stable prefix of the seeded
  roots, `smoothstep(220, 1000, pxPerMeter)` × `min(1, maxShells / 24)`. Below 16 configured
  shells (Low) guards are hidden; Medium gets a reduced count. `__tj.furTuning.guardWidth.value`
  is nominal half-width in metres (0.00018), not a density multiplier. Old fin controls and
  pre-session-20 mesh hashes are historical, not a regression baseline for this new geometry.

**Motion — final version, superseding the first session 20 pass**
- The first pass fixed the generic four-paw hops but made a rigid approach: in 80 seeded
  outings all launches were in a ~4 × 4 cm patch. **Removed** `CLIMB_FROM`, `CLIMB_MID`, fixed
  landing yaw and the stop/line-up timer. `dogBehavior.ts` steers at a moving lower-tread
  target halfway laterally to `STEP_POS`, clamped 16 cm inside the ends. Z is the centre of the
  *exposed* tread between `TOP_STEP.maxZ` and `LOW_STEP.maxZ` (both exported from `yard.ts`).
  Start within reach or near the collision margin at a corner, facing the tread. Both landing
  headings and durations follow the approach. `upperYaw` is cleared on state changes so an
  interrupted outing can't reuse the second bound. The final seat and resting yaw −0.82 stay put.
- `JumpSpec.stairYaw` selects a stair-only trajectory in `dogGait.ts`; ordinary jumps still use
  their ballistic path. Keep some forward motion through compression, finish gathering the
  hinds, lift forepaws first, catch with the front pair, carry the landing crouch directly into
  the next push. A forepaw already swinging reaches straight through. Use the last *achieved*
  IK pad positions, not just nominal plant targets. Blend out the lawn/brick height difference,
  keep toes clear of the apron, don't carry airborne yaw rate into a spurious step, and keep
  predicted turn placements on the upper tread. At 20 Hz the shortest bound is only ~8 frames;
  leave time for a fore-only catch and for all four feet to plant before the jump timer expires.
  Final timings and return logic are in `docs/ball-fetch-and-gaits.md`.
- Removed random and click-triggered `joyHop` (previously 24 cm high over 0.36 s), including
  the separate stationary happy hop. A happy click now gives a wiggle/bow at rest or a burst
  when running. Zoomies still mix arcs, jukes, proud trots and bow teases. `steerTo` scales
  requested speed **after** eagerness and bursts: unchanged through 2.15 m/s, easing to 20% off
  at 4.2 m/s, capped at 4.1 m/s. Lunge surge target 4.0 → 3.2 m/s. Actual ground speed drives
  cadence; don't slow the whole simulation or re-scale walk/trot. Kept reduced wrist fold on
  short steps (reproduced slow-walk toe scraping), steadier trot and a less nose-down run:
  neck reach now `0.32 * smoothstep(1.55, 3.8, speedS) * runW` before other pose terms.

**Verification and limits**
- Node v24.22.3: `npm test` **87/87**, `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`,
  `npm run build` and `git diff --check` passed. Usual Vite >500 kB chunk warning. Tests cover
  deterministic guard roots, bare faces and skin tuples; slow-walk toe clearance; zoomies and
  clicks; approach direction/no pause; IK pads, toes, staggered contacts and turn at 20/60/120 Hz.
- Same 80 seeded free zoomies, 60 Hz: outings with a flat-ground hop **45 → 0**, measured peak
  **5.09 → 4.08 m/s**, median of outing peaks **4.22 → 3.37**. All came home and sat: 20 left,
  27 front, 33 right. Separate repeated-click run: 80/80 home, no hops, peak 4.10 m/s. The
  80-start grid at each of 20/60/120 Hz produced 160 bounds per rate, no pad/toe penetration
  to the nearest mm, worst grounded height error 1 mm at 20 Hz, <0.5 mm at 60/120 Hz. These
  are sampled cases, not proof of natural motion in all situations.
- Browser: reviewed close-ups across presets, rain and Christmas/night, live climbs and sit.
  Earlier production previews passed 16/16 fetches plus a four-throw recheck **before** the
  movement revision. After revision, four more catches/returns (step and lawn, doors closed/open)
  passed in `move5`; `move6` further refined IK lift detection and touchdown timing, then ran
  the grids, node fetch sim, tests/build and fresh three-direction browser captures. Do not
  report the full 16-throw suite as run on the final build. Re-run it before release if desired.
- Local GPU A/B during the coat pass (`/tmp/tj20/gpu.log`, High): median pup 1.337 → 1.326 ms,
  front 1.142 → 1.124 ms. No measured regression in those views on this machine, not a weak-GPU
  guarantee. Some close-up shader compiles took longer. No user sign-off on the revised motion.

### Earlier sessions (historical context; session 20 above takes precedence)

**State after session 19 (2026-12-24):** recorded barks `5669f36` and handoff `ab38adf` were
pushed; the app was deployed to https://mitchallain.github.io/tajmashed/.

**Session 19 (the user, after hearing session 18's bark: "bark is awful, very unrealistic"; then
"just find some online", picked the recommendations, "commit push deploy and update HANDOFF.md"):**
- **The synth is gone:** `src/audio/vocal.ts` (and its 2 tests) deleted. The pup's voice is now
  recorded clips in one sprite, `src/audio/tuck-vocals.mp3` (7.8 s, 44.1 kHz mono 128 kb/s,
  125 KB, 0.3 s silence between clips), imported with `new URL('./tuck-vocals.mp3',
  import.meta.url)` (Vite hashes it into `dist/assets/`; no `vite/client` types needed). Fetched
  and decoded on the first `setEnabled(true)` (`loadVocals()` in `buildGraph`); until it has
  decoded the vocal calls are silent (no synth fallback).
- **Sources (all CC0, licence checked on each sound's page; `src/audio/CREDITS.md`):** barks ×4
  from Jofae "Small Dog Barking" (Freesound #361544, one small dog, f0 ~580–615 Hz, 230–250 ms,
  dry, SNR ~60 dB); yawn: qubodup "Dog Yawning" (#826022, the whole 1.36 s); growls ×3: phrases
  of qubodup "Dog Growling Snarling Grumbling" (#122183, at 4.33, 7.97, 18.30 s). The user
  listened to an audition page of 21 CC0 candidates (`/tmp/tjbark/audition/index.html`) but
  picked by my recommendation (made from measurements: pitch, centroid, length, noise floor,
  reverb tail). Runner-up for barks: #270586 (michorvath, cleaner, ~530 Hz, shorter).
- **`src/audio/vocalClips.ts` (pure, tested in `tests/vocalClips.test.ts`, 4 tests):** the clip
  table `VOCAL_CLIPS` (start / length in the sprite; each bark starts ~15 ms before its onset so
  it lands with the jaw pop) and `barkPlay` / `yawnPlay` / `growlPlay`: never the same bark or
  growl twice running; bark rate = the behaviour's pitch (clamped 0.8–1.2) × ±2 %, low-pass 3.2 +
  12.8 × intensity kHz, level `BARK_LEVEL` × (0.55 + 0.45 × intensity) × (1 − 0.25 × snow); dream
  wuff rate 0.84, cut to 0.2 s, 520 Hz low-pass, 0.3× level; yawn rate ±5 %, 0.2 s after the
  yawn starts; growl rate ±6 %, cut to the prey-shake (0.2–1.2 s), 3 kHz low-pass. `playVocal` in
  `soundscape.ts` plays a slice (`start(t, at, dur)`) through a low-pass and a gain with a 50 ms
  end fade, into `at(pos, EVENT_REF)`. Levels: `BARK_LEVEL` 0.4 (unchanged), `YAWN_LEVEL` 0.12,
  `GROWL_LEVEL` 0.2. The scratch sound is still synthesised. The bark *animation* and triggers
  are untouched (`barkDur` 0.16–0.22 s; the clips' loud part is ~0.2 s, tail to ~0.4 s).
- **Checks:** `npm test` 79/79; `tsc --noUnusedLocals --noUnusedParameters` clean; `npm run build`
  clean (main chunk 1060 KB; the mp3 is a separate asset). Headless Chrome (`/tmp/tjbark/live/
  snd.json`, `PRE=/tmp/tjnew/audiotap.js`): `decodeAudioData` puts every clip's onset 8–22 ms into
  its slot (barks 11–22 ms; no MP3 encoder-delay shift) and nothing in the gaps; bark peak 0.12
  from the front camera (ambience 0.07), 0.29–0.34 from the pup camera (session 18's synth: 0.11 /
  0.31), yawn 0.08 / 0.18, growl 0.21 (pup cam, after raising `GROWL_LEVEL` 0.12 → 0.2), no
  clipping; behaviour-triggered barks fire (`fetch.express('bark')`); clean console. Not heard by
  me; not yet heard in the yard by the user.
- Tooling in `/tmp/tjbark/` (§5).

**Session 18 (the user: "execute phase 3"):** everything in §1b Phase 3 is built. Details in
`docs/ball-fetch-and-gaits.md` (gait "Expressions" and behaviour "Expressions").
- **Opt-in, bit-identical when off:** `createDogBehavior(rng, { expressive: true, expressiveRng })`
  (`dog.ts` turns it on). All its random draws go through `expressiveRng` and none of the code
  runs without `expressive`; the new `GaitCommand` fields are no-ops when absent or 0. Proof:
  `idleR.ts` / `snowR.ts` seeds 1–3 × 300 s and `fetchslide.ts` outputs byte-identical to
  `35a1417` (`/tmp/tjp3/base/` vs `/tmp/tjp3/v2/`), plus a unit test comparing bone matrices with
  the fields absent vs zero.
- **Barking:** bursts of 1–3 barks, 2.8–6.3 s cooldown, never carrying or asleep; triggers on the
  ball shaken / held still / grabbed, clicks, begging, free-zoomies bow teases, leaves, after a
  listening freeze. Gait: jaw pop (unsmoothed, in time with the sound), neck jerk, chest push,
  shoulder bounce, ear flare. Sound: new `src/audio/vocal.ts` (pure source–filter synth:
  Rosenberg glottal pulses with jitter / shimmer / period doubling, aspiration, onset burst,
  4 gliding formant resonators), each bark rendered fresh; `sound.bark/yawn/growl/scratch`.
- **Micro-behaviours:** curiosity head tilts (pointer hovering, ball held still, leaf, listening)
  with asymmetric ears; ear moods (perk / back / relax) and flicks; stalking crouch over a ball
  held still; terrier prey-shake after a lunge catch (p 0.6, with a growl half the time); weaving
  strolls with the nose sweeping and freeze-and-listen stops; at rest on the step (idle on) an
  ear-scratch, air-scenting into the wind or a yawn every 9–25 s; dream twitches and muffled
  dream "wuffs"; a yawn on waking. Debug: `__tj.fetch.express(kind)`, `getState().expression`,
  `dog.setDebugCommand(fields)` (`doglab.html?cmd={json}`).
- **Checks:** `npm test` 77/77 (9 new in `tests/dogExpressions.test.ts`: identical gait with the
  fields off, bark bursts / cooldown, no bark carrying or asleep, tilt + ear asymmetry, scratch
  (paw > 12 cm up, other paws < 5 mm slide), dream twitches + waking yawn, stalk + prey-shake +
  home, synth finite / normalised / pitch drop); `tsc --noUnusedLocals --noUnusedParameters` clean;
  `npm run build` clean (main chunk 1046 → 1061 KB); expressive node sim `/tmp/tjp3/sim/expr.ts`
  seeds 1–3 × 400 s with a scripted user: no NaN, never out of the yard, max slide 0.9 cm/frame,
  0 barks carrying or asleep, ≤ 2 barks a burst, ≥ 4.5 s between bursts; 16/16 scripted fetches
  (home 10.3–15.7 s), clean console; doglab renders (`/tmp/tjp3/lab/`: `sheet1.png`, `scratchL3.png`,
  `prey.png`) and live pup-cam shots (`/tmp/tjp3/live/vis_sheet.png`). Audio (analyser tap,
  `/tmp/tjp3/live/snd.json`): bark peak 0.11 from the front camera (ambience 0.06), 0.31 from the pup
  camera, no clipping; `BARK_LEVEL` was then raised 0.32 → 0.4 (not re-measured). WAVs to
  audition offline: `/tmp/tjp3/audio/{barks,burst,dream,yawn,growl}.wav`
  (`render.ts`). No shader change, so GPU / mesh hashes weren't re-measured.
- **Not heard by anyone:** the bark, yawn, growl and scratch sounds were only checked
  numerically (spectrum: energy centred 0.5–2 kHz, 4 kHz band −15 dB; pitch 420 → 290 Hz).
  Expect tuning (knobs: `barkSpec` in `vocal.ts`, `BARK_LEVEL`, trigger probabilities in
  `dogBehavior.ts`).
- **Found on the way:** the intermittent "bare skin, fins / cards hanging apart" glitch (sessions
  15 and 17) showed up in 2 of 3 doglab runs of the same scratch render, in the 4th panel: the
  dog drew **with no fur shells at all**, only skin, fins and cards (`/tmp/tjp3/lab/cmp_rear.png`).
  Likely doglab-only: it has no shader warm-up, so the shell program may not be ready for that
  draw. Not seen in the app; not investigated further.
- **Prey-shake not caught live:** it's random (p 0.6) and the one live throw didn't roll it; it's
  covered by the unit test and `doglab.html?pose=stand&view=front&dt=0.035&cmd={"headShakeWeight":1}`.

**Session 17 (the user: "fur still looks strange, semi translucent. Fix it"; then commit, push,
deploy, update this file):**
- **Cause:** session 16's alpha-to-coverage wrote the strands' soft ~1 px coverage ramp straight
  into the fragment alpha. Every layer with the same partial alpha gets the *same* MSAA sample
  mask (and NVIDIA adds a fixed per-pixel dither), so partial coverage never accumulates across
  the 28 shells: wherever strands were thin (most outer shells, at any distance) the coat showed
  a screen-door veil of whatever was behind it: grey speckle over the white coat from the pup
  cam, see-through ears / beard close up.
- **Fix (`src/scene/dog.ts`):** `tjFurCoverageAlpha(cov)` (`FUR_COVERAGE_GLSL`) steepens the
  ramp around 0.5 by `FUR_TUNING.edgeSharpness` (default 3; 1 = session 16's look): strands are
  solid, partial coverage only on a thin AA band. Used by the shells, the fins and the hair cards
  (the cards replace three's `alphatest_fragment`, whose A2C ramp sits a full `fwidth` above the
  threshold; now centred on `alphaTest`). `doglab.html?edgeSharpness=` for A/B.
- **Tried and rejected:** a hard cut at 0.5 (solid but crunchier edges) and a per-shell hashed
  (interleaved-gradient-noise) cutoff (grainy, still reads see-through).
- **Side effect:** on Low (no MSAA, alpha ignored) fragments now draw from coverage ≥ 0.34
  instead of ≥ 0.02, so Low strands are a little thinner than in session 16 (closer to the
  nominal radius).
- **Checks:** `npm test` 68/68; `tsc --noUnusedLocals --noUnusedParameters` clean; `npm run
  build` clean; clean console (High + Christmas, Low). Renders in `/tmp/tjfur2/`: `b/` (doglab head,
  `c0` = old soft, `c1` = hard cut, `c2` = hashed, `c3` = chosen; `crown.png`), `live2/`
  (High / Medium portraits, `grid_*.png`), `live3/` (High / Low, `edgeSharpness` 1 vs 3,
  `zoom.png`). Steps: `/tmp/tjfur2/steps/port_s{1,3}.json` (portrait with `?cam=front`: the pup
  cam's follow overrides scripted camera moves). Geometry untouched (mesh hashes unaffected); GPU
  not re-measured (same shader work).
- **Not changed / still visible:** faint horizontal shell banding on ears seen edge-on; the beard
  underside reads dark green-grey in shade (lawn bounce, pre-existing).
- **Seen again, not investigated:** the bare-leather ear glitch from session 15 (ear skin bare
  black, fur fringe hanging apart from it) in the *first* doglab panel of one run (`/tmp/tjfur2/c/
  head.png`, top-left); 3 reruns were normal. Looks like the ear skin mesh drawn in a different
  pose from its shells / cards for a frame. Predates session 16's fins.

**Session 16 user feedback:** tail wag good; no black flicker so far; "the pup cam doesn't
actually follow him as he moves"; "the transparency of the fur looks a bit strange up close —
research modeling fur effectively in three.js". Then: "yes do it all" (follow cam + fur items
1–4 below).

**Session 16 (committed, pushed, deployed):**
- **Pup camera follow (`src/pupFollowCam.ts`, wired in `main.ts`):** the `pup` preset was a fixed
  position aimed at the top step. Now `goToPreset('pup')` (and `?cam=pup`) frames the pup wherever
  it is and `pupCam.update()` (after `dog.update`) keeps following: the look target eases to the
  pup's root + 0.2 m (rate 9/s), the camera to target + preferred offset (rate 2.6/s, so it turns
  first and trails). The preferred offset is the preset's, or whatever the user orbited / zoomed
  to (captured while OrbitControls is dragging and 1.5 s after, for the damping coast; and when a
  tween ends). Keeps ≥ 0.85 m (plan view) from the pup and the target, `resolveYardCollision`
  (r 0.25) for the shed / fences / snowman, and swings round the pup (2.4 rad/s, eased back
  afterwards) while the shed box blocks the view line; catches up 3× faster while hidden. Tweens
  into the preset follow the pup too (their end points move). Any other preset or `?pos=&tgt=`
  stops it; attract mode pauses it and flies back to the same view of the pup wherever it is now.
  Tests: `tests/pupFollowCam.test.ts` (4). Headless checks: 3 throws front yard / side / behind the
  shed (`/tmp/tjcam/`): pup on screen in 155/156 and 190/192 samples (the misses at the frame
  edge during the launch), no wall-filled frames after the swing fix.
- **Fur research** (`/tmp/tjfur_research.md`, subagent): Lengyel et al. 2001 shells + fins,
  three.js `alphaToCoverage` / `alphaHash`, grazing fade, two-pass hair cards, strand systems (not
  practical in WebGL2).
- **Fur close-up rendering (`src/scene/dog.ts`):**
  1. **Alpha-to-coverage** on the shells, the new fins and the hair cards: the shell strand cut is
     a ~1 px soft edge (`furCov`) turned into MSAA coverage (Medium+ have 2–4× MSAA on the HDR
     target; Low has none and gets the same cut as before). **Gotcha:** A2C writes the fragment
     alpha into the colour buffer, and the canvas *is* composited with its alpha here even with
     `alpha: false` (headless Chrome showed the page background through the fur, see
     `/tmp/tjfur/v1/head_red.png`), so `keepAlphaOutOfColorBuffer()` masks alpha writes around
     those draws (`onBeforeRender` syncs three's cached colour mask, then `gl.colorMask(1,1,1,0)`).
     Don't drop the strand widening (`widen`): coverage-weighted thin strands made the coat look
     see-through and grey (correlated A2C masks across the 28 shells don't add up).
  2. **Finer strands:** lattice 680 → 1000 cells/m, radius 0.8 → 0.65 at the root and 0.18 → 0.1
     at the tip, widening 0.45 → 0.3 px. This removed most of the "shingle" chips (review item 4
     from session 14).
  3. **Grazing fade:** the outer shells thin where |N·V| is small (seen edge-on).
  4. **Fins** (`buildFurFinGeometry`, `createFurFinMaterial`): a 3-row strip on every coarse-mesh
     edge with fur, collapsed in the vertex shader unless the edge is near the silhouette
     (adjacent face normals against the view) and faded while seen edge-on (Lengyel's
     max(0, 2|p| − 1)); two layers of strand columns, coloured with the shells' shared
     `tjFurStrandColor`. Shown only with ≥ 16 configured shells (Medium+) and while the part uses
     its fine mesh. 230k vertices / 173k triangles over the 4 parts.
  - `FUR_TUNING` (exported; `__tj.furTuning` under `?debug`; `doglab.html?graze=&fins=&density=&
    rootR=&tipR=&widen=&msaa=0&bg=`) holds the live uniforms. Shell colour code moved into
    `FUR_STRAND_COLOR_GLSL`, the shell vertex code into `furVertexGlsl()` (output identical).
- **Checks:** `npm test` 68/68; `tsc --noUnusedLocals --noUnusedParameters` clean; `npm run build`
  clean (main chunk 1046 KB); dog mesh hashes identical to `doghash_appearance.json` (fins are new
  meshes, not in the hash set); GPU (headless timer, High, `cam=pup`/`front`, interleaved against
  a `d31a6a9` worktree on 5181): 5.16–5.22 → 5.19–5.25 ms, within noise; fins on/off within
  noise; draws 243 → 251. Renders: `/tmp/tjfur/` (`head.png` = before, `lab_new/`, `lab_base/`,
  `port/` live portraits day / night / rain / Christmas, `cmp_*`). The A/B base was a `d31a6a9`
  worktree at `/tmp/tjbase` (symlinked `node_modules`, a local `vite.config.ts` with its own
  `cacheDir: '/tmp/tjbase-vite-cache'` so the shared `.vite` cache isn't re-optimised, server on
  5181); removed at the end. 16/16 scripted fetches with `cam=pup` (follow on) and without (home
  7.3–16.2 s); clean console (High pup cam, Medium + Christmas, Low + rain).
- **Not reviewed by the user yet:** all of session 16 (and sessions 12–15's look and motion,
  below). Watch on Medium (2× MSAA, only 3 coverage levels) and on the 2016 MacBook (Low: no A2C,
  no fins).

**Session 15 (`src/scene/dog.ts`; committed, pushed, deployed):** the user asked for the
**appearance pass** from session 14's review (items 1–3: head side profile, crown colour, eyes),
then to commit, push, deploy and update this file and `TODO.md`.
- **Why the crown stayed charcoal:** the shell shader re-darkens any bake colour under ~0.44 sRGB
  (`isDark`, linear lum < 0.16), so a 50 % taupe blend over black came back near-black. The crown
  now blends to a new, lighter `COAT_CROWN` (0.6, 0.575, 0.54) at up to 88 % with streaks, reaching
  lower (y 0.05) and down the sides of the skull to the ear roots; crown and hood cards have
  charcoal roots and silver / crown tips. `COAT_TAUPE` is gone (unused).
- **Side profile:** white cheeks under the eyes (`cheekWhite` patch) and fluffy white jowls (longer
  fur + 5 jowl cards a side) so the muzzle carries a beard instead of ending in a point; muzzle comb
  and mustache cards point out and down instead of forward (the "beak"); the bare black lip band is
  thinner (±3.6 mm, was ±5.2 mm) and the upper-lip fur hangs just over it (the "dark underside").
  Ears: root 6 mm further back and 2 mm higher (`EAR_ROOT` [0.04, 0.076, −0.012]), less forward
  turn (`EAR_YAW` 0.38 → 0.3), slimmer and 8 mm longer leather, ragged card ends, grey / silver
  fringe instead of taupe (read as dark brown in shade), crown colour at the root. Ear bake box
  extended to y −0.12 for the longer leather.
- **Eyes:** `EYE_RADIUS` 0.0081 → 0.0072, the eyeball 0.6 mm forward along its gaze, an almond
  socket (opening 0.88× as tall, so the lids cover the top and bottom), darker iris, roughness
  0.3 / clearcoat 0.65 / clearcoat roughness 0.07 (was 0.15 / 1 / 0.03), smaller catchlight. A short,
  flat-lying fur patch down the bridge (a stop) keeps the eyes visible above the muzzle from the
  front. Tan brows toned down (0.5, narrower; tan on 25 % of brow cards, was 40 %).
- **Unchanged:** `EYE_CENTER`, `NOSE_CENTER`, `BALL_SOCKET`, `MOUTH_SLIT_*`, skull / muzzle SDF
  (except the socket), body, harness, gait, behaviour. Review items 4 (head fur cards as shingles up
  close) and 5 (gallop back, play-bow tail) were not touched.
- **Seen once, not reproduced:** one doglab `sit` render (`/tmp/tjap/v4/sit.png`, front 3/4 panel)
  showed the pup's left ear as bare leather with its cards hanging apart from it; 7 reruns and a
  forced outward ear roll (`doglab.html?earflip=0.9`, also on the base) were all normal. Watch for it.
- **Checks (all passing):** `npm test` 64/64; `tsc --noUnusedLocals --noUnusedParameters` clean;
  `npm run build` clean (main chunk 1036 KB / 300 KB gzip); dog mesh hashes: head and ear skins /
  tufts change by design, body, body tufts and harness identical to `doghash_phase1.json` (new
  baseline `/tmp/tjprof/doghash_appearance.json`); 16/16 scripted fetches (home 8.7–15.9 s), clean
  console; doglab head close-ups / sit / stand / gallop / bow / lie and live yard renders (fetch
  profile follow-cam, home portraits, Christmas hat, rain, night) against `0fbb65e`. GPU not
  re-measured (10 more hair cards, a cheaper eye coat). Renders in `/tmp/tjap/` (§5).

**Older review still pending:** ask the user how the recorded barks (session 19) sound in the yard; if
#361544 doesn't suit, the runner-up is #270586 (rebuild the sprite with `/tmp/tjbark/tools/
sprite.py`, update `VOCAL_CLIPS`). Then the rest of session 18 (Phase 3, live): sound on (`M`), shake the ball over the pup and hold it still
(stalk, tilt, demanding bark), click it, hover the pointer by it, throw a ball on the lawn (lunge,
maybe a prey-shake and growl), leave it alone on the step with idle on (scratch / scent / yawn),
let it nap (twitches, waking yawn). Then the older items below.

**Before session 18, the first thing was:** ask the user
1. (sessions 16–17 are committed and live: start with the reviews)
2. how the pup camera follows (`?cam=pup`, throw the ball, orbit while it runs) and whether the
   fur still looks translucent after session 17 (zoom in on the head, ears and legs; Medium vs
   High); offer to chase the intermittent bare-ear glitch (session 17);
3. how the appearance pass and the lunge look (still unreviewed; the black flicker is gone and
   the tail wag is good, per the user in session 16);
4. whether to go on with **Phase 3** (§1b), or review item 5 (below; item 4, the shingles, was
   addressed by session 16's finer strands).
- Phase 2 checks still open: hold the ball still near the pup (excited wag + rump wiggle), throw
  it and watch the zoomies (gallop back flexion, launch lean, braking), let it nap (lie pose);
  `?debug` + `doglab.html?pose=gallop&n=8&grid=4x2&zoom=0.62` for phase strips.

**Session 14 (the user reported "an occasional jarring black flicker, the whole screen black for
sub-second intervals" and asked for the pup to lunge at the ball when picking it up, then to
review Phases 1 and 2):**
- **Black flicker, cause and fix (`src/quality.ts`):** `QualityManager.render()` called
  `trackFrame()` *after* `composer.render()`. An adaptive-resolution step (`setScale` →
  `resize()`), or the automatic preset step-down (`onStruggling` → `apply()`), resizes the canvas,
  which clears its drawing buffer, so the browser composited one empty frame (the `#app`
  background `#0e141b` showed through). On by default for Low / Medium / High; it drops after a
  ~0.9 s hitch and raises 2.5 s later, so flashes came occasionally, often in pairs. Fix:
  `trackFrame(frameMs)` now runs first in `render()` (it only uses the last frame's wall time).
  Proof with composited frames (CDP screencast, `/tmp/tjflick/cast.mjs` + `dark.py`): resizing
  every 8 frames after the draw gave 29 / 240 dark frames, before the draw 0 / 240. A 4-min soak
  with adaptive off (pup / front cams, day cycle, night, rain, Christmas, fetches, zoomies) had no
  rendered-black (NaN-through-bloom) frame; the rain / Christmas compile holds (render skipped)
  show no dark frame either. **Gotcha:** never resize the canvas after drawing in a frame.
- **Lunge at the ball (`dogBehavior.ts` CHASING, `dogGait.ts` `lungeWeight`, `ball.ts`):** see
  `docs/ball-fetch-and-gaits.md` (CHASING → *Lunge*, and the `lungeWeight` carriage). Before, the
  catch fired with the ball ~0.5 m ahead on the grass and it jumped 29–39 cm into the socket. Now,
  for a ball on the ground, the pup commits ~0.25 s out, surges and brakes, dives (chest 0.55 rad,
  neck base 8 cm forward, head tipped back so the mouth meets the ball ~0.30 m ahead), catches in
  a window round the diving mouth, holds 0.12 s, and comes up with the ball; the ball also eases
  into the socket over ~80 ms (`syncCarriedTransform(pos, quat, dt)`). Lunge catches move the
  ball 1.5–9 cm. Plain catch kept for bouncing balls, the steps, after a miss, a ball under the
  chin (the throw beside the step, (−1, 2.9), lands the pup on top of the ball: still the old
  29 cm snap, now eased). No RNG. The gallop neck carriage and look-at pitch fade under the lunge.
- **Review of Phases 1 and 2 (renders in `/tmp/tjrev/`; items 1–3 addressed in session 15;
  4–5 still open):**
  1. Head side profile, the most visible issue (every running shot): dark round skull with a big
     dark-brown oval ear over the cheek ("headphones"), grey mustache sticking forward like a
     beak with a dark underside; `IMG_2428` has the white blaze / muzzle flowing into a silvery
     crown.
  2. Crown still charcoal vs the photo's silvery taupe.
  3. Eyes large and glossy ("doll eyes") in 3/4 views; the photo's are dark, smaller, deep-set.
  4. Head close-ups: fur cards read as blocky shingles (only up close).
  5. Phase 2: the gallop back still fairly flat; the play-bow tail fairly upright and bristly.
  Good: body / saddle / white legs / tail tip / harness vs `IMG_3534`, the lie pose, gallop legs.

**Checks on session 14 (all passing before the commit):** `npm test` 64/64 (new: "lunges at a
ball on the ground…" in `tests/dogBehavior.test.ts`, behaviour + gait + skeleton, 5 throws incl.
a rolling ball, asserts a lunge, open jaws, ball < 10 cm from the socket at the catch, home
after); `tsc --noUnusedLocals --noUnusedParameters` clean; `npm run build` clean (main chunk
1035 KB / 300 KB gzip); dog mesh hashes identical to `doghash_phase1.json`; `fetchslide.ts` A/B vs
`25599e4` identical slide stats (p99 2.8 mm, worst 3.0 cm, 0 > 3 cm); `idleR.ts` / `snowR.ts`
seeds 1–3 × 300 s: no NaN, never out of the yard (timelines differ from `25599e4` by design, the
2–3 cm `LEAP_OFF_STOOP` slide maxima are pre-existing); 16/16 scripted fetches (home 8–15.4 s),
clean console. Tools in `/tmp/tjflick/` and `/tmp/tjlunge/` (§5).

**Session 13 (Dog Realism Phase 2; details in §1b Phase 2 "Done" and the design doc's "Gait
engine"):**
- **Tail wag:** 1.25 → 3.8 Hz (was 1.6 → 7.5) and, the real culprit, an **accumulated wag
  phase**: `sin(time × TAU × wagF)` with `wagF` following the excitement jumped the phase by
  `time × ΔwagF` whenever the excitement moved, so the old wag averaged 8–14 Hz (up to the 30 Hz
  sampling limit) while the excitement changed, at any time into the session. Softer tail
  springs, a sickle curl along the tail, an excited whole-rump wiggle with the wag.
- **Gallop / canter:** stronger pelvis tuck and loin rounding, loin rise, trunk shortening /
  lengthening, whole-body pitch oscillation, neck reaching with the extended suspension, the
  head counter-nodding (head pitch wobble 5.8° → 1.7° over a gallop stride).
- **Walk / trot:** the neck base dips twice a stride while the head stays level (head pitch
  wobble 3.4–4.7° → ~1°), lateral weight shift toward the supporting paws (walk), hip / withers
  roll at the trot.
- **Legs:** softer carpal fold envelope, fore paw reach-and-retract before touchdown, longer hind
  push-off (`MAX_STANCE_SWEEP_HIND` 0.165 → 0.178, hind stride spots −0.036).
- **Momentum lean** from measured forward acceleration: nose-down launch, haunches-down braking
  (pivoting about the withers).
- **Slip fix found on the way:** a trailing planted paw now lifts when it reaches the slip clamp's
  radius (it was dragged when it was the only paw down in the gallop). Paw slide is far lower
  than at `9846e82`: fetch sim p99 7.1 → 2.8 mm, worst 6.0 → 3.0 cm, slides > 3 cm 116 → 0;
  zoomies max 1.8–5.0 → 0.4–0.6 cm.
- **Poses:** play-bow tail an arch instead of a pole (base ~50°, was ~73° at full excitement),
  lie pose with uneven, toed-out fore paws and the tail curled round further.
- **Debug treadmill on flat ground:** `doglab.html` stands the pup at the stoop, and the terrain
  pitch sampled the step edge under swinging paws. That artefact (not the gait) made the plan's
  "phase 0 residual sit pitch" and most of the "wrist Z-kink" in the baseline strips.

**Checks on session 13 (all passing before the commit):** `npm test` 63/63 (2 new: wag rate in range
and no buzz with a changing excitement at t = 300 s, which fails on `9846e82`; launch / brake lean
signs and finiteness); `tsc --noUnusedLocals --noUnusedParameters` clean; `npm run build` clean
(main chunk 1034 KB / 299 KB gzip); dog mesh hashes identical to `doghash_phase1.json` (rig motion
only); node sims `idleR.ts` / `snowR.ts` seeds 1–3 × 300 s: identical behaviour state timelines to
`9846e82`, no NaN, never out of the yard; 16/16 scripted fetches (home 9.4–14.4 s), clean console;
live follow-camera fetch sequence and an excited wag burst checked. No shader or draw-call change,
so GPU timing wasn't re-measured. Renders and tools in `/tmp/tjd_p2/` (§5).

**Session 12 state:** `master` has session 12 (Dog Realism Phase 1) committed on top of `a036e32`
as `feat: dog realism phase 1 (coat, hair cards, head likeness, harness)`, together with the §1b
plan in this file.

**Session 12 (Dog Realism Phase 1: appearance, coat, likeness; details in §1b Phase 1 "Done"):**
- Fur shells: lock-coherent colour (cells stretched along each part's comb flow, ragged edges),
  smooth taupe / silver grizzle per lock instead of per-strand binary speckle, lighter roots in
  white fur, Kajiya-Kay strand highlight on dark fur (shells and cards, via a wrapped `RE_Direct`).
- Hair cards: feathery multi-lock texture, mip-compensated alpha, flatter scruff (`lift`), fewer
  / shorter on legs and belly, none across the harness straps or the lip line.
- Head: broader, flatter crown; broader whisker pads; ears 3 mm higher, flared 0.12 rad out, a
  "hood" of crown hair over the ear roots; taupe crown and ear fringe; feathered silver blaze;
  warm tan brows and temples; grizzled muzzle bridge; warm brown irises; shorter mustache / beard
  fur. Mouth: black lip line; the interior (gums, incisors) shows only as the jaw opens
  (`uMouthShut`, negative `furLength` flag).
- Harness: worn slate-denim twill with a faded print, flat-shaded webbing, 3.8 mm lift, coat
  full-length just past the strap edges (it sits in the fur).
- Body: lower, ragged saddle edge; tapered tail with flag-like plume; `SIGMA.torso` 0.04 → 0.052
  (no back crease behind the shoulders in the bow / trot). Santa hat lowered 3 mm for the new crown.
- **Not changed:** `NOSE_CENTER`, `EYE_CENTER`, `BALL_SOCKET`, `MOUTH_SLIT_*` (the muzzle was
  broadened, not shortened, so the ball-carry fit stands; the "shorter muzzle" read comes from
  shorter mustache fur).

**Checks on session 12 (working tree, all passing):** `npm test` 61/61; `tsc --noUnusedLocals
--noUnusedParameters` clean; `npm run build` clean (main chunk 1032 KB / 299 KB gzip, +6 KB);
clean console (High, `xmas=on`, `rain=on&quality=low`); 16/16 scripted fetches (home in
8–15.4 s); GPU A/B against `a036e32`, interleaved runs: `cam=pup` High 1.15 → 1.26 ms, `cam=front`
High 1.10 → 1.12 ms, `cam=pup` Low 0.59 → 0.65 ms, draws unchanged (243 / 344). Dog mesh hashes
change by design: new baseline `/tmp/tjprof/doghash_phase1.json`. Gait / behaviour untouched
(the `SIGMA` change only feeds `computeBodySkinWeights`, used by `dog.ts` alone), so the node sims
weren't rerun. Visual checks: `doglab.html` sit / stand / bow / lie / sleep / trot / gallop and a
new head close-up (`focus=head`), live `cam=pup` day / golden / night, Low, rain with a soaked coat,
Christmas hat close-ups, an open-mouth carry / pant close-up. Renders in `/tmp/tjd_p1/`
(`base/` = before, `final*/`, `live*/`).

**Session 11 follow-up state:** `52758a0` (rain mode) was committed, pushed and
deployed, then a docs commit for `TODO.md` / this file. Earlier this session `f3b7c10`, pushed to
`git@github.com:mitchallain/tajmashed.git` (remote `origin`, added this session) and deployed to
**https://mitchallain.github.io/tajmashed/** (`npm run deploy`, see §5). Rain mode and the wind fix are
committed (`52758a0`) and live.

**Session 11:**
- Committed and pushed session 10's polish (`1b4bcd4`), added `scripts/deploy-pages.sh`
  (`npm run deploy`, `f3b7c10`) and deployed: GitHub turned Pages on for `gh-pages` by itself.
- **Wind ~25 % quieter** (the user found it 20–30 % too loud): `WIND_LEVEL = 0.75` in
  `soundscape.ts` (the wind bed only; leaves, birds, crickets unchanged).
- **Rain mode** (`52758a0`, the user said "work on rain"): `R` / `☂ Rain` button, remembered
  (`tajmashed.rain.v1`), `?rain=on|off`; Christmas and rain switch each other off. See §3 "Session
  11: rain mode". Built from `TODO.md`'s rain idea, except the pup sheltering *inside* the shed
  (it shelters under the eaves instead; going indoors needs a walkable interior, §2 item 11).

**Historical roadmap (Phase 3 and wind since implemented):** **Dog Realism Plan (§1b below, agreed with user)** — one focused session per
phase: Phase 1 (Appearance, Coat & Likeness) is **done and committed**; Phase 2 (Gait, Tail
Physics & Pose Realism) is **done, committed, pushed and deployed** (both await the user's
browser review); session 14 added the ball lunge and listed appearance follow-ups (§1 "Session
14"), session 15 did items 1–3 of them (§1 "Session 15"; items 4–5 open); next **Phase 3
(Barking & Lifelike Behaviors)**, which closes the `TODO.md` barking item. Also open in `TODO.md`
(the user's, added session 15): refine the interior slightly, and the wind "sounds too much like
waves (volume changes are too extreme)" and is still too loud (session 11 only lowered
`WIND_LEVEL` to 0.75 in `soundscape.ts`; the swell depth needs work too). Phase 3's head tilt / ear work should build
on the wag phase accumulator (`wagPhase`) and the momentum terms (`accelS`, `launch`, `brake`) in
`dogGait.ts`; the terrier catch head-shake (Phase 3 item 3) should start after `LUNGE_SCOOP`, on
the lunge's catch. Still pending after
or alongside: more realistic yard flowers (`TODO.md`), the 2016 MacBook Pro follow-up (§2 item 2),
and user reviews of rain / sessions 6–10.

**Checks on session 11 (`52758a0`, all passing):** `npm test` 61/61 (2 new rain tests);
`npm run build` clean (main chunk 1026 KB / 296 KB gzip); `tsc --noUnusedLocals
--noUnusedParameters` clean; node sims (`fetchslide.ts`, `idleR.ts`, `snowR.ts` seeds 1–3 × 300 s)
identical to `f3b7c10`; dog mesh hashes identical to `doghash_postcleanup.json`; frozen-wind
screenshots with rain off against `f3b7c10` at the same noise as base-vs-base (front 0.307 vs 0.307
mean); 16/16 scripted fetches with rain off; with rain on 15/16 within the script's 20 s window
(each return is ~2–3 s longer for the shake; the 16th came home at ~19 s in a rerun: long zoomies,
no hang); clean console; Low preset day / night checked; HUD at 560–1280 px checked (the hint
line now stacks at ≤ 1100 px, was 1060, since the corner row is a button wider).

**Session 10 (polish, committed in `1b4bcd4`):** the user asked to polish the previous sessions' work and to
have the fireflies **off by default**.
- Fireflies: off by default, with a `✦ Fireflies` button (top right) and the `F` key; the choice
  is stored in `localStorage` (`tajmashed.fireflies.v1`); `?fireflies=on|off` for one visit;
  they fade in / out over 1.2 s; `__tj.setFireflies(on, instant?)`.
- Santa hat: the floppy tip now leans to the pup's right (it went straight back, so from the front
  the hat read as a fez); the cone tapers more.
- Christmas mode: the fallen camellias sink under the snow as it builds (they sat on top of
  the blanket) and come back as it melts.
- Attract mode: the pup portrait turns its arc so the camera stays out of the shed, the fences and
  the snowman, and pushes the camera clear each frame (a pup behind the shed used to put the
  camera inside it).
- HUD on narrow screens: at ≤ 900 px the bottom panel is compact rows (label left, controls
  right), so the pup on the step stays visible from the front camera; at ≤ 1100 px (1060 before
  session 11) the hint line stacks under the title instead of running under the corner buttons.
- Cleanup (behaviour-neutral, §2 item 3): shared `src/scene/mathUtil.ts`; Quality panel labels
  are `<label>`s (click the text to flip a switch) with hints as `aria-describedby`; `pnpm`
  dropped from `flake.nix`.

Session 8's state below still applies (its features are committed in `4f61891`, review pending).

`TODO.md` is **committed** since session 11 (the user said to update it). Its open items are
the user's: barking sound effects timed with a bark animation, Tuck's (the pup's) tail wagging a
little too fast, and the yard's flowers looking cute but unrealistic. The user tested the 2016
MacBook Pro: **Low worked okay, Medium didn't** (see §2 item 2). Done items moved to "Closed
Todos" with notes and commit refs; the unbuilt parts of the rain / dog-behaviour / seasons ideas
stay under Feature Ideas. Edit it freely, but keep the user's own wording.

**Checks on session 10 (`1b4bcd4`, all passing):** `npm test` 59/59; `npm run build`
clean (main chunk 997 KB / 287 KB gzip); `tsc --noUnusedLocals --noUnusedParameters` clean; node
sims bit-identical to `ce7f693` (`fetchslide.ts`, `idleR.ts` and `snowR.ts` seeds 1–3 × 300 s;
`snowR.ts` is `snow.ts` with `ROOT`); dog mesh hashes identical to `doghash_postcleanup.json`;
16/16 scripted fetches with Christmas mode off and on, clean console; frozen-wind screenshots
against `ce7f693` (fireflies hidden on both) differ only on the pup's animation, the snowflakes
and the hat; the Quality panel's label click flips its switch; the portrait arc checked with the
pup behind the shed (camera beside it, not inside).

**Checks (all passing on `9e3fe48`):**
- `nix develop --command npm test`: 59/59 (`node --test tests/*.test.ts`; 3 new snow tests).
  - Also: 16/16 scripted fetches with the mode off and 16/16 with it on (snowman in the way), a clean
    console; the node sims bit-identical to `a1c6ff5` with the mode off (`fetchslide.ts`,
    `idleR.ts` seeds 1–3); `/tmp/tjsim/snow.ts` seeds 1–3 × 300 s: no NaN, never out of the yard or
    inside the snowman, no paw slide in the shake; dog mesh hashes identical; frozen-wind screenshots
    with the mode off against `a1c6ff5` differ only on the fixed canopy specks, pup animation and
    fireflies' timing; GPU with the mode off = base within noise (1.10 ms `cam=front` High); Low
    preset day/night verified clean (236 → 275 draws day / 199 night).
- `nix develop --command npm run build`: clean (`tsc --noEmit && vite build`; main chunk ~996 KB /
  286 KB gzip, only the usual chunk-size warning).
- `nix develop --command npx tsc --noEmit --noUnusedLocals --noUnusedParameters`: clean.

**First: user review of session 8 (`4f61891`, pending).** Suggested check (plain URL, no `?debug`: idle activities are off under `?debug` unless `?idle=on`):
- Leave the page alone 15–35 s at a time (attract mode starts at 45 s): the pup goes for a sniff round (liriope, shed
  corners, fallen blooms), naps in a sunny patch (turns round, lies down, chin on the paws, eyes
  shut, wakes, stretches), does zoomies without the ball, or fetches the ball by itself.
- Stroke the napping pup (it half-wakes and sleeps on); click it (wakes, stretches, goes home);
  grab the ball (straight into a fetch).
- Every 20–60 s a dead leaf blows in from the left and skitters across the lawn; the pup may
  chase it and pounce. With `?debug&idle=on`: `__tj.fetch.dropLeaf(-3.2, 2.6, 4)`,
  `__tj.fetch.startActivity('nap' | 'wander' | 'zoomies')`.
- Interactive grass: get the camera close to the lawn (pup camera, or orbit down) and watch the
  paw trails and the flattened nest after a nap spring back over ~10–20 s. From the front
  camera they're hardly visible (§2 item 9).
- New sounds (sniffs, a sigh when it lies down) were never listened to either.

**Older review checklist (not the current priority order):**
0. **User review of session 7's features (`e0adb77`, pending).** Suggested check:
   - Sound: the `Sound off/on` button (top right) or `M`. Off by default; the choice is stored in
     `localStorage` (`tajmashed.sound.v1`). **Nobody has listened to it yet**: it was only checked
     with an analyser (levels, no clipping, events firing). Expect tuning requests (§2 item 8).
   - Petting: press and stroke the sitting pup (`?cam=pup`); rub its side briskly for a second for
     the scratch-reflex kick; a quick click is still the happy wiggle.
   - Bringing the ball: leave the page alone ~40 s with the ball on the lawn (`?cam=quarter` or
     `front`): the pup fetches it, drops it facing you and sits begging.
   - Day cycle: the ▶ button left of the time slider (or `?cycle=1`); fireflies after dusk (off
     by default since session 10: `F` or the `✦ Fireflies` button).
   - Attract mode: 45 s idle (or `?attract=5`); any input ends it and flies the camera back.
   - Photo mode: `P` or the `Photo` button; DOF on the pup or tap to focus, Pause, Save photo.
1. **User review in the browser (pending)** of both the 2026-12-21 fixes and session 6's
   `b4bd6ea`. Every open item in `TODO.md` except the MacBook test is fixed and committed
   (`2ae47c3`, `0ef46a2`, `2cdb6c3`; "doors wait for the dog" in `51b6f80`). Suggested check:
   - `?cam=pup`: click the pup a few times (wiggle / bow), drag the ball around while it
     sits, then throw it and watch it climb back onto the step in two hops.
   - `?time=night&cam=quarter`: no interior-light glints on the roof, trims, corner boards or
     the recessed transom pediment.
   - `?doors=open`: the threshold is one clean white sill (it used to z-fight).
   - `?cam=quarter` / `?cam=front`: window and door glass reads dark, like `IMG_3781`.
   - Open and close the doors from inside: the room dims smoothly as they shut.

   (Session 11 ticked those `TODO.md` boxes with the user's go-ahead.)
2. **The 2016 MacBook Pro** — the user has now tried it: Low worked okay, Medium didn't. Not yet
   known: which preset auto-detect picked, the browser, frame rates. Worth asking, then making
   sure that machine lands on Low (`detectGpu`) and that Medium's heavier knobs are the culprit.
   Original plan: Check preset
   auto-detect in Chrome and Safari; an Intel Mac in Safari should start on **Low**, because there's
   no ASTC. Also check FPS with the stats overlay (`Q` → "Show frame rate") and load time, then
   tune `PRESETS` / `detectGpu` in `src/settings.ts`. Consider committing the profiling harness as
   `scripts/profile.mjs` first (it lives in `/tmp` today, see §5). Also try photo mode there: the
   DOF gather is ~60 taps/pixel at 900 px and the 3840 px capture allocates ~2.7× targets.
3. Optional backlog (§2).

**Working agreements:**
- Ask before committing or pushing.
- Reproduce a bug before fixing it (headless Chrome or the node sim, §5).
- Prove "no visual change" claims: dog mesh hashes plus a frozen-wind screenshot diff against the
  base commit.

## 8. History (newest first)

- **2026-12-28, session 22 (loop 2/10, `c01a5ea`):** cozy interior props, daylight falloff indoors, floor
  seam fix. See §1.
- **2026-12-28, session 21 (loop 1/10):** camellia blooms rebuilt from the December photo
  (`src/scene/camellia.ts`). See §1.
- **2026-12-28, session 20 (`8c1c554`, movement not yet reviewed):** Tuck's likeness, guard hairs and GTAO mask; revised
  movement after user feedback (variable stair approaches, no random hops, slower sprint). See §1
  for state and pending review; §5 for captures and simulations.
- **2026-12-28, before session 20 (`75933e5`, on `origin/master`):** calmer wind and canopy
  rustle, `wind.ts` and tests; wind TODO checked off.

- **2026-12-24, session 19 (`5669f36`, pushed and deployed, pending review):** the synthesised
  bark (judged "awful, very unrealistic") replaced by recorded CC0 clips from Freesound: 4 barks
  of one small dog, a yawn, 3 growl phrases in a 125 KB sprite, with per-play pitch / brightness /
  level variation; `vocal.ts` removed.
- **2026-12-24, session 18 (`9634205`, pushed and deployed, pending review):** Dog Realism Phase 3: barking (procedural
  vocal-tract synth + bark animation), curiosity tilts, ear moods / flicks, stalking crouch,
  prey-shake + growl, weaving strolls with listening freezes, seated ear-scratch / air-scenting /
  yawn, dream twitches and wuffs, waking yawn. Opt-in `expressive`; old paths bit-identical.
- **2026-12-23, session 14 (pushed and deployed, pending review):** fixed the occasional
  black-frame flicker (adaptive-resolution resizes ran after the draw and wiped the canvas; now
  before it); the pup lunges at a ball on the ground (surge, chest dive, mouth to the ball, scoop
  up; the ball eases into the mouth); reviewed Phases 1 and 2 (appearance follow-ups listed in
  §1). See §1.

- **2026-12-22, session 13 (Dog Realism Phase 2, `25599e4`, pushed with session 12, deployed in session 14, pending review):** tail wag at
  1.25–3.8 Hz with an accumulated phase (the old wag buzzed at 8–14 Hz whenever the excitement
  changed), sickle tail carriage and rump wiggle, deeper gallop spine flexion with body pitch and a
  steadied head, walk / trot head stabilisation, weight shift and trot roll, fore paw reach and a
  softer carpal fold, longer hind push-off, launch / brake lean, play-bow and lie pose polish, a
  paw-drag fix (trailing paws lift at the slip clamp's radius), flat debug treadmill. See §1.

- **2026-12-22, session 12 (Dog Realism Phase 1, `9846e82`, pushed in session 13, pending review):** silky lock-based
  coat shading with smooth grizzle and a strand highlight, feathery hair cards kept off the
  harness and lips, broader head with flared hooded ears, taupe crown, feathered blaze, tan brows,
  black lip line with the mouth interior only when open, warm irises, worn denim harness sitting
  in the coat, ragged saddle edge, plume tail, smoother back skinning. See §1.

- **2026-12-22, session 11 (`1b4bcd4`, `f3b7c10`, `52758a0`, all pushed and deployed):** pushed to
  GitHub, Pages deploy script and first deploy, wind 25 % quieter, rain mode (overcast rain sky,
  streaks, eave drips, splashes, wet glossy yard, brick puddles and lawn hollows with raindrop
  rings, the pup's wet coat, shake on getting home, sheltering under the eaves, rain sounds). See
  §1 for the checks.

- **2026-12-22, session 10 (polish, `1b4bcd4`):** fireflies off by default (button, `F`,
  remembered), Santa hat tip flops sideways, fallen blooms buried by the snow, attract portrait
  kept out of obstacles, compact HUD on narrow screens, `mathUtil.ts`, Quality panel labels,
  `pnpm` out of the flake. See §1 for the checks.

- **2026-12-22, session 9 (`9e3fe48`, Christmas mode + GTAO twig fix, pending review):** see §1,
  §2 item 10 and §3 "Session 9". Snow falling from an overcast sky, a blanket on the yard and roof
  with 1024² footprints, buried rimed grass, multicolour C9 + garland lights with coloured surface
  glow, wreaths, garland, snowman obstacle, pup Santa hat (clamped against sniffing droop),
  snowflake snapping (`SNOW_PLAY`) and full-body shake-off, snowy sounds. Zero cost while off.
  Also fixed pre-existing dark 2–3 px canopy specks in GTAO (back-facing smooth normals on 3-sided
  tree twigs lifted into the camera-facing hemisphere in `quality.ts`). Verified on High & Low,
  59/59 tests, clean build & `tsc --noUnusedLocals`.

- **2026-12-22, session 8 (`4f61891`, pending review):** the user reviewed `TODO.md`'s Feature
  Ideas (fireflies and snow don't occur where they live; keep the fireflies, keep snow for a
  possible Christmas mode) and picked "more dog behaviours" plus "interactive grass".
  - Idle activities: strolls sniffing the liriope, the shed and the fallen blooms; naps in a
    sunny patch (circle, lie down, doze, wake, stretch; can be stroked); zoomies without the ball;
    chasing and pouncing on dead leaves that blow across the lawn. New lie / sleep / sniff poses.
  - Interactive grass: paw trails, the nap nest and the ball's track press the blades over; they
    spring back over ~10–20 s.
  - Sounds: sniffs and a sigh on lying down.
  - Verified with: 56/56 tests (6 new), node sim over 7 seeds × 300 s (no NaN, never out of the
    yard; the fetch-only path bit-identical to `bdb7918`), 16/16 scripted fetches, a real-mouse
    stroke and click on a napping pup, screenshots of every activity, frozen-wind A/B against
    `bdb7918` at noise level (idle off), dog mesh hashes identical, GPU A/B within noise, clean
    build and `tsc --noUnusedLocals`.

- **2026-12-22, session 7 (`e0adb77`, new features, pending review):** the user asked for
  proposals to make the showcase more impressive, picked the top four, and asked for the rest to go
  into `TODO.md`.
  - Sound: a procedural soundscape (wind following the grass gusts, leaves, birds by day,
    crickets at night, positional ball / paw / landing / tag / pant / rub / door sounds,
    muffled inside the shed).
  - Petting and reactions: stroke the resting pup (ears back, squint, gaze, tongue out),
    scratch-reflex kick on brisk body rubs, random blinks, watching the pointer, and fetching the
    ball by itself after 40 s alone to drop it in front of the camera and beg (`BEGGING`).
  - Continuous time of day: a play/pause day cycle and fireflies after dusk.
  - Attract mode (letterboxed idle cinematics with auto-throws) and photo mode (DOF, pause,
    3840 px PNG capture).
  - Fixed along the way: the HUD keeps its size with the cycle button (812×79, same as before);
    the corner buttons hide with the HUD and wrap on phones.
  - Verified with: 50/50 tests (5 new: self-fetch flow, opt-in, re-grab, petting, ball impacts),
    16/16 scripted fetches, real-mouse drag / tap / stroke runs, screenshots of every feature,
    analyser levels for the sound, GPU A/B (no change), a clean prod build and console. The
    sound was not listened to.

- **2026-12-22, session 6 (visual fidelity vs the reference photos):**
  - `b4bd6ea`: threshold z-fighting (subframe / sill / door-hole bottom coplanar at y = 0.34),
    step-ladder rails crossing, interior-light mask "inside" = the room (night dots on the
    pediment and corner boards), indoor skylight dimming (dark glazing like `IMG_3781`; found
    that `envMapIntensity` is overridden by `scene.environmentIntensity`).
  - Colours and facade proportions were measured against `IMG_3781` and already match (siding,
    door, brick within a few %); no palette changes.
  - Verified with: a coplanar-triangle scan, telephoto shots, screenshot A/B against `99b2a3a`
    (only intended diffs; doors-open interior unchanged), 45/45 tests, clean build.

- **2026-12-21, sessions 4–5:**
  - `2ae47c3`: the dog in GTAO's pre-pass (it was see-through).
  - `0ef46a2`: interior light mask (night roof glints).
  - `2cdb6c3`: paw sliding, tippy-tap levitation, two-hop step climb.
  - `a01e02d`: fixes and accessibility from a five-way review, including:
    - the fur-bake fallback hang;
    - the per-frame drag-guide GPU buffer;
    - the NaN velocity guard;
    - the settings double-save;
    - key auto-repeat on H/Q;
    - a stale `turnVel` / `poseStep`;
    - an `inert` hidden HUD and `aria-valuetext` on sliders.
  - `99b2a3a`: dead code and hot-path allocations, docs, `npm test`.
  - Verified with:
    - bit-identical dog hashes;
    - frozen-wind screenshot diffs at noise level;
    - 16/16 fetches.

    Interior views are unchanged by the light mask. At night it also removes the old leak
    through the left wall onto the ground beside the shed (intended).
- **2026-12-21, session 3:**
  - `4996070`: leaf cards trimmed to their alpha hull and casters sorted toward the light (High
    shadow pass 1.81 → 0.72 ms).
  - `51b6f80`: lift-in-place ball drag, doors wait for the pup, ball–dog collision.
- **2026-12-21, session 2:**
  - `6d47199`: Safari GPU detection.
  - `3b90677`: half-rate-shadows switch disabled while shadows are off.
  - `1492c98`: no paw snap on stop.
  - `8dcad14`: far-ground fade.
  - `0f15dba`: fur bake in workers and the warm-up fix (ready 1.19 → 0.79 s).
- **2026-12-21, session 1 (audit):**
  - `e14ad24`: no duplicate GTAO shadow pass; interior casters gated on the doors; `aria-pressed`.
  - `3d22076`: half-rate and dusk shadow scheduling, edge-aware half-res GTAO, settings migration.
- **Earlier:**
  - Ball fetch and biomechanical gaits merged (`645aa67` … `e4bd660`).
  - Loading screen, quality settings and optimizations (static merging 1,868 → ~440 draws, fur
    LOD, chunked grass LOD, foliage depth pre-pass, narrow-band marching cubes).
  - `7317d40`: dog rebuilt from the reference photos.
  - `7df7fbb`: visual polish.
  - `d8cbd10`: initial commit.

### Loop 2, session 6/10 (session 36) — 2026-12-29 — door leak fixed, refined stills designed

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`c7c6169334015467ae89f64561c8f65590251e54`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `main.ts`, `environment.ts`, `trees.ts`,
`foliage.ts` or this file whole, and don't `ls /tmp/tj*`. **Reading §1 is enough to start** (§1b–§5 cost
this session half its context; grep them when needed).

**Commits this session:** `e007f00` the door fix, plus this docs commit. Earlier in this loop: `c8decca`, `3f46011`
seasons, `ddb75b2` portraits, `a5c0881` small-screen UI, `db4c8c8` shed acoustics. (`8c1c554`, the dog
movement, is **still not reviewed by the user**.)

**Done:** the dotted sunlit lines on the open left door leaf (sessions 28–35 "Next" lists). They were the ledges of
the recessed panels: three draws the *far* faces into the shadow map, and the ledge sits within the depth bias of that
face. `doorMat` in `shed.ts` now has `shadowSide: THREE.FrontSide`. The same one-liner fits other thin parts that
leak; check the sunlit side for acne.

**Checked:** 125/125 tests, `tsc` and build clean; High preset, before / after pictures from inside and outside at golden
hour and with the doors shut by day; doors shut at golden hour looked at after the change only. No acne seen, no GL
errors. **Not checked:** other presets (smaller shadow maps), night, rain, Christmas.

**Next, in the recommended order:**
1. **Refined stills in photo mode** ("Path-traced stills" in `TODO.md`): design below, nothing written yet.
2. Non-dog parts of the feature ideas: warm doorway glow on the snow, a butterfly / dragonfly on sunny afternoons.
3. AO polish: session 23 in the archive (the baseboard and mat edges still show small dark teeth in close-ups).
4. The user needs to listen to session 35's audio: `M`, Interior view, doors open and shut, rain on. Knobs:
   `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`. Same time: the bark item and thunder (session 24).
5. After the user has reviewed session 20's movement: anything in the dog modules (sheltering inside, whistle, tug,
   breath vapour, snow on his back). When he can walk inside, give the floor its own paw-step sound (`footfall`).

**Design: refined stills (recommended instead of a real path tracer).** Average many frames of the *existing* renderer,
each with a slightly different pixel offset, lens position and sun position. That gives real lens blur, sun shadows that
soften with distance, and clean fur / grass edges, and keeps every shader, weather and season. It does **not** give
bounced light, so don't call it path tracing in the UI. Why not `three-gpu-pathtracer`: the front view has about 2.55 M
visible triangles and about three quarters are drawn by materials with their own shader code (wind, fur, skinning, snow,
rain), all of which would need baking or rewriting. (Counted live; the library itself wasn't tried.)
- **Sampler** (new pure module + tests): fixed N (64–96). Lens and sun: golden-angle discs visited in a permuted order
  (`i * k mod N`, a different `k` coprime to N for each) so that a run cut short still covers the disc. Pixel: R2.
- **Lens:** move the camera by (dx, dy) along its right / up, and keep the focus plane still with
  `projectionMatrix.elements[8] -= dx / focus * elements[0]`, `[9] -= dy / focus * elements[5]`. Pixel offset: add
  `2 * jx / width` and `2 * jy / height` to the same two. Then update `projectionMatrixInverse` (GTAO and sunbeams read
  it). Restore the camera afterwards; `resize()` resets the projection.
- **Matching today's blur slider:** `DofPass` has radius `aperture * 2.5 * 0.012 h` at infinity (capped at `0.012 h`), so
  lens radius ≈ `0.06 * aperture * focus / elements[5]` m. Keep `DofPass` on at about `1.5 / sqrt(N)` of the aperture
  per sample to fill the gaps between lens positions, or large blur shows as separate copies.
- **Sun:** turn `sun.position` about its target within ~0.0047 rad, set `shadowMap.needsUpdate` for each sample, restore.
  In clear weather the shadow `radius` can go down towards 1; leave the wide overcast / rain radius alone.
- **Averaging:** a new composer pass between DOF and bloom in `quality.ts` that adds into one target and hands sum / n
  on, so bloom and tone mapping run on the average. Float target when `EXT_float_blend` and `EXT_color_buffer_float`
  exist (~123 MB at 3840 × 2000), else half float.
- **On screen:** in photo mode while `frozen`, once the view has been still ~250 ms, one sample per frame; stop drawing when
  done. Restart on a change of camera, focus, aperture, size, settings or sun. Still moving while frozen: `camTween`,
  `fovTween`, `timeTween`, the day cycle and the fireflies' fade (wall time).
- **Save photo:** `quality.capture()` is one synchronous frame now. Make it N samples, one per `requestAnimationFrame`, with
  progress on the button and a time budget (~10 s, then use what there is). Meanwhile `renderFrame` must skip
  `quality.render` (as with `xmas.holding`), hold `frozen`, and not resize. Use a snapshot of the camera taken at the start.
- **Check:** the average of N samples against one plain frame for brightness; the pup against a busy background at full
  blur; rain, Christmas, night; Low; that leaving photo mode restores the camera, sun and shadow radius exactly.

**Scratch tooling:** `/tmp/tj36/`: `lib.js` (`__v(pos, target, fov)` view helper), `c.json` (door views) for
`OUT=/tmp/tj36 PORT=96xx LOGS=1 node /tmp/tjnew/run.mjs <url> <steps>`; `/tmp/tj23/grid.py <dir> <out> names…` makes contact
sheets. Audio tools: session 35 in the archive. 5180 was serving.

### Loop 3, session 10/20 (session 50) — 2026-12-29 — paw footing over the sill

**Loop goal (`LOOP.md`):** work through `TODO.md` in any sensible order; commit **and push to
`master`** at the end of each session. No deploys. This loop's starting SHA for rollback:
`3f18a35bb4465f4986d397adb06f2a1622443049`. `LOOP.md` is untracked, leave it.

**Older session logs are in `docs/handoff-archive.md`** (unedited; grep it, don't print it). "Session N"
anywhere in this file means that archive. Also don't print `dogBehavior.ts` (~45k tokens),
`main.ts`, `environment.ts`, `trees.ts`, `dog.ts`, `foliage.ts`, `lighting.ts`, `snowfall.ts`, `interiorLightMask.ts`,
`TODO.md` (grep `- [ ]`) or this file whole, don't grep "bark" in `src`, and don't `ls /tmp/tj*`.
**Reading §1 is enough to start** (§1b–§5 are long; grep them when needed).

**Commits:** started session 10 at `1f94ce0`; `9fc32d7` shed footing, tests and docs, plus this handoff /
TODO commit. Earlier this loop: `6241456` breath, `13cb854` hat fix, `adc34fd` snowy coat, `f0825d5`
whistle, `259e5df` falling petals, `ac6aad6` watching a butterfly, `99851e3` indoor walk geometry,
`8d8ec58` doorway follow camera, `8785438` paw sounds, `4c26506` indoor portraits. No deploy.
(A quota limit interrupted this session partway; nothing was lost.)

**Done: opt-in paw placement, scripted walks only.** `gait.setShedFooting(true)` (`dogGait.ts`) and
`placePawInShed` (`yard.ts`): paws land on tread, sill, planks and mat, both ways STEP_POS ↔ DOOR_MAT.
Nothing in the app calls it. Details in `docs/ball-fetch-and-gaits.md`, Indoor walk geometry.
- A paw commits to its landing spot at `SHED_COMMIT` (0.35) of the swing. Later: the choice flips
  across the riser and the paw snaps (up to 8 m/s). Earlier: bad first strides at 0.45+ m/s.
- **Cross at ~0.3 m/s.** There, planted pads stay within ~1 cm of the surface. At 0.45–0.6 m/s some
  trailing pads lift 1.5–4 cm while still "planted" (leg reach), and one-frame snaps remain.
- The body's height is eased over the sill (was an ~11 mm jump in one frame).

**Checked:** 194/194 tests (5 new: in, out, turning on the mat, off by default, landing spots; crossings
at 120 / 60 / 20 fps × 12 start timings), `npx tsc --noEmit --noUnusedLocals --noUnusedParameters`,
`npm run build` (usual chunk warning). With the option off, bone matrices hash the same as `1f94ce0`
over 9,600 mixed frames (`/tmp/tj50/same.ts <root>`). Numeric probe: `/tmp/tj50/probe.ts` (`FLAT=1` =
lawn control). **Not looked at in a browser**: no pictures of the crossing yet, and toe / fur clipping
at the riser hasn't been judged by eye.

**Found, not fixed (live, older than this loop's work):** standing on the top step facing the *doors*,
his hind paws re-step forever: their rest spots hang off the tread's front, `groundStep` clamps the
landing, and the idle check still sees > 4.5 cm. Reproduce: `/tmp/tj50/off.ts <root>`. The shed
footing avoids it by comparing with the clamped spot; the same one-line fix in the idle branch
would change live movement, so it waits for the review below. How often play gets there is unknown.

**Next recommended unit: look at the crossing in Chrome, then script it.**
- Expose the option on the dog controller for debugging only, drive a 0.3 m/s root STEP_POS → DOOR_MAT
  and back with the doors fully open, and shoot it from the side (cam=interior and Pup). Check toes at
  the riser, belly over the sill, camera handover and paw sounds on the real crossing.
- Then a deliberate enter / leave path for the AI behind its own opt-in: height from `getShedSurface`,
  every leg through `canWalkInShed`, turn on the mat, doors held until he's clear. Leave it off
  in the app until the movement review.
- Independent fallback: close-up AO teeth on mat and baseboard (archive session 23, scratch
  `/tmp/tj23/`, compare denoiser settings in `quality.ts` with controls and GPU cost).

**Still outstanding:**
1. User review of session 20's dog movement (`8c1c554`), and listening to session 35's audio
   (`M`, Interior view, doors open and shut, rain on; knobs `roomWet`, `YARD_WET`, `BIRD_LEVEL`, `RAIN_*`),
   the barks timed with the animation, and thunder (session 24). Don't mark these reviewed.
2. After movement review: using the new geometry for shelter, fetching and door handoff,
   occasional sunny visits; tug, fence sniffing and optionally stalking.
   Keep movement changes in separate commits. Fence runs at z −6.4, x 11.5 are beyond `YARD_BOUNDS`.

**Open from session 42 (snow on his back):** the shake and the build-up weren't judged by eye in motion, nor GPU time measured. How often
ordinary play gets the coat past 0.6 (where he shakes at home) is unknown; if too rarely, lower `COAT_FILL` in `snowCoat.ts`.
