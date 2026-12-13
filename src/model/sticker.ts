import { mul } from './geometry';
import type { AnimFps, DrawingLayer, ImageLayer, Item, Layer, Mat2D, Project, StickerLayer, StickerPart, StickerPath } from './types';
import { animFrameAt, animHold, animSteps } from './anim';
import { referencedAssets } from './assets';

/** A sticker in the library: a drawing's visible strokes and pictures (no paper), with its frames and speed. */
export interface Sticker {
  id: string; name: string; rev: number; width: number; height: number; fps: AnimFps; count: number;
  layers: StickerPart[]; updatedAt: number; sourceId?: string;
}

/** A newly placed sticker's long side fills this share of the canvas. */
export const STICKER_FIT = 0.6;

/** Most pieces (drawing and picture layers) a sticker can hold, the same as a drawing's layer limit. */
export const MAX_STICKER_PARTS = 20;
const MAX_STICKER_FRAMES = 240;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * Drawing p as a sticker, or null when it would hold more than MAX_STICKER_PARTS pieces. Stickers placed in it come
 * along as their own pieces, still playing: the sticker's frames cover one loop of the drawing and of each of them
 * (at the drawing's speed). A copy of this same sticker placed in the drawing is left out, so it never nests in itself.
 */
export function makeSticker(p: Project, id: string, rev: number): Sticker | null {
  const own = p.layers.filter((l) => !(l.kind === 'sticker' && l.stickerId === id));
  const ownAnim = p.anim && own.some((l) => l.kind === 'drawing' && l.frames) ? Math.max(1, p.anim.count) : 1;
  const nested = own.filter((l): l is StickerLayer => l.kind === 'sticker' && l.visible && l.count > 1);
  const fps: AnimFps = p.anim?.fps ?? (nested.length ? (Math.max(...nested.map((l) => l.fps)) as AnimFps) : 8);
  let n = ownAnim;
  for (const l of nested) {
    const loop = Math.max(1, Math.round((l.count * fps) / l.fps));
    n = Math.min(MAX_STICKER_FRAMES, (n * loop) / gcd(n, loop));
  }
  const keep = (l: Layer): l is StickerPart => l.visible && (l.kind === 'drawing' || l.kind === 'image');
  const views = Array.from({ length: n }, (_, f) => {
    const layers = own.map((l) => (l.kind === 'drawing' && l.frames ? { ...l, items: l.frames[f % ownAnim] ?? [] } : l));
    return expandStickers({ ...p, layers }, f / fps).layers.filter(keep).map(bakeShift);
  });
  const base = views[0];
  if (base.length > MAX_STICKER_PARTS) return null;
  const layers = base.map((l, i): StickerPart => {
    if (l.kind !== 'drawing') return l;
    const per = views.map((v) => (v[i] as DrawingLayer).items);
    const { frames: _f, ...rest } = l;
    return per.every((x) => x === per[0]) ? { ...rest, items: per[0] } : { ...rest, items: [], frames: per };
  });
  const count = layers.some((l) => l.kind === 'drawing' && l.frames) ? n : 1;
  return { id, name: p.name, rev, width: p.width, height: p.height, fps, count, layers, updatedAt: Date.now(), sourceId: p.id };
}

/** Every picture and fill mask a sticker needs. */
export function stickerAssets(s: Sticker): Set<string> {
  return referencedAssets({ layers: s.layers } as Project);
}

export function placeSticker(p: Project, s: Sticker, layerId: string): Project {
  const k = Math.min((p.width * STICKER_FIT) / s.width, (p.height * STICKER_FIT) / s.height);
  const layer: StickerLayer = {
    kind: 'sticker', id: layerId, name: `Sticker: ${s.name}`, visible: true, opacity: 1, stickerId: s.id, rev: s.rev,
    w: s.width, h: s.height, fps: s.fps, count: s.count, layers: s.layers,
    transform: [k, 0, 0, k, (p.width - s.width * k) / 2, (p.height - s.height * k) / 2],
  };
  return { ...p, layers: [...p.layers, layer], activeLayerId: layerId };
}

/** Most pieces a drawing renders (each sticker counts as its pieces): every piece keeps canvas-sized rasters. */
export const MAX_PIECES = 60;
export const renderedPieces = (p: Project): number => p.layers.reduce((n, l) => n + (l.kind === 'sticker' ? l.layers.length : 1), 0);
export const canPlaceSticker = (p: Project, s: Sticker): boolean => renderedPieces(p) + s.layers.length <= MAX_PIECES;

/** The library sticker saved again: new content, same place, size, opacity and name slot. */
export function refreshSticker(l: StickerLayer, s: Sticker): StickerLayer {
  return { ...l, name: `Sticker: ${s.name}`, rev: s.rev, w: s.width, h: s.height, fps: s.fps, count: s.count, layers: s.layers };
}

/** Which of its own frames a sticker shows `t` seconds in. */
export function stickerFrame(l: StickerLayer, t: number): number {
  const n = Math.max(1, l.count);
  return ((Math.floor(t * l.fps + 1e-6) % n) + n) % n;
}

/** Transformed copies per sticker layer object (layers are immutable, so a changed sticker is a new key). */
const cache = new WeakMap<StickerLayer, Layer[][]>();

function partsAt(l: StickerLayer): Layer[][] {
  let hit = cache.get(l);
  if (hit) return hit;
  const moveAll = (items: Item[]): Item[] => items.map((it) => ({ ...it, transform: mul(l.transform, it.transform) }));
  const per: Layer[][] = []; // per[f] = the parts on sticker frame f
  const moved = l.layers.map((part): { still?: Layer; frames?: Item[][]; base?: DrawingLayer } => {
    const id = `${l.id}:${part.id}`, visible = l.visible && part.visible, opacity = l.opacity * part.opacity;
    if (part.kind === 'image') return { still: { ...(part as ImageLayer), id, visible, opacity, transform: mul(l.transform, part.transform) } };
    if (part.frames) return { frames: part.frames.map(moveAll), base: { ...part, id, visible, opacity } };
    return { still: { ...part, id, visible, opacity, items: moveAll(part.items) } };
  });
  for (let f = 0; f < Math.max(1, l.count); f++) {
    per.push(moved.map((m) => m.still ?? { ...m.base!, frames: m.frames!, items: m.frames![Math.min(f, m.frames!.length - 1)] ?? [] }));
  }
  hit = per;
  cache.set(l, hit);
  return hit;
}

/**
 * Where a sticker is in the drawing's animation `t` seconds in: hidden before its start drawing; otherwise its own
 * clock (seconds since it appeared in this pass) and how many drawings it has been on (its step along a path).
 */
function moment(p: Project, l: StickerLayer, t: number): { show: boolean; local: number; step: number } {
  const a = p.anim, n = a ? Math.max(1, a.count) : 1;
  if ((!l.start && !l.path) || !a || n <= 1) return { show: true, local: t, step: 0 };
  const hold = animHold(a), v = Math.floor(t * 24 + 1e-6);
  const start = Math.min(l.start ?? 0, n - 1);
  const cel = animFrameAt(v, a);
  if (cel < start) return { show: false, local: 0, step: 0 };
  const k = Math.max(0, (Math.floor(v / hold) % animSteps(a)) - start);
  // Its own animation keeps going; along the path it follows the drawing shown, so in ping pong it comes back.
  return { show: true, local: (k * hold + (v % hold)) / 24, step: cel - start };
}

/** How far a sticker on `path` has moved `step` drawings in: evenly along the line by length, then it stays at the end. */
export function pathOffset(path: StickerPath, step: number): [number, number] {
  const q = path.pts, n = q.length / 2;
  if (n < 2) return [0, 0];
  let total = 0;
  for (let i = 1; i < n; i++) total += Math.hypot(q[2 * i] - q[2 * i - 2], q[2 * i + 1] - q[2 * i - 1]);
  let want = Math.min(1, Math.max(0, step / Math.max(1, path.frames - 1))) * total;
  for (let i = 1; i < n; i++) {
    const seg = Math.hypot(q[2 * i] - q[2 * i - 2], q[2 * i + 1] - q[2 * i - 1]);
    if (want <= seg || i === n - 1) {
      const k = seg > 0 ? Math.min(1, want / seg) : 0;
      return [q[2 * i - 2] + (q[2 * i] - q[2 * i - 2]) * k - q[0], q[2 * i - 1] + (q[2 * i + 1] - q[2 * i - 1]) * k - q[1]];
    }
    want -= seg;
  }
  return [0, 0];
}

// Moved pieces, cached per piece list and offset, so a sticker on the same step is the same objects every time.
// Drawing pieces only get a `shift` when the sticker starts wholly on the canvas: the renderer then moves their strokes
// on the graphics chip, as drawn, so a new step costs no redraw. A sticker that starts (partly) off the canvas would
// lose what lay outside it, so its pieces get moved copies of their strokes instead. Pictures always get a moved
// transform (their texture is per picture, so that costs nothing).
const movedParts = new WeakMap<Layer[], Map<string, Layer[]>>();
const movedItems = new WeakMap<Item[], Map<string, Item[]>>();
const baked = new WeakMap<Layer, Layer>();
const shift = (m: Mat2D, dx: number, dy: number): Mat2D => [m[0], m[1], m[2], m[3], m[4] + dx, m[5] + dy];
function cached<K extends object, V>(map: WeakMap<K, Map<string, V>>, k: K, key: string, make: () => V): V {
  let m = map.get(k);
  if (!m) { m = new Map(); map.set(k, m); }
  let hit = m.get(key);
  if (hit === undefined) { hit = make(); m.set(key, hit); }
  return hit;
}
const moveItems = (items: Item[], dx: number, dy: number): Item[] =>
  cached(movedItems, items, `${dx},${dy}`, () => items.map((it) => ({ ...it, transform: shift(it.transform, dx, dy) })));
function moveParts(parts: Layer[], dx: number, dy: number, onGpu: boolean): Layer[] {
  return cached(movedParts, parts, `${dx},${dy},${onGpu ? 1 : 0}`, () => parts.map((l): Layer => {
    if (l.kind === 'image') return { ...l, transform: shift(l.transform, dx, dy) };
    if (l.kind !== 'drawing') return l;
    if (onGpu) return { ...l, shift: [dx, dy] };
    return { ...l, items: moveItems(l.items, dx, dy), ...(l.frames ? { frames: l.frames.map((f) => moveItems(f, dx, dy)) } : {}) };
  }));
}

/** Room left around a sticker for its boil to wobble into (more than any boil reaches). */
const BOIL_ROOM = 96;
/** Whether sticker l, where it starts, lies on the canvas with room for its boil around it. Pure. */
function startsOnCanvas(p: Project, l: StickerLayer): boolean {
  const t = l.transform;
  const xs: number[] = [], ys: number[] = [];
  for (const [x, y] of [[0, 0], [l.w, 0], [0, l.h], [l.w, l.h]]) { xs.push(t[0] * x + t[2] * y + t[4]); ys.push(t[1] * x + t[3] * y + t[5]); }
  return Math.min(...xs) >= BOIL_ROOM && Math.min(...ys) >= BOIL_ROOM && Math.max(...xs) <= p.width - BOIL_ROOM && Math.max(...ys) <= p.height - BOIL_ROOM;
}

/** A drawing layer with its render-only shift put into its items (for painting it on the CPU or keeping it). The same
 * layer gives the same result each time, so its moved strokes are shared. */
export function bakeShift<T extends Layer>(l: T): T {
  if (l.kind !== 'drawing' || !l.shift) return l;
  const d: DrawingLayer = l;
  let hit = baked.get(d);
  if (!hit) {
    const [dx, dy] = d.shift!;
    const { shift: _s, ...rest } = d;
    const out: DrawingLayer = { ...rest, items: moveItems(d.items, dx, dy), ...(d.frames ? { frames: d.frames.map((f) => moveItems(f, dx, dy)) } : {}) };
    baked.set(d, out);
    hit = out;
  }
  return hit as unknown as T;
}

/** The plain layers a sticker shows `t` seconds in (none before its start drawing). */
function stickerAt(p: Project, l: StickerLayer, t: number): Layer[] {
  const m = moment(p, l, t);
  if (!m.show) return [];
  const parts = partsAt(l)[stickerFrame(l, m.local)];
  if (!l.path) return parts;
  const [dx, dy] = pathOffset(l.path, m.step);
  // Whole pixels: a part-pixel move would blur the strokes a little differently on each step.
  const x = Math.round(dx), y = Math.round(dy);
  return x || y ? moveParts(parts, x, y, startsOnCanvas(p, l)) : parts;
}

/** The project as the renderer sees it `t` seconds in: every sticker layer becomes its own plain layers. */
export function expandStickers(p: Project, t: number): Project {
  if (!p.layers.some((l) => l.kind === 'sticker')) return p;
  return { ...p, layers: p.layers.flatMap((l) => (l.kind === 'sticker' ? stickerAt(p, l, t) : [l])) };
}

/** What each changing sticker shows `t` seconds in (its frame, path step, or hidden; '' when none changes). Pure. */
export function stickerKeyAt(p: Project, t: number): string {
  let k = '';
  for (const l of p.layers) {
    if (l.kind !== 'sticker' || (l.count <= 1 && !l.start && !l.path)) continue;
    const m = moment(p, l, t);
    k += !m.show ? 'h,' : l.path ? `${stickerFrame(l, m.local)}.${m.step},` : `${stickerFrame(l, m.local)},`;
  }
  return k;
}

/** One loop of each animated sticker, in 24 fps video frames. Pure. */
export function stickerLoops(p: Project): number[] {
  const restarts = (l: StickerLayer) => (p.anim?.count ?? 1) > 1 && (!!l.start || !!l.path); // its clock starts over each pass
  return p.layers.flatMap((l) => (l.kind === 'sticker' && l.count > 1 && !restarts(l) ? [Math.max(1, Math.round((l.count * 24) / l.fps))] : []));
}

/** The sticker as a drawing of its own on a see-through background (for PNG / GIF export). */
export function stickerProject(s: Sticker): Project {
  const now = Date.now();
  return {
    id: `sticker-${s.id}`, name: s.name, width: s.width, height: s.height, background: 'transparent',
    timing: { hold: 2, frames: 4 }, layers: s.layers, activeLayerId: s.layers[0]?.id ?? '', createdAt: now, updatedAt: now,
    anim: s.count > 1 ? { count: s.count, fps: s.fps, onion: false } : undefined,
  };
}

/** The library sticker for drawing p: the one it made before (same id, next version) or a new one. */
export function nextSticker(prev: Sticker | null, p: Project, newId: string): Sticker | null {
  return makeSticker(p, prev?.id ?? newId, (prev?.rev ?? 0) + 1);
}

/** Placed stickers whose library version is newer get the new content (in place). Unchanged: the same project. */
export function updatePlaced(p: Project, library: Map<string, Sticker>): Project {
  let changed = false;
  const layers = p.layers.map((l) => {
    if (l.kind !== 'sticker') return l;
    const s = library.get(l.stickerId);
    if (!s || s.rev <= l.rev) return l;
    changed = true;
    return refreshSticker(l, s);
  });
  return changed ? { ...p, layers } : p;
}

/** A drawn line made lighter for a sticker path: points at least 4 px apart, both ends kept, at most 1000 points. */
export function thinPath(pts: number[]): number[] {
  const out = [pts[0], pts[1]];
  let len = 0;
  for (let i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  const step = Math.max(4, len / 990);
  for (let i = 2; i < pts.length - 2; i += 2) {
    if (Math.hypot(pts[i] - out[out.length - 2], pts[i + 1] - out[out.length - 1]) >= step) out.push(pts[i], pts[i + 1]);
  }
  out.push(pts[pts.length - 2], pts[pts.length - 1]);
  return out;
}
