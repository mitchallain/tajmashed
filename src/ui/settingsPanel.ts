import {
  PRESET_ORDER,
  matchPreset,
  settingsFromPreset,
  type QualityPresetId,
  type QualitySettings,
} from '../settings';

export interface SettingsPanelOptions {
  panel: HTMLElement;
  button: HTMLButtonElement;
  initial: QualitySettings;
  recommended: QualityPresetId;
  gpuName: string;
  onChange: (settings: QualitySettings) => void;
  onReset: () => void;
}

export interface SettingsPanel {
  /** Reflect settings changed elsewhere (auto-downgrade, reset). */
  update: (settings: QualitySettings) => void;
  toggle: (open?: boolean) => void;
}

const PRESET_LABEL: Record<QualityPresetId, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra',
};

type Choice<T> = { value: T; label: string };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function createSettingsPanel(opts: SettingsPanelOptions): SettingsPanel {
  const { panel, button } = opts;
  let settings: QualitySettings = { ...opts.initial };
  const syncers: Array<() => void> = [];

  const commit = (patch: Partial<QualitySettings>) => {
    settings = { ...settings, ...patch };
    settings.preset = matchPreset(settings);
    sync();
    opts.onChange({ ...settings });
  };
  const sync = () => syncers.forEach((fn) => fn());

  // ---- Header ----
  const header = el('div', 'qp-header');
  const title = el('h2', 'qp-title', 'Quality');
  const presetNote = el('span', 'qp-note');
  const close = el('button', 'qp-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', () => {
    setOpen(false);
    button.focus();
  });
  header.append(title, presetNote, close);
  panel.append(header);

  // ---- Presets ----
  const presetRow = el('div', 'qp-presets');
  presetRow.setAttribute('role', 'group');
  presetRow.setAttribute('aria-label', 'Quality preset');
  for (const id of PRESET_ORDER) {
    const b = el('button', 'pill-btn qp-preset', PRESET_LABEL[id]);
    b.type = 'button';
    b.addEventListener('click', () => {
      settings = settingsFromPreset(id, settings.showStats);
      sync();
      opts.onChange({ ...settings });
    });
    syncers.push(() => {
      b.classList.toggle('active', settings.preset === id);
      b.setAttribute('aria-pressed', String(settings.preset === id));
    });
    presetRow.append(b);
  }
  panel.append(presetRow);
  syncers.push(() => {
    presetNote.textContent =
      settings.preset === 'custom'
        ? 'Custom'
        : settings.preset === opts.recommended
          ? 'Recommended for this device'
          : '';
  });

  const list = el('div', 'qp-list');
  panel.append(list);

  let nextId = 0;
  /**
   * A labelled row. With `control` the label is a <label> for it (clicking the text works the
   * control) and the hint becomes its accessible description.
   */
  const row = (labelText: string, hint?: string, control?: HTMLElement) => {
    const r = el('div', 'qp-row');
    const lab = el(control ? 'label' : 'div', 'qp-label');
    lab.append(el('span', undefined, labelText));
    const id = `qp-${nextId++}`;
    if (control) {
      control.id = id;
      (lab as HTMLLabelElement).htmlFor = id;
    }
    if (hint) {
      const h = el('small', 'qp-hint', hint);
      h.id = `${id}-hint`;
      lab.append(h);
      control?.setAttribute('aria-describedby', h.id);
    }
    r.append(lab);
    list.append(r);
    return r;
  };

  function segmented<T extends string | number>(
    labelText: string,
    choices: Choice<T>[],
    get: () => T,
    set: (v: T) => void,
    hint?: string
  ) {
    const r = row(labelText, hint);
    const group = el('div', 'qp-seg');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', labelText);
    const hintEl = r.querySelector('.qp-hint');
    if (hintEl) group.setAttribute('aria-describedby', hintEl.id);
    for (const c of choices) {
      const b = el('button', 'qp-seg-btn', c.label);
      b.type = 'button';
      b.addEventListener('click', () => set(c.value));
      syncers.push(() => {
        const on = get() === c.value;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      group.append(b);
    }
    r.append(group);
  }

  function toggle(
    labelText: string,
    get: () => boolean,
    set: (v: boolean) => void,
    hint?: string,
    /** Greys the switch out when it has no effect (the stored value is kept). */
    enabled?: () => boolean
  ) {
    const input = el('input', 'qp-switch');
    const r = row(labelText, hint, input);
    input.type = 'checkbox';
    input.setAttribute('role', 'switch');
    input.setAttribute('aria-label', labelText);
    input.addEventListener('change', () => set(input.checked));
    syncers.push(() => {
      input.checked = get();
      const on = enabled ? enabled() : true;
      input.disabled = !on;
      r.classList.toggle('qp-row-disabled', !on);
    });
    r.append(input);
  }

  function slider(
    labelText: string,
    min: number,
    max: number,
    step: number,
    get: () => number,
    set: (v: number) => void,
    format: (v: number) => string,
    hint?: string
  ) {
    const input = el('input');
    const r = row(labelText, hint, input);
    const wrap = el('div', 'qp-slider');
    input.className = 'range';
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.setAttribute('aria-label', labelText);
    const out = el('output', 'qp-value');
    input.addEventListener('input', () => {
      const text = format(Number(input.value));
      out.textContent = text;
      input.setAttribute('aria-valuetext', text);
    });
    input.addEventListener('change', () => set(Number(input.value)));
    syncers.push(() => {
      input.value = String(get());
      const text = format(get());
      out.textContent = text;
      input.setAttribute('aria-valuetext', text);
    });
    wrap.append(input, out);
    r.append(wrap);
  }

  const dpr = window.devicePixelRatio || 1;
  segmented(
    'Resolution',
    [
      { value: 1, label: '1×' },
      { value: 1.5, label: '1.5×' },
      { value: 2, label: '2×' },
    ],
    () => settings.maxPixelRatio,
    (v) => commit({ maxPixelRatio: v }),
    dpr > 1 ? `Screen is ${Math.round(dpr * 100) / 100}×` : 'Screen is 1×'
  );
  toggle(
    'Adaptive resolution',
    () => settings.adaptiveResolution,
    (v) => commit({ adaptiveResolution: v }),
    'Lowers resolution when the frame rate drops'
  );
  segmented(
    'Anti-aliasing',
    [
      { value: 0, label: 'Off' },
      { value: 2, label: '2×' },
      { value: 4, label: '4×' },
    ],
    () => settings.antialias,
    (v) => commit({ antialias: v as QualitySettings['antialias'] })
  );
  segmented(
    'Ambient occlusion',
    [
      { value: 'off', label: 'Off' },
      { value: 'half', label: 'Half' },
      { value: 'full', label: 'Full' },
    ],
    () => settings.ambientOcclusion,
    (v) => commit({ ambientOcclusion: v as QualitySettings['ambientOcclusion'] })
  );
  segmented(
    'Shadows',
    [
      { value: 'off', label: 'Off' },
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Med' },
      { value: 'high', label: 'High' },
    ],
    () => settings.shadows,
    (v) => commit({ shadows: v as QualitySettings['shadows'] })
  );
  toggle(
    'Half-rate shadows',
    () => settings.shadowHalfRate,
    (v) => commit({ shadowHalfRate: v }),
    'Updates sun shadows every other frame',
    () => settings.shadows !== 'off'
  );
  toggle(
    'Sunbeams',
    () => settings.lightShafts,
    (v) => commit({ lightShafts: v }),
    'Light shafts in the dusty air inside the shed',
    () => settings.shadows !== 'off'
  );
  toggle(
    'Reflections',
    () => settings.reflections,
    (v) => commit({ reflections: v }),
    'The yard in the shed windows; the room in its floor and hardware'
  );
  toggle('Bloom', () => settings.bloom, (v) => commit({ bloom: v }), 'Glow around lights at dusk and night');
  slider(
    'Grass density',
    0.25,
    1,
    0.05,
    () => settings.grassDensity,
    (v) => commit({ grassDensity: v }),
    (v) => `${Math.round(v * 100)}%`
  );
  slider(
    'Fur detail',
    8,
    28,
    1,
    () => settings.furShells,
    (v) => commit({ furShells: Math.round(v) }),
    (v) => `${Math.round(v)} layers`,
    'Matters most in the Pup view'
  );
  toggle('Show frame rate', () => settings.showStats, (v) => commit({ showStats: v }));

  // ---- Footer ----
  const footer = el('div', 'qp-footer');
  const gpu = el('p', 'qp-gpu');
  gpu.textContent = opts.gpuName ? `Graphics: ${opts.gpuName.replace(/^ANGLE \((.*)\)$/, '$1')}` : '';
  gpu.title = opts.gpuName;
  const reset = el('button', 'pill-btn qp-reset', `Reset to ${PRESET_LABEL[opts.recommended]}`);
  reset.type = 'button';
  reset.addEventListener('click', () => opts.onReset());
  footer.append(gpu, reset);
  panel.append(footer);

  sync();

  let open = false;
  const setOpen = (v: boolean) => {
    open = v;
    panel.hidden = !v;
    button.setAttribute('aria-expanded', String(v));
    button.classList.toggle('active', v);
  };
  button.addEventListener('click', () => setOpen(!open));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) {
      setOpen(false);
      button.focus();
    }
  });
  // Clicking the 3D view closes the panel
  document.getElementById('scene-canvas')?.addEventListener('pointerdown', () => {
    if (open) setOpen(false);
  });

  return {
    update(next) {
      settings = { ...next };
      sync();
    },
    toggle(v) {
      setOpen(v ?? !open);
    },
  };
}
