import type { FrameTag } from '../model/types';
import { safeStorage } from './tools';
import { el } from './tools';

export const TAG_COLORS: Record<FrameTag, string> = {
  red: '#e0525a', orange: '#ec8a3a', yellow: '#e6c234', green: '#5aa860', blue: '#4f86d6', purple: '#9a6ad0',
};
export const FRAME_TAGS = Object.keys(TAG_COLORS) as FrameTag[];

const ZOOM_KEY = 'boilpaint.timeline.cell.v1';
const MAX_CELL = 120;
/** Below this width a frame is a plain cell: no picture. */
export const PICTURE_MIN_CELL = 26;

/** Width of one frame cell for a zoom of 0..1: 0 fits every frame in `width`, 1 is the biggest. Pure. */
export function cellWidth(zoom: number, frames: number, width: number): number {
  const fitAll = Math.max(3, Math.min(MAX_CELL, width / Math.max(1, frames)));
  const z = Math.max(0, Math.min(1, zoom));
  return fitAll * Math.pow(MAX_CELL / fitAll, z);
}

/** The frame under x px along the row (x counted from the row's start, scroll included). Pure. */
export function frameAtX(x: number, cell: number, frames: number): number {
  return Math.max(0, Math.min(frames - 1, Math.floor(x / cell)));
}

export interface TimelineHost {
  count(): number;
  current(): number;
  fps(): number;
  playing(): boolean;
  /** Something to play: frames, or an animated sticker. */
  canPlay(): boolean;
  tag(f: number): FrameTag | null;
  /** The frame's small picture, if one is ready. */
  thumb(f: number): OffscreenCanvas | null;
  /** The canvas shape (w / h) for the cells. */
  aspect(): number;
  go(f: number): void;
  togglePlay(): void;
  add(): void;
  /** New frame after this one, copying it. */
  copy(): void;
  /** Tapped the frame you are on: open its menu next to `anchor`. */
  menu(f: number, anchor: HTMLElement): void;
  more(anchor: HTMLElement): void;
  /** Back to the small floating bar. */
  leave(): void;
}

export interface Timeline {
  root: HTMLElement;
  /** Frame count, current frame, tags or play state changed. */
  refresh(): void;
  /** New frame pictures are ready. */
  refreshThumbs(): void;
  /** The editor closed. */
  dispose(): void;
}

/**
 * The animation view: one row of frames docked along the bottom with a seconds ruler above it. Pinch the row or use the
 * zoom slider to go from big frames to every frame fitting the width; drag along the ruler to scrub.
 */
export function buildTimeline(host: TimelineHost): Timeline {
  const root = el('div', 'bp-timeline');
  const side = el('div', 'bp-tl-side');
  const play = el('button', 'bp-fbtn bp-play');
  play.type = 'button';
  const add = el('button', 'bp-fbtn', '+');
  add.type = 'button'; add.title = 'New blank frame after this one';
  const dup = el('button', 'bp-fbtn bp-dupframe', '⧉');
  dup.type = 'button'; dup.title = 'New frame, copying this one'; dup.setAttribute('aria-label', dup.title);
  const more = el('button', 'bp-fbtn', '⋯');
  more.type = 'button'; more.title = 'Onion skin and speed';
  const leave = el('button', 'bp-fbtn bp-tl-leave');
  leave.type = 'button'; leave.title = 'Small frame bar'; leave.setAttribute('aria-label', 'Small frame bar');
  leave.textContent = '▾';
  const readout = el('div', 'bp-tl-readout');
  const btns = el('div', 'bp-tl-btns');
  btns.append(play, add, dup, more, leave);
  side.append(btns, readout);

  const main = el('div', 'bp-tl-main');
  const scroller = el('div', 'bp-tl-scroll');
  const ruler = el('div', 'bp-tl-ruler');
  const row = el('div', 'bp-tl-row');
  scroller.append(ruler, row);
  const zoomBox = el('label', 'bp-tl-zoom');
  const zoomIn = el('input', 'bp-range');
  zoomIn.type = 'range'; zoomIn.min = '0'; zoomIn.max = '1'; zoomIn.step = '0.01';
  zoomIn.setAttribute('aria-label', 'Timeline zoom');
  zoomBox.append(el('span', 'bp-tl-zoom-ic', '−'), zoomIn, el('span', 'bp-tl-zoom-ic', '+'));
  main.append(scroller, zoomBox);
  root.append(side, main);

  let zoom = Math.max(0, Math.min(1, Number(safeStorage()?.getItem(ZOOM_KEY) ?? 0.55) || 0));
  zoomIn.value = String(zoom);
  let cell = 40;
  let builtKey = '';
  let saveTimer = 0;
  const cells: HTMLButtonElement[] = [];

  const setZoom = (z: number, keepFrame = host.current()) => {
    zoom = Math.max(0, Math.min(1, z));
    zoomIn.value = String(zoom);
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => { try { safeStorage()?.setItem(ZOOM_KEY, String(zoom)); } catch { /* not remembered */ } }, 400);
    layout();
    scrollTo(keepFrame);
  };
  zoomIn.addEventListener('input', () => setZoom(+zoomIn.value));

  function scrollTo(f: number): void {
    const x = f * cell, w = scroller.clientWidth;
    if (x < scroller.scrollLeft || x + cell > scroller.scrollLeft + w) scroller.scrollLeft = Math.max(0, x - w / 2 + cell / 2);
  }

  /** Cell sizes, ruler ticks and which cells show pictures. */
  function layout(): void {
    const n = host.count();
    cell = cellWidth(zoom, n, Math.max(100, scroller.clientWidth - 4));
    const h = Math.max(22, Math.min(64, cell / Math.max(0.5, host.aspect())));
    root.style.setProperty('--bp-tl-cell', `${cell}px`);
    root.style.setProperty('--bp-tl-cellh', `${h}px`);
    row.style.width = ruler.style.width = `${n * cell}px`;
    const pics = cell >= PICTURE_MIN_CELL;
    root.classList.toggle('bp-tl-plain', !pics);
    // Ticks every second at the drawing's speed; labels thin out when seconds get narrow.
    const fps = host.fps();
    const secPx = fps * cell;
    const every = secPx >= 40 ? 1 : secPx >= 16 ? 5 : 10;
    ruler.replaceChildren();
    for (let s = 0; s * fps < n; s++) {
      const t = el('span', 'bp-tl-tick' + (s % every === 0 ? ' major' : ''));
      t.style.left = `${s * secPx}px`;
      if (s % every === 0) t.textContent = `${s}s`;
      ruler.appendChild(t);
    }
    if (pics) drawThumbs();
  }

  function build(): void {
    const n = host.count();
    row.replaceChildren();
    cells.length = 0;
    shown.length = 0;
    for (let i = 0; i < n; i++) {
      const c = el('button', 'bp-tl-cell');
      c.type = 'button';
      c.setAttribute('aria-label', `Frame ${i + 1}`);
      c.append(el('canvas', 'bp-tl-pic'), el('span', 'bp-tl-tag'), el('span', 'bp-tl-num', String(i + 1)));
      c.addEventListener('click', () => (i === host.current() && !host.playing() ? host.menu(i, c) : host.go(i)));
      cells.push(c);
      row.appendChild(c);
    }
  }

  const shown: (OffscreenCanvas | null)[] = []; // the picture each cell shows now: unchanged ones aren't redrawn
  function drawThumbs(): void {
    if (cell < PICTURE_MIN_CELL) return;
    cells.forEach((c, i) => {
      const t = host.thumb(i);
      if (shown[i] === t) return;
      shown[i] = t;
      const cv = c.firstChild as HTMLCanvasElement;
      if (!t) { cv.hidden = true; return; }
      if (cv.width !== t.width || cv.height !== t.height) { cv.width = t.width; cv.height = t.height; }
      cv.getContext('2d')!.drawImage(t, 0, 0);
      cv.hidden = false;
    });
  }

  function refresh(): void {
    const n = host.count(), cur = host.current();
    const key = `${n}|${host.fps()}`;
    if (key !== builtKey) { builtKey = key; build(); layout(); }
    play.textContent = host.playing() ? '❚❚' : '▶';
    play.title = host.playing() ? 'Pause' : 'Play';
    play.disabled = !host.canPlay();
    readout.textContent = `${cur + 1} / ${n} · ${host.fps()} fps`;
    cells.forEach((c, i) => {
      c.classList.toggle('on', i === cur);
      const tag = host.tag(i);
      if (tag) c.style.setProperty('--bp-tag', TAG_COLORS[tag]);
      else c.style.removeProperty('--bp-tag');
      c.classList.toggle('tagged', !!tag);
    });
    if (scrub === null) scrollTo(cur); // while scrubbing the row stays put, or the frame under the finger would run off
  }

  /** Screen px -> CSS px of the row (the timeline is scaled by Button size). */
  const unzoom = () => {
    const r = scroller.getBoundingClientRect();
    return { r, k: r.width > 0 ? scroller.offsetWidth / r.width : 1 };
  };

  // Scrub: drag along the ruler.
  let scrub: number | null = null;
  const scrubAt = (clientX: number) => {
    const { r, k } = unzoom();
    const x = Math.max(r.left, Math.min(r.right - 1, clientX)); // past either end: the frame at that end of the view
    const f = frameAtX((x - r.left) * k + scroller.scrollLeft, cell, host.count());
    if (f !== host.current()) host.go(f);
  };
  ruler.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    scrub = e.pointerId;
    scrubAt(e.clientX);
    try { ruler.setPointerCapture(e.pointerId); } catch { /* still scrubs while over the ruler */ }
  });
  ruler.addEventListener('pointermove', (e) => { if (e.pointerId === scrub) scrubAt(e.clientX); });
  const endScrub = (e: PointerEvent) => { if (e.pointerId === scrub) scrub = null; };
  ruler.addEventListener('pointerup', endScrub);
  ruler.addEventListener('pointercancel', endScrub);

  // The row scrolls and zooms by hand (touch-action: none), so the browser's own pan can't cancel a pinch halfway:
  // one finger or the pen drags it along, two fingers pinch to zoom around the frame between them.
  const touches = new Map<number, number>();
  let pinch: { d: number; zoom: number; frame: number; mid: number } | null = null;
  let drag: { x: number; left: number; moved: boolean } | null = null;
  let swallowClick = false;
  scroller.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.target === ruler || ruler.contains(e.target as Node)) return;
    touches.set(e.pointerId, e.clientX);
    swallowClick = false;
    if (touches.size === 1) drag = { x: e.clientX, left: scroller.scrollLeft, moved: false };
    if (touches.size === 2 && e.pointerType === 'touch') {
      const [a, b] = [...touches.values()];
      const { r, k } = unzoom();
      const mid = (a + b) / 2;
      pinch = { d: Math.max(20, Math.abs(a - b)), zoom, frame: ((mid - r.left) * k + scroller.scrollLeft) / cell, mid };
      drag = null;
      swallowClick = true;
    }
  });
  scroller.addEventListener('pointermove', (e) => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, e.clientX);
    const { r, k } = unzoom();
    if (pinch && touches.size === 2) {
      const [a, b] = [...touches.values()];
      const ratio = Math.max(20, Math.abs(a - b)) / pinch.d;
      zoom = Math.max(0, Math.min(1, pinch.zoom + Math.log(ratio) / Math.log(4))); // 4x spread = the whole slider
      setZoom(zoom, host.current());
      scroller.scrollLeft = pinch.frame * cell - (pinch.mid - r.left) * k; // the frame between the fingers stays there
      return;
    }
    if (drag) {
      const dx = (e.clientX - drag.x) * k;
      if (Math.abs(dx) > 8) { drag.moved = true; swallowClick = true; }
      if (drag.moved) scroller.scrollLeft = drag.left - dx;
    }
  });
  const lift = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    if (touches.size === 0) drag = null;
  };
  scroller.addEventListener('pointerup', lift);
  scroller.addEventListener('pointercancel', lift);
  // A drag or pinch that ends over a frame is not a tap on it.
  row.addEventListener('click', (e) => { if (swallowClick) { e.stopPropagation(); e.preventDefault(); swallowClick = false; } }, true);
  scroller.style.touchAction = 'none';

  play.addEventListener('click', () => host.togglePlay());
  add.addEventListener('click', () => host.add());
  dup.addEventListener('click', () => host.copy());
  more.addEventListener('click', () => host.more(more));
  leave.addEventListener('click', () => host.leave());
  const ro = new ResizeObserver(() => { if (root.isConnected) { layout(); scrollTo(host.current()); } });
  ro.observe(scroller);

  return { root, refresh, refreshThumbs: drawThumbs, dispose: () => { ro.disconnect(); window.clearTimeout(saveTimer); } };
}
