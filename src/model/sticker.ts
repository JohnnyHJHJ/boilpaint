import { mul } from './geometry';
import type { AnimFps, DrawingLayer, ImageLayer, Item, Layer, Project, StickerLayer, StickerPart } from './types';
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
    return expandStickers({ ...p, layers }, f / fps).layers.filter(keep);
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

/** The project as the renderer sees it `t` seconds in: every sticker layer becomes its own plain layers. */
export function expandStickers(p: Project, t: number): Project {
  if (!p.layers.some((l) => l.kind === 'sticker')) return p;
  return { ...p, layers: p.layers.flatMap((l) => (l.kind === 'sticker' ? partsAt(l)[stickerFrame(l, t)] : [l])) };
}

/** Which frame each animated sticker shows `t` seconds in ('' when none animates). Pure. */
export function stickerKeyAt(p: Project, t: number): string {
  let k = '';
  for (const l of p.layers) if (l.kind === 'sticker' && l.count > 1) k += `${stickerFrame(l, t)},`;
  return k;
}

/** One loop of each animated sticker, in 24 fps video frames. Pure. */
export function stickerLoops(p: Project): number[] {
  return p.layers.flatMap((l) => (l.kind === 'sticker' && l.count > 1 ? [Math.max(1, Math.round((l.count * 24) / l.fps))] : []));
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
