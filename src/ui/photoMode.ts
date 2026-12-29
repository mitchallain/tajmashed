import * as THREE from 'three';
import type { QualityManager } from '../quality';

// Photo mode: hides the HUD behind a small toolbar with depth of field (focus follows the pup, or
// tap the scene to focus there), a pause button that freezes the pup / wind / fireflies while the
// camera keeps moving, "Portrait" (G, also from outside photo mode), which freezes the pup mid-stride
// and frames it (again: another angle), and "Save photo", which renders a refined still at up to
// 3840 px and downloads it. While paused, the picture on screen is refined as well once the view
// rests (stillRefiner.ts).

export interface PhotoModeHost {
  quality: QualityManager;
  camera: THREE.PerspectiveCamera;
  /** Pick levels of detail for a frame this many pixels high (the high-resolution capture). */
  prepareCapture(heightPx: number): void;
  /** Current pup focus point (world). */
  getPupPoint(out: THREE.Vector3): THREE.Vector3;
  /** World point under the pointer, or null. */
  pick(clientX: number, clientY: number): THREE.Vector3 | null;
  setFrozen(frozen: boolean): void;
  /** Move the camera to a portrait of the pup (`next`: the next angle); false when nothing is clear. */
  framePup(next: boolean): boolean;
  showToast(message: string): void;
  onEnter(): void;
  onExit(): void;
}

export interface PhotoMode {
  readonly active: boolean;
  /** Paused, so the picture can be refined. */
  readonly paused: boolean;
  /** A photo is being rendered: the scene has to hold still, and nothing else may draw. */
  readonly capturing: boolean;
  /** How far the still on screen is (0..1), or null while the picture is live. */
  setRefined(progress: number | null): void;
  toggle(on?: boolean): void;
  /** Freeze the pup as it is now and frame it; again while frozen, the next angle. */
  portrait(): void;
  /** A tap on the scene while active: focus there. */
  focusAt(clientX: number, clientY: number): void;
  update(): void;
}

function stamp(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function createPhotoMode(host: PhotoModeHost): PhotoMode {
  const bar = document.getElementById('photo-bar') as HTMLElement;
  const btnPhoto = document.getElementById('btn-photo') as HTMLButtonElement;
  const btnPup = document.getElementById('ph-focus-pup') as HTMLButtonElement;
  const btnTap = document.getElementById('ph-focus-tap') as HTMLButtonElement;
  const aperture = document.getElementById('ph-aperture') as HTMLInputElement;
  const btnPortrait = document.getElementById('ph-portrait') as HTMLButtonElement;
  const btnPause = document.getElementById('ph-pause') as HTMLButtonElement;
  const btnSave = document.getElementById('ph-save') as HTMLButtonElement;
  const btnDone = document.getElementById('ph-done') as HTMLButtonElement;
  const flash = document.getElementById('photo-flash') as HTMLElement;

  let active = false;
  let focusMode: 'pup' | 'point' = 'pup';
  let frozen = false;
  /** The pup is framed and hasn't moved since. */
  let framed = false;
  let hintShown = false;
  let capturing = false;
  let refined: number | null = null;
  const focusPoint = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const tmp = new THREE.Vector3();

  const setPressed = (b: HTMLButtonElement, on: boolean): void => {
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  };
  const setFocusMode = (m: 'pup' | 'point'): void => {
    focusMode = m;
    setPressed(btnPup, m === 'pup');
    setPressed(btnTap, m === 'point');
  };
  const setFrozen = (f: boolean): void => {
    frozen = f;
    if (!f) framed = false;
    setPressed(btnPause, f);
    btnPause.textContent = f ? 'Resume' : 'Pause';
    host.setFrozen(f);
  };
  const syncAperture = (): void => {
    aperture.setAttribute('aria-valuetext', `${Math.round(Number(aperture.value) * 100)}% background blur`);
  };

  const api: PhotoMode = {
    get active() {
      return active;
    },
    get paused() {
      return active && frozen;
    },
    get capturing() {
      return capturing;
    },
    setRefined(progress) {
      if (progress === refined) return;
      refined = progress;
      bar.classList.toggle('refining', progress !== null && progress < 1);
      bar.style.setProperty('--refined', String(progress ?? 0));
    },
    toggle(on = !active) {
      if (on === active || capturing) return;
      active = on;
      bar.hidden = !on;
      setPressed(btnPhoto, on);
      if (on) {
        setFocusMode('pup');
        syncAperture();
        host.onEnter();
        btnSave.focus({ preventScroll: true });
      } else {
        if (frozen) setFrozen(false);
        host.quality.setDof(false);
        host.onExit();
        btnPhoto.focus({ preventScroll: true });
      }
    },
    portrait() {
      if (capturing) return;
      api.toggle(true);
      if (!frozen) setFrozen(true);
      setFocusMode('pup');
      if (!host.framePup(framed)) {
        host.showToast("There's no clear view of the pup right now.");
        return;
      }
      framed = true;
      if (!hintShown) host.showToast('Press Portrait (G) again for another angle.');
      hintShown = true;
    },
    focusAt(clientX: number, clientY: number) {
      if (capturing) return;
      const p = host.pick(clientX, clientY);
      if (!p) return;
      focusPoint.copy(p);
      setFocusMode('point');
    },
    update() {
      if (!active) return;
      const cam = host.camera;
      cam.getWorldDirection(fwd);
      const p = focusMode === 'pup' ? host.getPupPoint(tmp) : focusPoint;
      const depth = Math.max(0.15, tmp.copy(p).sub(cam.position).dot(fwd));
      const a = Number(aperture.value);
      host.quality.setDof(a > 0.005, depth, a);
    },
  };

  btnPhoto.addEventListener('click', () => api.toggle());
  btnDone.addEventListener('click', () => api.toggle(false));
  btnPup.addEventListener('click', () => setFocusMode('pup'));
  btnTap.addEventListener('click', () => {
    // Focus stays where it is until the next tap on the scene
    if (focusMode === 'pup') host.getPupPoint(focusPoint);
    setFocusMode('point');
    host.showToast('Tap anywhere in the scene to focus there.');
  });
  aperture.addEventListener('input', syncAperture);
  btnPortrait.addEventListener('click', () => api.portrait());
  btnPause.addEventListener('click', () => {
    if (!capturing) setFrozen(!frozen);
  });
  btnSave.addEventListener('click', async () => {
    if (btnSave.disabled) return;
    btnSave.disabled = true;
    btnSave.style.minWidth = `${btnSave.offsetWidth}px`;
    btnSave.textContent = 'Saving…';
    try {
      api.update();
      api.setRefined(null);
      capturing = true;
      bar.classList.add('capturing');
      const shot = await host.quality
        .capture({
          beforeRender: (h) => host.prepareCapture(h),
          onProgress: (share) => {
            btnSave.textContent = `Saving ${Math.round(share * 100)}%`;
          },
        })
        .finally(() => {
          capturing = false;
          bar.classList.remove('capturing');
        });
      btnSave.textContent = 'Saving…';
      const blob = await shot.blob;
      if (!blob) throw new Error('the browser could not encode the image');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `taj-ma-shed-${stamp()}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      flash.classList.remove('go');
      void flash.offsetWidth;
      flash.classList.add('go');
      host.showToast(`Saved a ${shot.width} × ${shot.height} photo.`);
    } catch (err) {
      console.error(err);
      host.showToast(`Couldn't save the photo (${err instanceof Error ? err.message : String(err)}).`);
    } finally {
      btnSave.disabled = false;
      btnSave.textContent = 'Save photo';
      btnSave.style.minWidth = '';
    }
  });

  return api;
}
