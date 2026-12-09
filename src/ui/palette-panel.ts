import { PALETTE } from '../model/palette';
import type { Popover } from './popover';
import { el, safeStorage } from './tools';

export const COLORS_KEY = 'boilpaint.colors.v1';
const RECENT_MAX = 8;
const CUSTOM_SLOTS = 8;
const LONG_PRESS_MS = 450;

// ---------- color math ----------

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isNaN(n) ? [0, 0, 0] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}

/** h 0..360, s and v 0..1 */
export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return [Math.round(f(5)), Math.round(f(3)), Math.round(f(1))];
}

export const isHex = (s: string) => /^#?[0-9a-f]{6}$/i.test(s.trim());
const norm = (s: string) => (s.startsWith('#') ? s : '#' + s).toLowerCase();

/** Push a color to the front of a most-recent list, without duplicates, capped. */
export function pushRecent(list: string[], color: string, max = RECENT_MAX): string[] {
  const c = norm(color);
  return [c, ...list.filter((x) => x !== c)].slice(0, max);
}

// ---------- persistence ----------

interface Saved { recent: string[]; custom: (string | null)[]; current: string }

function load(): Saved {
  const fallback: Saved = { recent: [], custom: Array(CUSTOM_SLOTS).fill(null), current: '#1c1c1c' };
  try {
    const s = JSON.parse(safeStorage()?.getItem(COLORS_KEY) ?? 'null') as Partial<Saved> | null;
    if (!s) return fallback;
    const ok = (c: unknown): c is string => typeof c === 'string' && isHex(c);
    const custom = Array.from({ length: CUSTOM_SLOTS }, (_, i) => (ok(s.custom?.[i]) ? norm(s.custom![i]!) : null));
    return { recent: (s.recent ?? []).filter(ok).map(norm).slice(0, RECENT_MAX), custom, current: ok(s.current) ? norm(s.current) : fallback.current };
  } catch {
    return fallback;
  }
}

// ---------- panel ----------

export interface PalettePanel {
  root: HTMLElement;
  color(): string;
  setColor(c: string): void;
  /** Record that ink of this color was put down (feeds the recent row). */
  noteUsed(c: string): void;
}

export function buildPalette(popover: Popover, onColor: (c: string) => void, pickerSide: () => 'left' | 'right' = () => 'left'): PalettePanel {
  const saved = load();
  let current = saved.current;
  let recent = saved.recent;
  const custom = saved.custom;
  const persist = () => { try { safeStorage()?.setItem(COLORS_KEY, JSON.stringify({ recent, custom, current })); } catch { /* ignore */ } };

  const root = el('aside', 'bp-palette');
  const top = el('button', 'bp-current');
  top.type = 'button';
  top.title = 'Pick any color';
  top.setAttribute('aria-label', 'Current color, open color picker');
  const topInner = el('span', 'bp-current-inner');
  top.appendChild(topInner);
  root.appendChild(top);

  const scroll = el('div', 'bp-palette-scroll');
  root.appendChild(scroll);
  const swatches: HTMLButtonElement[] = [];
  const swatch = (c: string | null, extra = '') => {
    const b = el('button', 'bp-swatch' + (extra ? ' ' + extra : ''));
    b.type = 'button';
    if (c) { b.style.background = c; b.dataset.color = c; b.title = c; }
    return b;
  };

  const grid = el('div', 'bp-swatch-grid');
  for (const c of PALETTE) {
    const b = swatch(c);
    b.addEventListener('click', () => setColor(c));
    swatches.push(b);
    grid.appendChild(b);
  }
  scroll.appendChild(grid);

  scroll.appendChild(el('div', 'bp-palette-label', 'Recent'));
  const recentGrid = el('div', 'bp-swatch-grid');
  scroll.appendChild(recentGrid);
  const renderRecent = () => {
    recentGrid.replaceChildren();
    for (let i = 0; i < RECENT_MAX; i++) {
      const c = recent[i] ?? null;
      const b = swatch(c, c ? '' : 'empty');
      if (c) b.addEventListener('click', () => setColor(c));
      else b.disabled = true;
      recentGrid.appendChild(b);
    }
    markCurrent();
  };

  scroll.appendChild(el('div', 'bp-palette-label', 'Saved'));
  const customGrid = el('div', 'bp-swatch-grid');
  scroll.appendChild(customGrid);
  const renderCustom = () => {
    customGrid.replaceChildren();
    custom.forEach((c, i) => {
      const b = swatch(c, c ? 'custom' : 'custom empty');
      b.title = c ? `${c} (hold to replace with current color)` : 'Tap to save the current color';
      let timer = 0, held = false;
      const cancel = () => { clearTimeout(timer); timer = 0; };
      b.addEventListener('pointerdown', () => {
        held = false;
        cancel();
        timer = window.setTimeout(() => { held = true; custom[i] = current; persist(); renderCustom(); }, LONG_PRESS_MS);
      });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, cancel);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        if (held) return;
        if (c) setColor(c);
        else { custom[i] = current; persist(); renderCustom(); }
      });
      customGrid.appendChild(b);
    });
    markCurrent();
  };

  function markCurrent(): void {
    topInner.style.background = current;
    for (const b of root.querySelectorAll<HTMLElement>('.bp-swatch')) b.classList.toggle('on', b.dataset.color === current);
  }

  function setColor(c: string, fromPicker = false): void {
    current = norm(c);
    markCurrent();
    persist();
    onColor(current);
    if (!fromPicker && popover.isFor(top)) popover.close();
  }

  top.addEventListener('click', () => {
    if (popover.isFor(top)) { popover.close(); return; }
    popover.open(top, hsvPicker(current, (c) => setColor(c, true)), pickerSide());
  });

  renderRecent();
  renderCustom();
  return {
    root,
    color: () => current,
    setColor: (c) => setColor(c),
    noteUsed(c) {
      const next = pushRecent(recent, c);
      if (next.join() === recent.join()) return;
      recent = next;
      persist();
      renderRecent();
    },
  };
}

// ---------- HSV picker ----------

function dragOn(target: HTMLElement, onPoint: (fx: number, fy: number) => void): void {
  target.style.touchAction = 'none';
  const at = (e: PointerEvent) => {
    const r = target.getBoundingClientRect();
    onPoint(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)));
  };
  target.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { target.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    at(e);
  });
  target.addEventListener('pointermove', (e) => { if (target.hasPointerCapture(e.pointerId)) at(e); });
}

export function hsvPicker(initial: string, onPick: (c: string) => void): HTMLElement {
  let [h, s, v] = rgbToHsv(...hexToRgb(initial));
  const dpr = window.devicePixelRatio || 1;
  const W = 220, SV_H = 160, HUE_H = 22;
  const root = el('div', 'bp-panel bp-hsv');
  root.appendChild(el('div', 'bp-panel-title', 'Any color'));

  const svWrap = el('div', 'bp-hsv-sv');
  const sv = el('canvas');
  sv.width = Math.round(W * dpr); sv.height = Math.round(SV_H * dpr);
  const svKnob = el('div', 'bp-knob');
  svWrap.append(sv, svKnob);
  const hueWrap = el('div', 'bp-hsv-hue');
  const hue = el('canvas');
  hue.width = Math.round(W * dpr); hue.height = Math.round(HUE_H * dpr);
  const hueKnob = el('div', 'bp-knob bp-knob-bar');
  hueWrap.append(hue, hueKnob);

  const row = el('div', 'bp-hsv-row');
  const chip = el('div', 'bp-hsv-chip');
  const hex = el('input', 'bp-hex');
  hex.type = 'text'; hex.maxLength = 7; hex.spellcheck = false; hex.autocomplete = 'off';
  row.append(chip, hex);
  root.append(svWrap, hueWrap, row);

  const g = hue.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, hue.width, 0);
  for (let i = 0; i <= 6; i++) grad.addColorStop(i / 6, `hsl(${i * 60}, 100%, 50%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, hue.width, hue.height);

  const paintSV = () => {
    const c = sv.getContext('2d')!;
    c.fillStyle = `hsl(${h}, 100%, 50%)`;
    c.fillRect(0, 0, sv.width, sv.height);
    const white = c.createLinearGradient(0, 0, sv.width, 0);
    white.addColorStop(0, '#fff'); white.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = white; c.fillRect(0, 0, sv.width, sv.height);
    const black = c.createLinearGradient(0, 0, 0, sv.height);
    black.addColorStop(0, 'rgba(0,0,0,0)'); black.addColorStop(1, '#000');
    c.fillStyle = black; c.fillRect(0, 0, sv.width, sv.height);
  };
  const sync = (emit: boolean) => {
    const c = rgbToHex(...hsvToRgb(h, s, v));
    svKnob.style.left = s * 100 + '%';
    svKnob.style.top = (1 - v) * 100 + '%';
    svKnob.style.background = c;
    hueKnob.style.left = (h / 360) * 100 + '%';
    chip.style.background = c;
    if (document.activeElement !== hex) hex.value = c;
    if (emit) onPick(c);
  };

  dragOn(svWrap, (fx, fy) => { s = fx; v = 1 - fy; sync(true); });
  dragOn(hueWrap, (fx) => { h = Math.min(359.9, fx * 360); paintSV(); sync(true); });
  hex.addEventListener('input', () => {
    if (!isHex(hex.value)) return;
    [h, s, v] = rgbToHsv(...hexToRgb(hex.value));
    paintSV();
    sync(true);
  });
  hex.addEventListener('blur', () => sync(false));

  paintSV();
  sync(false);
  return root;
}
