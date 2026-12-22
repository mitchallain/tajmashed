// Drives the loading screen that index.html paints before any JavaScript runs.

export interface Loader {
  /** Report progress (0 – 1) with a short status line, then let the browser paint it. */
  step: (progress: number, label: string) => Promise<void>;
  /** Light the windows, then fade the loader out over the live scene. */
  finish: () => Promise<void>;
  /** Replace the status line with an error explanation. */
  fail: (message: string) => void;
}

/**
 * Resolve after the browser has had a chance to paint. rAF fires right before a paint, and the
 * macrotask queued from it runs after that paint. The timeout keeps startup moving if rAF stalls.
 */
export function nextPaint(): Promise<void> {
  // Hidden tabs throttle timers to ~1/s and never paint: don't wait at all
  if (document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    requestAnimationFrame(() => setTimeout(finish, 0));
    setTimeout(finish, 120);
  });
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createLoader(): Loader {
  const root = document.getElementById('loader');
  const fill = document.getElementById('loader-fill');
  const label = document.getElementById('loader-label');
  const pct = document.getElementById('loader-pct');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  let current = 0;

  const render = (p: number, text?: string) => {
    current = Math.max(current, Math.min(1, p));
    if (fill) fill.style.transform = `translateY(${((1 - Math.max(0.02, current)) * 100).toFixed(1)}%)`;
    if (pct) pct.textContent = `${Math.round(current * 100)}%`;
    if (text !== undefined && label) label.textContent = text;
    root?.setAttribute('aria-valuenow', String(Math.round(current * 100)));
    root?.setAttribute('aria-valuetext', `${label?.textContent ?? ''} ${Math.round(current * 100)}%`);
  };

  return {
    async step(progress, text) {
      // Stage marks show up in the DevTools Performance panel (and help profile startup)
      performance.mark(`tj:${text}`);
      render(progress, text);
      await nextPaint();
    },
    async finish() {
      performance.mark('tj:ready');
      render(1, 'Ready');
      root?.classList.add('lit');
      await wait(reducedMotion ? 0 : 380);
      root?.classList.add('done');
      document.getElementById('app')?.classList.remove('booting');
      // Remove from the DOM once faded so it can't intercept anything
      setTimeout(() => root?.remove(), 900);
    },
    fail(message) {
      root?.classList.add('failed');
      root?.removeAttribute('role');
      label?.setAttribute('role', 'alert');
      if (label) label.textContent = message;
      if (pct) pct.textContent = '';
    },
  };
}
