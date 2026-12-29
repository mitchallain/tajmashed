// HUD layout. In a roomy window every control group is on screen: the scene toggles in the top
// corner, camera / time / shed in the bottom bar. In a small one (phones, tablets, short windows)
// the bottom bar becomes a dock that shows one group at a time behind tabs, and the scene toggles
// move into it. The `compact` class on #app switches the styles, so the breakpoint lives only here.

const COMPACT_QUERY = '(max-width: 1080px), (max-height: 520px)';

export function createHud(app: HTMLElement): void {
  const query = window.matchMedia(COMPACT_QUERY);
  const corner = document.getElementById('hud-corner') as HTMLElement;
  const panel = document.getElementById('hud-panel') as HTMLElement;
  const sceneGroup = document.getElementById('grp-scene') as HTMLElement;
  const shedGroup = document.getElementById('grp-shed') as HTMLElement;
  const tabs = [...panel.querySelectorAll<HTMLButtonElement>('.dock-tab')];

  /** The open group's id; null while the dock is folded down to its tabs. */
  let open: string | null = 'grp-view';
  const showGroup = (id: string | null): void => {
    open = id;
    panel.classList.toggle('folded', id === null);
    for (const tab of tabs) {
      const groupId = tab.getAttribute('aria-controls') as string;
      const on = groupId === id;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-expanded', String(on));
      document.getElementById(groupId)?.classList.toggle('open', on);
    }
  };
  for (const tab of tabs) {
    // (the open tab folds the dock away, for a clearer view)
    tab.addEventListener('click', () => {
      const id = tab.getAttribute('aria-controls');
      showGroup(id === open ? null : id);
    });
  }
  showGroup(open);

  const layout = (): void => {
    app.classList.toggle('compact', query.matches);
    if (query.matches) panel.insertBefore(sceneGroup, shedGroup);
    else corner.prepend(sceneGroup);
  };
  query.addEventListener('change', layout);
  layout();

  // Toasts and the Quality panel keep clear of the dock, whatever its height
  new ResizeObserver(() => {
    app.style.setProperty('--dock-h', `${panel.offsetHeight}px`);
  }).observe(panel);

  if (window.matchMedia('(pointer: coarse)').matches) {
    for (const hint of document.querySelectorAll<HTMLElement>('.hud-title .hint, .attract-caption .ac-hint')) {
      hint.textContent = (hint.textContent ?? '').replace(/^Click/, 'Tap').replace('Move the mouse or tap', 'Tap');
    }
  }
}
