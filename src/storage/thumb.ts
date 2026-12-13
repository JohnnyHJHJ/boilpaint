import { bakeShift, expandStickers } from '../model/sticker';
import { paperScale, paperTile } from '../render/paper';
import { atFrame } from '../model/anim';
import { isPicture, type Item, type Mat2D, type Project } from '../model/types';
import { mergeLayout } from '../model/merge';
import { drawOp } from '../render/torn';
import type { AssetCache } from '../render/brushes';

export const THUMB_LONG_SIDE = 256;
/** Idle thumbnails wait for this long without pen or touch activity... */
export const THUMB_IDLE_MS = 3000;
/** ...and come at most this often. */
export const THUMB_MIN_GAP_MS = 30000;

/** Thumbnail size for a w×h canvas: at most THUMB_LONG_SIDE on the long side, never upscaled. */
export function thumbSize(w: number, h: number): { w: number; h: number; k: number } {
  const k = Math.min(1, THUMB_LONG_SIDE / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)), k };
}

/** Whether to make an idle thumbnail now. Pure. */
export function idleThumbDue(s: { dirty: boolean; now: number; lastActivity: number; thumbAt: number }): boolean {
  return s.dirty && s.now - s.lastActivity >= THUMB_IDLE_MS && s.now - s.thumbAt >= THUMB_MIN_GAP_MS;
}

const scaled = (m: Mat2D, k: number): Mat2D => [m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4] * k, m[5] * k];

/**
 * A small still of the project (no boil) as a PNG, drawn with Canvas 2D straight from the items at thumbnail size:
 * no GL context, no full-size rasters. Each drawing layer is drawn on its own canvas first so its eraser strokes
 * only cut that layer, then composited with the layer's opacity.
 */
export async function makeThumb(p: Project, assets: AssetCache): Promise<Blob | undefined> {
  try {
    const { w, h, k } = thumbSize(p.width, p.height);
    const out = new OffscreenCanvas(w, h);
    const g = out.getContext('2d')!;
    g.fillStyle = p.background;
    g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    const first = expandStickers(atFrame(p, 0), 0);
    // Video frames are decoded on demand: make sure the first one is loaded, or the thumbnail goes without the footage.
    const pics = first.layers.filter((l) => l.visible && isPicture(l) && !assets.get(l.asset)).map((l) => (l as { asset: string }).asset);
    if (pics.length) await assets.ensure?.(pics);
    paintLayers(g, first, k, w, h, assets); // an animation's thumbnail is its first frame
    if (p.paper && p.paper.strength > 0) {
      try {
        const pat = g.createPattern(paperTile(p.paper.type), 'repeat');
        if (pat) {
          const s = k * paperScale(p.width, p.height);
          pat.setTransform(new DOMMatrix([s, 0, 0, s, 0, 0]));
          g.setTransform(1, 0, 0, 1, 0, 0);
          g.globalCompositeOperation = 'multiply';
          g.globalAlpha = Math.min(100, p.paper.strength) / 100;
          g.fillStyle = pat;
          g.fillRect(0, 0, w, h);
        }
      } catch { /* the thumbnail just goes without paper */ }
    }
    return await out.convertToBlob({ type: 'image/png' });
  } catch (e) {
    console.error('thumbnail failed', e);
    return undefined;
  }
}

/** Small pictures of single layers for the timeline's frame pictures: by item list (or moved sticker piece), then by
 * picture size. They live as long as the items they show. */
const layerPics = new WeakMap<object, Map<string, OffscreenCanvas>>();
/** Two-tone pieces whose middle blends with what is under it (they must be painted straight onto the picture). */
const blends = (items: Item[]): boolean => items.some((it) => (it.kind === 'stroke' || it.kind === 'shape') && !!it.inside && it.inside.blend !== 'normal');

/**
 * Draws a frame view's layers small onto g (k = thumbnail scale). Pictures not loaded yet are left out.
 * keep: keep a picture of each layer, so later pictures of frames sharing a layer (a still background, a sticker's
 * frame) only paint what changes (for the timeline, which paints every frame).
 */
export function paintLayers(g: OffscreenCanvasRenderingContext2D, view: Project, k: number, w: number, h: number, assets: AssetCache, keep = false): void {
  let layerCanvas: OffscreenCanvas | null = null;
  const size = `${k},${w},${h}`;
  for (const l0 of view.layers) {
    if (keep && l0.kind === 'drawing' && l0.visible && l0.opacity > 0) {
      const hit = layerPics.get(l0.shift ? l0 : l0.items)?.get(size);
      if (hit) { g.save(); g.globalAlpha = l0.opacity; g.drawImage(hit, 0, 0); g.restore(); continue; }
    }
    const l = bakeShift(l0); // a sticker piece on a path
    if (!l.visible || l.opacity <= 0 || l.kind === 'sticker') continue; // stickers come expanded
    if (isPicture(l)) {
      const bmp = assets.get(l.asset);
      if (!bmp) continue;
      g.save();
      g.globalAlpha = l.opacity;
      const t = scaled(l.transform, k);
      g.setTransform(t[0], t[1], t[2], t[3], t[4], t[5]);
      g.drawImage(bmp, 0, 0, l.w, l.h);
      g.restore();
      continue;
    }
    if (l.items.length === 0) continue;
    // Not kept: two-tone blends (they must reach the layers below) and fills whose picture is still loading.
    const keepKey: object | null = !keep || blends(l.items) || l.items.some((it) => it.kind === 'fill' && !assets.get(it.mask))
      ? null : l0.kind === 'drawing' && l0.shift ? l0 : l.items;
    const ops = mergeLayout(l.items.map((it) => ({ ...it, transform: scaled(it.transform, k) })));
    if (keepKey) {
      const c = new OffscreenCanvas(w, h);
      const cg = c.getContext('2d')!;
      for (const op of ops) drawOp(cg, op, assets);
      let m = layerPics.get(keepKey);
      if (!m) { m = new Map(); layerPics.set(keepKey, m); }
      if (m.size >= 2) m.delete(m.keys().next().value!); // the strip's and the gallery's sizes
      m.set(size, c);
      g.save(); g.globalAlpha = l.opacity; g.drawImage(c, 0, 0); g.restore();
      continue;
    }
    // Straight onto the picture (so a two-tone blend reaches the layers below, as on the canvas) only when nothing in
    // the layer cuts: an eraser or an effect fill drawn there would cut the layers below and the paper too.
    const cuts = l.items.some((it) => it.kind === 'erase' || (it.kind === 'fill' && it.effect));
    if (l.opacity >= 1 && !cuts) { for (const op of ops) drawOp(g, op, assets); continue; }
    layerCanvas ??= new OffscreenCanvas(w, h);
    const lg = layerCanvas.getContext('2d')!;
    lg.setTransform(1, 0, 0, 1, 0, 0);
    lg.clearRect(0, 0, w, h);
    for (const op of ops) drawOp(lg, op, assets);
    g.save();
    g.globalAlpha = l.opacity;
    g.drawImage(layerCanvas, 0, 0);
    g.restore();
  }
}

/** A small picture of animation frame f (long side `longSide` px) for the timeline. No paper, no boil. */
export function frameThumb(p: Project, f: number, assets: AssetCache, longSide = 96): OffscreenCanvas {
  const k = Math.min(1, longSide / Math.max(p.width, p.height));
  const w = Math.max(1, Math.round(p.width * k)), h = Math.max(1, Math.round(p.height * k));
  const out = new OffscreenCanvas(w, h);
  const g = out.getContext('2d')!;
  g.fillStyle = p.background;
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = 'medium';
  paintLayers(g, expandStickers(atFrame(p, f), f / (p.anim?.fps ?? 8)), k, w, h, assets, true);
  return out;
}
