import { COLOR_SETS, COLOR_SET_KEY, colorSetIndex } from '../model/color-sets';
import { colorWheel } from './color-wheel';
import type { Popover } from './popover';
import { el, safeStorage, SECOND_COLOR_EVENT } from './tools';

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

interface Saved { recent: string[]; custom: (string | null)[]; current: string; second: string }

function load(): Saved {
  const fallback: Saved = { recent: [], custom: Array(CUSTOM_SLOTS).fill(null), current: '#1c1c1c', second: '#ffffff' };
  try {
    const s = JSON.parse(safeStorage()?.getItem(COLORS_KEY) ?? 'null') as Partial<Saved> | null;
    if (!s) return fallback;
    const ok = (c: unknown): c is string => typeof c === 'string' && isHex(c);
    const custom = Array.from({ length: CUSTOM_SLOTS }, (_, i) => (ok(s.custom?.[i]) ? norm(s.custom![i]!) : null));
    return { recent: (s.recent ?? []).filter(ok).map(norm).slice(0, RECENT_MAX), custom, current: ok(s.current) ? norm(s.current) : fallback.current, second: ok(s.second) ? norm(s.second) : fallback.second };
  } catch {
    return fallback;
  }
}

// ---------- panel ----------

export interface PalettePanel {
  root: HTMLElement;
  /** The drawing color. */
  color(): string;
  /** The second color (torn two-tone middles). */
  color2(): string;
  /** Which of the two the wheel and swatches change. */
  editing(): 'main' | 'second';
  setEditing(e: 'main' | 'second'): void;
  swap(): void;
  /** The color being edited. */
  editColor(): string;
  /** Sets the color being edited. */
  setColor(c: string): void;
  /** Record that ink of this color was put down (feeds the recent row). */
  noteUsed(c: string): void;
  recent(): string[];
}

export function buildPalette(popover: Popover, onColor: (c: string) => void, pickerSide: () => 'left' | 'right' = () => 'left'): PalettePanel {
  const saved = load();
  let current = saved.current;
  let second = saved.second;
  let editing: 'main' | 'second' = 'main';
  const edited = () => (editing === 'main' ? current : second);
  let recent = saved.recent;
  const custom = saved.custom;
  const persist = () => { try { safeStorage()?.setItem(COLORS_KEY, JSON.stringify({ recent, custom, current, second })); } catch { /* ignore */ } };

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
  const swatch = (c: string | null, extra = '') => {
    const b = el('button', 'bp-swatch' + (extra ? ' ' + extra : ''));
    b.type = 'button';
    if (c) { b.style.background = c; b.dataset.color = c; b.title = c; }
    return b;
  };

  const sets = colorSetView((c) => setColor(c), edited);
  scroll.appendChild(sets.root);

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
    topInner.style.background = edited();
    for (const b of root.querySelectorAll<HTMLElement>('.bp-swatch')) b.classList.toggle('on', b.dataset.color === edited());
  }

  function setColor(c: string, fromPicker = false): void {
    const secondChanged = () => { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SECOND_COLOR_EVENT, { detail: second })); };
    if (editing === 'main') current = norm(c); else { second = norm(c); secondChanged(); }
    markCurrent();
    persist();
    onColor(current);
    if (!fromPicker && popover.isFor(top)) popover.close();
  }

  top.addEventListener('click', () => {
    if (popover.isFor(top)) { popover.close(); return; }
    const box = el('div', 'bp-panel bp-wheel-panel');
    box.appendChild(el('div', 'bp-panel-title', 'Any color'));
    box.appendChild(colorWheel(edited(), (c) => setColor(c, true)).root);
    popover.open(top, box, pickerSide());
  });

  renderRecent();
  renderCustom();
  return {
    root,
    color: () => current,
    color2: () => second,
    editing: () => editing,
    setEditing(e) { editing = e; markCurrent(); onColor(current); },
    swap() { [current, second] = [second, current]; window.dispatchEvent(new CustomEvent(SECOND_COLOR_EVENT, { detail: second })); markCurrent(); persist(); onColor(current); },
    editColor: edited,
    recent: () => recent,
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

// ---------- the two colors ----------

export interface ColorPairHost {
  color(): string;
  color2(): string;
  editing(): 'main' | 'second';
  setEditing(e: 'main' | 'second'): void;
  swapColors(): void;
}

/** The drawing color in front, the second color behind it, and a swap arrow. Tapping one makes it the one edited. */
export function colorPair(host: ColorPairHost): { root: HTMLElement; refresh(): void } {
  const root = el('div', 'bp-pair');
  const mk = (which: 'main' | 'second', label: string) => {
    const b = el('button', `bp-pair-sw bp-pair-${which}`);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => host.setEditing(which));
    return b;
  };
  const second = mk('second', 'Second color (torn two-tone middles): tap to change it');
  const main = mk('main', 'Drawing color: tap to change it');
  const swap = el('button', 'bp-pair-swap', '⇄');
  swap.type = 'button';
  swap.title = 'Swap the two colors';
  swap.setAttribute('aria-label', 'Swap the two colors');
  swap.addEventListener('click', () => host.swapColors());
  root.append(second, main, swap);
  const refresh = () => {
    main.style.background = host.color();
    second.style.background = host.color2();
    main.classList.toggle('on', host.editing() === 'main');
    second.classList.toggle('on', host.editing() === 'second');
  };
  refresh();
  return { root, refresh };
}

// ---------- color sets ----------

/** The swatches of one color set, with ‹ name › to switch sets (the choice is remembered). */
export function colorSetView(onPick: (c: string) => void, current: () => string): { root: HTMLElement; mark(): void } {
  const root = el('div', 'bp-sets');
  const head = el('div', 'bp-sets-head');
  const prev = el('button', 'bp-sets-arrow', '‹');
  const next = el('button', 'bp-sets-arrow', '›');
  prev.type = next.type = 'button';
  prev.setAttribute('aria-label', 'Previous color set');
  next.setAttribute('aria-label', 'Next color set');
  const name = el('select', 'bp-sets-name');
  name.setAttribute('aria-label', 'Color set');
  for (const set of COLOR_SETS) {
    const o = el('option', '', set.name);
    o.value = set.id;
    name.appendChild(o);
  }
  head.append(prev, name, next);
  const grid = el('div', 'bp-swatch-grid');
  root.append(head, grid);
  let idx = colorSetIndex(safeStorage()?.getItem(COLOR_SET_KEY));

  const mark = () => { const c = current(); for (const b of grid.children) (b as HTMLElement).classList.toggle('on', (b as HTMLElement).dataset.color === c); };
  const render = () => {
    const set = COLOR_SETS[idx];
    name.value = set.id;
    grid.replaceChildren();
    for (const c of set.colors) {
      const b = el('button', 'bp-swatch');
      b.type = 'button';
      b.style.background = c; b.dataset.color = c; b.title = c;
      b.addEventListener('click', () => onPick(c));
      grid.appendChild(b);
    }
    mark();
  };
  const go = (i: number) => {
    idx = (i + COLOR_SETS.length) % COLOR_SETS.length;
    try { safeStorage()?.setItem(COLOR_SET_KEY, COLOR_SETS[idx].id); } catch { /* ignore */ }
    render();
  };
  prev.addEventListener('click', () => go(idx - 1));
  next.addEventListener('click', () => go(idx + 1));
  name.addEventListener('change', () => go(colorSetIndex(name.value)));
  render();
  return { root, mark };
}
