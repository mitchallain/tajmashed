## Open Todos

- [ ] Verify on the real 2016 MacBook Pro (auto-detected preset, frame rate, loading time) and tune presets if needed

## Closed Todos

- [x] We need to focus on the loading experience. When I first navigate to the website, I see a plain white HTML page with black text while the JS loads for 10 seconds
  - Inline-styled splash in `index.html` paints before any JS (~180 ms); staged async boot with progress; `compileAsync` shader warm-up
- [x] We need to add some performance knobs which are stored in browser local storage. I can't even run this on an older laptop (2016 Macbook Pro)
  - Quality panel (Q): Low / Medium / High / Ultra + per-knob overrides, saved in `localStorage`; GPU auto-detection; adaptive resolution; automatic step-down
- [x] We need to optimize the performance without sacrificing visual fidelity
  - Static mesh merging (1,868 → ~440 draw calls), fur shell + mesh LOD, chunked grass LOD, foliage depth pre-pass, narrow-band marching cubes
