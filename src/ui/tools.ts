import { isLassoPaper, LASSO_LABELS, LASSO_PAPER, lassoPaperItem, roughenLoop, type LassoLook } from '../model/mixed-media';
import type { BoilSetting, BoilType, BrushId, Inside, InsideBlend } from '../model/types';
import { PAPER_LABELS, PAPER_TYPES, paperTile } from '../render/paper';
import { DEFAULT_INSIDE, INSIDE_BLENDS, validInside } from '../model/merge';
import { BOIL_LABELS, BOIL_TYPES, MAX_STRENGTH } from '../render/shaders';
import { IDENTITY, type FillItem, type StrokeItem } from '../model/types';
import { drawItem, type AssetCache } from '../render/brushes';
import { ICONS } from './icons';
import { alphaFactor, sizeFactor, type PressureCurve } from '../model/pressure';
import { curveEditor, type CurveHost } from './pressure-ui';
import { contrast, cssVar } from './theme';

export type ToolId = BrushId | 'eraser' | 'fill' | 'lasso' | 'eyedropper' | 'shape' | 'select';
export type ShapeKind = 'line' | 'rect' | 'ellipse';
/** pSize / pOpacity: how much pen pressure changes the size / opacity, 0 (off) to 100. */
/** `merge`: new strokes join overlapping ones of the same look. `inside`: torn two-tone only. */
export interface BrushSettings { size: number; opacity: number; boil: BoilSetting; pSize: number; pOpacity: number; merge: boolean; inside?: Inside }
/** 'fill': the fill bucket's and lasso's own boil. */
export type SettingsKey = BrushId | 'eraser' | 'fill';
export type AllSettings = Record<SettingsKey, BrushSettings>;

/** Everyday drawing brushes, then the paper, print, paint and found-object ones. */
export const DRAWING_BRUSHES: BrushId[] = ['pencil', 'pen', 'marker', 'crayon', 'spray', 'pixel'];
export const MIXED_BRUSHES: BrushId[] = [
  'halftone', 'riso', 'photocopy', 'linocut', 'gouache', 'watercolor', 'charcoal', 'glitter', 'tape', 'fold', 'stitch', 'staple', 'coffee', 'torn', 'torn2', 'masking', 'bloom',
];
export const BRUSHES: BrushId[] = [...DRAWING_BRUSHES, ...MIXED_BRUSHES];
export type BrushGroup = 'drawing' | 'mixed';
export const BRUSH_GROUP_LABELS: Record<BrushGroup, string> = { drawing: 'Drawing', mixed: 'Mixed media' };
export const groupOf = (b: BrushId): BrushGroup => (DRAWING_BRUSHES.includes(b) ? 'drawing' : 'mixed');
export const brushesIn = (g: BrushGroup): BrushId[] => (g === 'drawing' ? DRAWING_BRUSHES : MIXED_BRUSHES);
/** A saved brush of a group, or the group's first-choice brush when it's missing or from the other group. Pure. */
export function rememberedBrush(v: unknown, g: BrushGroup): BrushId {
  return brushesIn(g).includes(v as BrushId) ? (v as BrushId) : g === 'drawing' ? 'pen' : 'halftone';
}
/** Brushes that place one thing (pen pressure would do nothing). */
export const NO_PRESSURE_BRUSHES: BrushId[] = ['tape', 'stitch', 'staple', 'coffee', 'fold', 'gouache', 'torn', 'torn2', 'masking'];
/** What the rail shows: one slot for all brushes (it wears the current brush), then the other tools. */
export type RailSlot = 'brush' | 'eraser' | 'fill' | 'lasso' | 'eyedropper' | 'shape';
export const RAIL_SLOTS: RailSlot[] = ['brush', 'eraser', 'fill', 'lasso', 'eyedropper', 'shape'];
export { BOIL_LABELS, BOIL_TYPES, MAX_STRENGTH };
export const SETTINGS_KEY = 'boilpaint.brushes.v1';
export const MIN_SIZE = 1;
export const MAX_SIZE = 200;
const SLIDER_STEPS = 1000;

const LABELS: Record<ToolId, string> = {
  pencil: 'Pencil', pen: 'Pen', marker: 'Marker', crayon: 'Crayon', spray: 'Spray', pixel: 'Pixel', halftone: 'Halftone', tape: 'Tape',
  fold: 'Fold line', riso: 'Risograph', linocut: 'Linocut', photocopy: 'Photocopy', gouache: 'Gouache', watercolor: 'Watercolor',
  charcoal: 'Charcoal', glitter: 'Glitter', stitch: 'Stitch', staple: 'Staple', coffee: 'Coffee ring',
  torn: 'Torn outline', torn2: 'Torn two-tone', masking: 'Masking tape', bloom: 'Wet watercolor',
  eraser: 'Eraser', fill: 'Fill', lasso: 'Lasso', eyedropper: 'Eyedropper', shape: 'Shapes', select: 'Select',
};

export { DEFAULT_INSIDE, INSIDE_BLENDS, validInside };
/** Open panels that show the second color (a two-tone brush's inside swatches) listen for this on window. */
export const SECOND_COLOR_EVENT = 'bp-second-color';

export const DEFAULT_SETTINGS: AllSettings = {
  pencil: { size: 4, opacity: 1, boil: { type: 'boil', strength: 50 }, pSize: 60, pOpacity: 40, merge: false },
  pen: { size: 6, opacity: 1, boil: { type: 'boil', strength: 50 }, pSize: 60, pOpacity: 0, merge: false },
  marker: { size: 24, opacity: 0.6, boil: { type: 'boil', strength: 30 }, pSize: 0, pOpacity: 0, merge: false },
  crayon: { size: 16, opacity: 1, boil: { type: 'boil', strength: 50 }, pSize: 40, pOpacity: 30, merge: false },
  spray: { size: 40, opacity: 1, boil: { type: 'sparkle', strength: 50 }, pSize: 0, pOpacity: 0, merge: false },
  pixel: { size: 8, opacity: 1, boil: { type: 'boil', strength: 40 }, pSize: 0, pOpacity: 0, merge: false },
  halftone: { size: 40, opacity: 1, boil: { type: 'boil', strength: 30 }, pSize: 50, pOpacity: 0, merge: false },
  tape: { size: 36, opacity: 0.8, boil: { type: 'shake', strength: 30 }, pSize: 0, pOpacity: 0, merge: false },
  fold: { size: 16, opacity: 1, boil: { type: 'boil', strength: 20 }, pSize: 0, pOpacity: 0, merge: false },
  riso: { size: 30, opacity: 1, boil: { type: 'boil', strength: 40 }, pSize: 50, pOpacity: 0, merge: false },
  linocut: { size: 28, opacity: 1, boil: { type: 'boil', strength: 40 }, pSize: 50, pOpacity: 0, merge: false },
  photocopy: { size: 14, opacity: 1, boil: { type: 'scratch', strength: 50 }, pSize: 50, pOpacity: 0, merge: false },
  gouache: { size: 32, opacity: 1, boil: { type: 'boil', strength: 30 }, pSize: 0, pOpacity: 0, merge: false },
  watercolor: { size: 40, opacity: 0.8, boil: { type: 'boil', strength: 30 }, pSize: 40, pOpacity: 30, merge: false },
  charcoal: { size: 18, opacity: 1, boil: { type: 'chalk', strength: 50 }, pSize: 40, pOpacity: 40, merge: false },
  glitter: { size: 30, opacity: 1, boil: { type: 'sparkle', strength: 60 }, pSize: 30, pOpacity: 0, merge: false },
  stitch: { size: 8, opacity: 1, boil: { type: 'wiggle', strength: 30 }, pSize: 0, pOpacity: 0, merge: false },
  staple: { size: 30, opacity: 1, boil: { type: 'shake', strength: 20 }, pSize: 0, pOpacity: 0, merge: false },
  coffee: { size: 120, opacity: 1, boil: { type: 'boil', strength: 20 }, pSize: 0, pOpacity: 0, merge: false },
  torn: { size: 40, opacity: 1, boil: { type: 'boil', strength: 30 }, pSize: 0, pOpacity: 0, merge: false },
  torn2: { size: 40, opacity: 1, boil: { type: 'boil', strength: 30 }, pSize: 0, pOpacity: 0, merge: false, inside: { ...DEFAULT_INSIDE } },
  masking: { size: 36, opacity: 1, boil: { type: 'none', strength: 0 }, pSize: 0, pOpacity: 0, merge: false },
  bloom: { size: 44, opacity: 0.8, boil: { type: 'boil', strength: 30 }, pSize: 40, pOpacity: 30, merge: false },
  eraser: { size: 30, opacity: 1, boil: { type: 'none', strength: 0 }, pSize: 0, pOpacity: 0, merge: false },
  // a big shape's edge needs a wider wobble than a line to show it boils
  fill: { size: 1, opacity: 1, boil: { type: 'boil', strength: 150 }, pSize: 0, pOpacity: 0, merge: false },
};

export const isBrush = (t: ToolId): t is BrushId => (BRUSHES as string[]).includes(t);

/** Whose settings a tool uses: its own brush, the brush shapes are drawn with, the fills' own, a torn lasso look's brush. Pure. */
export function settingsKeyFor(t: ToolId, lastBrush: BrushId, look: LassoLook): SettingsKey | null {
  if (t === 'eraser') return 'eraser';
  if (isBrush(t)) return t;
  if (t === 'shape') return lastBrush;
  if (t === 'fill') return 'fill';
  if (t === 'lasso') return isLassoPaper(look) ? LASSO_PAPER[look] : 'fill';
  return null;
}
export const toolLabel = (t: ToolId) => LABELS[t];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clampSize = (s: number) => clamp(Math.round(Number.isFinite(s) ? s : MIN_SIZE), MIN_SIZE, MAX_SIZE);

/** Slider position (0..1000) -> size, quadratic so the small sizes get most of the travel. */
export function sliderToSize(v: number): number {
  const t = clamp(v, 0, SLIDER_STEPS) / SLIDER_STEPS;
  return clampSize(MIN_SIZE + (MAX_SIZE - MIN_SIZE) * t * t);
}
export function sizeToSlider(size: number): number {
  return Math.round(Math.sqrt((clampSize(size) - MIN_SIZE) / (MAX_SIZE - MIN_SIZE)) * SLIDER_STEPS);
}

function validBoil(b: unknown, fallback: BoilSetting): BoilSetting {
  const o = b as Partial<BoilSetting> | undefined;
  if (!o || !BOIL_TYPES.includes(o.type as BoilType) || typeof o.strength !== 'number') return { ...fallback };
  return { type: o.type as BoilType, strength: clamp(Math.round(o.strength), 0, MAX_STRENGTH) };
}

/** Load per-brush settings, falling back to defaults for anything missing or malformed. */
export function loadSettings(storage: Pick<Storage, 'getItem'> | null = safeStorage()): AllSettings {
  let saved: Record<string, Partial<BrushSettings>> = {};
  try { saved = JSON.parse(storage?.getItem(SETTINGS_KEY) ?? '{}') ?? {}; } catch { saved = {}; }
  const out = {} as AllSettings;
  for (const key of Object.keys(DEFAULT_SETTINGS) as SettingsKey[]) out[key] = validSettings(saved[key], DEFAULT_SETTINGS[key]);
  return out;
}

/** One brush's settings, each value checked, falling back to `d` (that brush's defaults). Pure. */
export function validSettings(raw: unknown, d: BrushSettings): BrushSettings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<BrushSettings>;
  const out: BrushSettings = {
    size: typeof s.size === 'number' ? clampSize(s.size) : d.size,
    opacity: typeof s.opacity === 'number' ? clamp(s.opacity, 0.01, 1) : d.opacity,
    boil: validBoil(s.boil, d.boil),
    pSize: typeof s.pSize === 'number' ? clamp(Math.round(s.pSize), 0, 100) : d.pSize,
    pOpacity: typeof s.pOpacity === 'number' ? clamp(Math.round(s.pOpacity), 0, 100) : d.pOpacity,
    merge: s.merge === true,
  };
  if (d.inside) out.inside = s.inside ? validInside(s.inside) : { ...d.inside };
  return out;
}

export function saveSettings(s: AllSettings, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try { storage?.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* quota or private mode: settings just don't persist */ }
}

export function safeStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

// ---------- DOM ----------

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function iconButton(icon: keyof typeof ICONS, label: string, cls = 'bp-btn'): HTMLButtonElement {
  const b = el('button', cls);
  b.type = 'button';
  b.innerHTML = ICONS[icon];
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
}

/** The tool rail. Tapping a slot selects it; tapping the active slot opens its settings (onPick decides). */
export function buildRail(onPick: (slot: RailSlot, btn: HTMLElement) => void): {
  root: HTMLElement; tools: HTMLElement; setActive(t: ToolId, brush: BrushId): void;
} {
  const root = el('nav', 'bp-rail');
  const tools = el('div', 'bp-rail-tools');
  root.appendChild(tools);
  const buttons = new Map<RailSlot, HTMLButtonElement>();
  for (const slot of RAIL_SLOTS) {
    const b = iconButton(slot === 'brush' ? 'pen' : slot, slot === 'brush' ? 'Brushes' : LABELS[slot], 'bp-tool');
    b.dataset.tool = slot;
    b.addEventListener('click', () => onPick(slot, b));
    if (slot === 'eraser') tools.appendChild(el('div', 'bp-rail-gap'));
    buttons.set(slot, b);
    tools.appendChild(b);
  }
  let shown: BrushId = 'pen';
  return {
    root,
    tools,
    setActive(t, brush) {
      const brushBtn = buttons.get('brush')!;
      if (brush !== shown) {
        shown = brush;
        brushBtn.innerHTML = ICONS[brush];
      }
      brushBtn.title = `${LABELS[brush]} (tap again for all brushes)`;
      brushBtn.setAttribute('aria-label', `${LABELS[brush]}, brushes`);
      brushBtn.dataset.brush = brush;
      for (const [slot, b] of buttons) b.classList.toggle('active', slot === 'brush' ? isBrush(t) : slot === t);
    },
  };
}

function slider(label: string, min: number, max: number, value: number, onInput: (v: number) => void): { row: HTMLElement; input: HTMLInputElement; out: HTMLElement } {
  const row = el('label', 'bp-row');
  row.appendChild(el('span', 'bp-row-label', label));
  const input = el('input', 'bp-range');
  input.type = 'range';
  input.min = String(min); input.max = String(max); input.value = String(value);
  input.addEventListener('input', () => onInput(+input.value));
  row.appendChild(input);
  const out = el('span', 'bp-row-value');
  row.appendChild(out);
  return { row, input, out };
}

export function chips<T extends string>(options: T[], labels: Record<T, string>, value: T, onPick: (v: T) => void): HTMLElement {
  const wrap = el('div', 'bp-chips');
  const all: HTMLButtonElement[] = [];
  for (const o of options) {
    const c = el('button', 'bp-chip', labels[o]);
    c.type = 'button';
    c.classList.toggle('on', o === value);
    c.addEventListener('click', () => { all.forEach((x) => x.classList.toggle('on', x === c)); onPick(o); });
    all.push(c);
    wrap.appendChild(c);
  }
  return wrap;
}

const NO_ASSETS: AssetCache = { get: () => undefined };

/** A small still (unboiled) sample squiggle of the brush, drawn with the real brush code (W×H CSS px). */
export function preview(brush: BrushId | 'eraser', s: BrushSettings, color: string, curve?: () => PressureCurve, W = 232, H = 56, color2?: string): HTMLCanvasElement {
  const dpr = window.devicePixelRatio || 1;
  const c = el('canvas', 'bp-preview');
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  const draw = () => {
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    const size = Math.min(s.size, H - 12);
    const pts: number[] = [];
    for (let i = 0; i <= 40; i++) pts.push(24 + (i / 40) * (W - 48), H / 2 + Math.sin(i / 40 * Math.PI * 2) * Math.max(2, (H - size) / 2 - 4));
    const item: StrokeItem = {
      id: 'preview', kind: 'stroke', brush: brush === 'eraser' ? 'pen' : brush, color: brush === 'eraser' ? '#c9ccd6' : color,
      size, opacity: s.opacity, points: pts, boil: s.boil, seed: 7, transform: [dpr, 0, 0, dpr, 0, 0],
    };
    if (brush === 'torn2') { item.inside = s.inside; if (color2) item.color2 = color2; }
    if (curve && brush !== 'eraser') {
      // a light-heavy-light press along the sample, so pressure settings show
      const press = Array.from({ length: pts.length / 2 }, (_, i) => 0.08 + 0.92 * Math.sin((i / (pts.length / 2 - 1)) * Math.PI));
      if (s.pSize > 0) item.w = press.map((v) => sizeFactor(curve(), v, s.pSize));
      if (s.pOpacity > 0) item.a = press.map((v) => alphaFactor(curve(), v, s.pOpacity));
    }
    drawItem(g as unknown as OffscreenCanvasRenderingContext2D, item, NO_ASSETS);
  };
  draw();
  (c as HTMLCanvasElement & { redraw?: () => void }).redraw = draw;
  return c;
}

/** Remembers the last key it saw, so callers redraw only when something changed. */
export class RepaintGate {
  private last: string | null = null;
  changed(key: string): boolean { if (key === this.last) return false; this.last = key; return true; }
  reset(): void { this.last = null; }
}

/** The color a brush sample is drawn in: the current color, or the ink when that would vanish on the tile. */
export function sampleColor(color: string, tileBg: string, ink: string): string {
  return contrast(color, tileBg) < 1.2 ? ink : color;
}

/** A brush picker tile: the brush's sample stroke first, its name small underneath (or only as a tooltip). */
export function brushTile(b: BrushId, s: BrushSettings, color: string,
  opts: { curve?: () => PressureCurve; w: number; h: number; name: boolean }): HTMLButtonElement {
  const t = el('button', 'bp-btile');
  t.type = 'button';
  t.dataset.brush = b;
  t.title = LABELS[b];
  t.setAttribute('aria-label', LABELS[b]);
  const ink = sampleColor(color, cssVar('--bp-panel', '#ffffff'), cssVar('--bp-ink', '#3c2e5c'));
  t.appendChild(preview(b, s, ink, opts.curve, opts.w, opts.h));
  if (opts.name) t.appendChild(el('span', 'bp-btile-name', LABELS[b]));
  return t;
}

/** A wobbly blob loop filling most of a W×H box (CSS px times k). */
function blob(W: number, H: number, k: number): number[] {
  const pts: number[] = [];
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2, r = 1 + 0.12 * Math.sin(a * 3 + 1) + 0.06 * Math.cos(a * 5);
    pts.push((W / 2 + Math.cos(a) * (W / 2 - 10) * r * 0.92) * k, (H / 2 + Math.sin(a) * (H / 2 - 6) * r * 0.8) * k);
  }
  return pts;
}

/** A small still sample of a lasso look: a blob drawn with the real fill, effect or torn paper code (W×H CSS px). */
export function lassoPreview(look: LassoLook, all: AllSettings, color: string, color2: string, ink: string, W = 120, H = 34): HTMLCanvasElement {
  const dpr = window.devicePixelRatio || 1;
  const c = el('canvas', 'bp-preview');
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  const g = c.getContext('2d')! as unknown as OffscreenCanvasRenderingContext2D;
  const loop = blob(W, H, dpr);
  if (look === 'raise' || look === 'press' || look === 'crumple') {
    // something on the page for the effect to act on
    const zig: number[] = [];
    for (let i = 0; i <= 12; i++) zig.push((14 + (i / 12) * (W - 28)) * dpr, (H / 2 + (i % 2 ? -1 : 1) * (H / 2 - 9)) * dpr);
    drawItem(g, { id: 'z', kind: 'stroke', brush: 'pen', color: ink, size: 2.5 * dpr, opacity: 1, points: zig, boil: { type: 'none', strength: 0 }, seed: 1, transform: IDENTITY }, NO_ASSETS);
  }
  if (isLassoPaper(look)) {
    const st = all[LASSO_PAPER[look]];
    const it = lassoPaperItem({ id: 'lp-' + look, look, loop, color, color2, seed: 7, settings: { ...st, size: Math.min(st.size, 26) * dpr } });
    drawItem(g, it, NO_ASSETS);
    return c;
  }
  const mask = new OffscreenCanvas(c.width, c.height);
  const mg = mask.getContext('2d')!;
  const pts = look === 'torn' || look === 'collage' ? roughenLoop(loop, 2 * dpr, 7) : loop;
  mg.beginPath();
  mg.moveTo(pts[0], pts[1]);
  for (let i = 2; i + 1 < pts.length; i += 2) mg.lineTo(pts[i], pts[i + 1]);
  mg.closePath();
  mg.fill();
  const item: FillItem = {
    id: 'lf-' + look, kind: 'fill', color, opacity: 1, mask: 'm', x: 0, y: 0, w: c.width, h: c.height, boil: all.fill.boil,
    transform: IDENTITY, ...(look === 'fill' ? {} : { effect: look, depth: 3 * dpr }),
  };
  drawItem(g, item, { get: () => mask as unknown as ImageBitmap });
  return c;
}

/** A lasso look picker tile: its sample first, the name small underneath. */
export function lassoTile(look: LassoLook, all: AllSettings, color: string, color2: string, W = 120, H = 34): HTMLButtonElement {
  const t = el('button', 'bp-btile');
  t.type = 'button';
  t.dataset.look = look;
  t.title = LASSO_LABELS[look];
  t.setAttribute('aria-label', LASSO_LABELS[look]);
  const ink = cssVar('--bp-ink', '#3c2e5c');
  t.appendChild(lassoPreview(look, all, sampleColor(color, cssVar('--bp-panel', '#ffffff'), ink), color2, ink, W, H));
  t.appendChild(el('span', 'bp-btile-name', LASSO_LABELS[look]));
  return t;
}

/** Settings popover body for a brush (size, opacity, boil type, strength) or the eraser (size only). */
export function brushPanel(brush: SettingsKey, s: BrushSettings, color: string, onChange: () => void, pressure?: CurveHost, color2 = '#ffffff'): HTMLElement {
  if (brush === 'fill') return fillPanel(s, onChange);
  const root = el('div', 'bp-panel');
  const head = el('div', 'bp-panel-title', LABELS[brush]);
  root.appendChild(head);
  let pv = preview(brush, s, sampleColor(color, cssVar('--bp-panel', '#ffffff'), cssVar('--bp-ink', '#3c2e5c')), pressure?.curve, undefined, undefined, color2) as HTMLCanvasElement & { redraw(): void };
  root.appendChild(pv);
  if (brush === 'torn2') {
    // the second color can change while this is open: the sample and the inside swatches follow it
    secondListener?.();
    const on = (e: Event) => {
      if (!root.isConnected) { secondListener?.(); return; }
      color2 = (e as CustomEvent<string>).detail;
      const next = preview(brush, s, sampleColor(color, cssVar('--bp-panel', '#ffffff'), cssVar('--bp-ink', '#3c2e5c')), pressure?.curve, undefined, undefined, color2) as HTMLCanvasElement & { redraw(): void };
      pv.replaceWith(next); pv = next;
      root.querySelector('.bp-inside')?.replaceWith(insideSection(s, color2, changed));
    };
    window.addEventListener(SECOND_COLOR_EVENT, on);
    secondListener = () => { window.removeEventListener(SECOND_COLOR_EVENT, on); secondListener = null; };
  }
  const changed = () => { pv.redraw(); onChange(); };

  const size = slider('Size', 0, SLIDER_STEPS, sizeToSlider(s.size), (v) => { s.size = sliderToSize(v); num.value = String(s.size); changed(); });
  const num = el('input', 'bp-num');
  num.type = 'number'; num.min = String(MIN_SIZE); num.max = String(MAX_SIZE); num.step = '1'; num.inputMode = 'numeric';
  num.value = String(s.size);
  num.addEventListener('change', () => { s.size = clampSize(+num.value); num.value = String(s.size); size.input.value = String(sizeToSlider(s.size)); changed(); });
  size.out.replaceWith(num);
  root.appendChild(size.row);
  if (brush === 'eraser') return root;

  const op = slider('Opacity', 1, 100, Math.round(s.opacity * 100), (v) => { s.opacity = v / 100; op.out.textContent = v + '%'; changed(); });
  op.out.textContent = Math.round(s.opacity * 100) + '%';
  root.appendChild(op.row);
  root.appendChild(mergeSwitch(s, changed));
  if (brush === 'torn2') root.appendChild(insideSection(s, color2, changed));

  root.appendChild(boilRows(s, changed));
  if (pressure && !NO_PRESSURE_BRUSHES.includes(brush)) root.appendChild(pressureSection(brush, s, pressure, changed));
  return root;
}

/** The fills' and lassos' own boil: how they wobble, and how far. */
function fillPanel(s: BrushSettings, onChange: () => void): HTMLElement {
  const root = el('div', 'bp-panel');
  root.appendChild(el('div', 'bp-panel-title', 'Fill & lasso'));
  root.appendChild(boilRows(s, onChange));
  return root;
}

function boilRows(s: BrushSettings, changed: () => void): HTMLElement {
  const box = el('div');
  box.appendChild(el('div', 'bp-row-label bp-sub', 'Boil'));
  box.appendChild(chips(BOIL_TYPES, BOIL_LABELS, s.boil.type, (t) => {
    s.boil = { ...s.boil, type: t };
    strength.row.classList.toggle('off', t === 'none');
    changed();
  }));
  const strength = slider('Strength', 0, MAX_STRENGTH, s.boil.strength, (v) => { s.boil = { ...s.boil, strength: v }; strength.out.textContent = String(v); changed(); });
  strength.out.textContent = String(s.boil.strength);
  strength.row.classList.toggle('off', s.boil.type === 'none');
  box.appendChild(strength.row);
  return box;
}

/** Removes the listener of the last two-tone settings panel built (only one is open at a time). */
let secondListener: (() => void) | null = null;

/** Merge: new strokes join overlapping ones of the same look (one shape, no darker overlaps, one torn outline). */
function mergeSwitch(s: BrushSettings, changed: () => void): HTMLElement {
  const row = el('label', 'bp-row bp-switch');
  row.title = 'Overlapping strokes of this brush and color become one shape';
  row.appendChild(el('span', 'bp-row-label', 'Merge'));
  const pic = el('span', 'bp-merge-pic');
  pic.innerHTML = '<svg viewBox="0 0 34 16" aria-hidden="true"><circle cx="10" cy="8" r="6.5"/><circle cx="20" cy="8" r="6.5"/></svg>';
  const box = el('input', 'bp-toggle');
  box.type = 'checkbox';
  box.checked = s.merge;
  const show = () => pic.classList.toggle('on', s.merge);
  box.addEventListener('change', () => { s.merge = box.checked; show(); changed(); });
  show();
  row.append(pic, box);
  return row;
}

const BLEND_LABELS: Record<InsideBlend, string> = { normal: 'Normal', multiply: 'Multiply', screen: 'Screen', add: 'Add', overlay: 'Overlay' };

/** A torn two-tone piece's middle: second color or a paper tinted with it, how strong, and how it blends. */
function insideSection(s: BrushSettings, color2: string, changed: () => void): HTMLElement {
  const ins = (s.inside ??= { ...DEFAULT_INSIDE });
  const sec = el('div', 'bp-inside');
  sec.appendChild(el('div', 'bp-row-label bp-sub', 'Inside'));
  const fills = el('div', 'bp-inside-fills');
  const all: HTMLButtonElement[] = [];
  for (const f of ['color', ...PAPER_TYPES] as Inside['fill'][]) {
    const b = el('button', 'bp-inside-fill');
    b.type = 'button';
    b.title = f === 'color' ? 'Second color' : `${PAPER_LABELS[f]} paper in the second color`;
    b.setAttribute('aria-label', b.title);
    const c = el('canvas');
    c.width = c.height = 56;
    const g = c.getContext('2d')!;
    g.fillStyle = color2;
    g.fillRect(0, 0, 56, 56);
    if (f !== 'color') {
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = g.createPattern(paperTile(f), 'repeat')!;
      g.fillRect(0, 0, 56, 56);
    }
    b.appendChild(c);
    b.classList.toggle('on', ins.fill === f);
    b.addEventListener('click', () => { ins.fill = f; all.forEach((x) => x.classList.toggle('on', x === b)); changed(); });
    all.push(b);
    fills.appendChild(b);
  }
  sec.appendChild(fills);
  const op = slider('Opacity', 5, 100, Math.round(ins.opacity * 100), (v) => { ins.opacity = v / 100; op.out.textContent = v + '%'; changed(); });
  op.out.textContent = Math.round(ins.opacity * 100) + '%';
  sec.appendChild(op.row);
  sec.appendChild(chips(INSIDE_BLENDS, BLEND_LABELS, ins.blend, (b) => { ins.blend = b; changed(); }));
  return sec;
}

/** Pen pressure: how much it changes size and opacity (per brush), and the curve (shared). Folded until opened. */
export function pressureSection(brush: BrushId, s: BrushSettings, host: CurveHost, changed: () => void): HTMLElement {
  const sec = el('details', 'bp-press');
  const sum = el('summary', 'bp-press-sum');
  const state = el('span', 'bp-press-state');
  sum.append(el('span', '', 'Pen pressure'), state);
  sec.appendChild(sum);
  const show = () => {
    const on = [s.pSize > 0 ? 'size' : '', s.pOpacity > 0 && brush !== 'pixel' ? 'opacity' : ''].filter(Boolean);
    state.textContent = on.length ? on.join(' + ') : 'off';
  };
  const ps = slider('Size', 0, 100, s.pSize, (v) => { s.pSize = v; ps.out.textContent = v ? v + '%' : 'Off'; show(); changed(); });
  ps.out.textContent = s.pSize ? s.pSize + '%' : 'Off';
  sec.appendChild(ps.row);
  if (brush !== 'pixel') {
    const po = slider('Opacity', 0, 100, s.pOpacity, (v) => { s.pOpacity = v; po.out.textContent = v ? v + '%' : 'Off'; show(); changed(); });
    po.out.textContent = s.pOpacity ? s.pOpacity + '%' : 'Off';
    sec.appendChild(po.row);
  }
  sec.appendChild(el('div', 'bp-row-label bp-sub', 'Curve (all brushes)'));
  sec.appendChild(curveEditor(host, changed));
  show();
  return sec;
}

export const SHAPE_LABELS: Record<ShapeKind, string> = { line: 'Line', rect: 'Rect', ellipse: 'Ellipse' };
export const BRUSH_LABELS = Object.fromEntries(BRUSHES.map((b) => [b, LABELS[b]])) as Record<BrushId, string>;

