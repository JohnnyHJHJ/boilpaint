import { expandStickers, stickerKeyAt } from '../model/sticker';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { animFrameAt, animOf, atFrame, exportLoopFrames, frameCount } from '../model/anim';
import { videoAssetsAt } from '../model/video';
import { boilFrameAt, slowestBoil } from '../model/timing';
import { VIDEO_FPS, type Project } from '../model/types';
import type { AssetCache } from '../render/brushes';
import { ContextLostError, exportCompositor } from './mp4';

/** GIFs are scaled down to this on the long side: bigger ones get slow to make and heavy to send. */
export const GIF_MAX_SIDE = 1080;
/** More images than this and a GIF gets too heavy to be worth it (MP4 is the answer then). */
export const GIF_MAX_IMAGES = 600;
/** Pixels sampled (across a few frames) to choose the shared 256-color palette. */
const PALETTE_SAMPLE = 600_000;
/** Rendered images kept while encoding (each is shown again later in the loop). */
const KEEP_BYTES = 96 * 1024 * 1024;

/** Output size: the canvas, scaled down to fit GIF_MAX_SIDE. Pure. */
export function gifSize(w: number, h: number): [number, number] {
  const k = Math.min(1, GIF_MAX_SIDE / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

export interface GifImage { cel: number; boil: number; sk: string /* animated stickers' frames */; t: number /* seconds */; delay: number /* 1/100 s */ }

/**
 * One full loop (boil and animation together) as GIF images: one per change of what's shown, each held for its
 * share of the loop in whole hundredths. Rounding is spread so the loop keeps its true length (on 3s ≈ 12, 13, 12 …). Pure.
 */
export function gifImages(p: Project): GifImage[] {
  const loop = exportLoopFrames(p);
  const anim = animOf(p), cels = frameCount(p);
  const out: GifImage[] = [];
  let start = 0;
  const cs = (v: number) => Math.round((v * 100) / VIDEO_FPS);
  for (let v = 0; v <= loop; v++) {
    const cel = cels > 1 ? animFrameAt(v, anim) : 0;
    const boil = boilFrameAt(v, p.timing, slowestBoil(p.layers));
    const sk = stickerKeyAt(p, v / VIDEO_FPS);
    const last = out[out.length - 1];
    if (v === loop || (v > start && (cel !== last?.cel || boil !== last?.boil || sk !== last?.sk))) {
      out[out.length - 1].delay = Math.max(2, cs(v) - cs(start));
      start = v;
    }
    if (v < loop && v === start) out.push({ cel, boil, sk, t: v / VIDEO_FPS, delay: 0 });
  }
  return out;
}

const abortError = () => new DOMException('Export cancelled', 'AbortError');
const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));

/** One full loop as an endlessly looping GIF, sharing one palette (so colors don't flicker). Rejects with AbortError on abort. */
export async function exportGif(p: Project, assets: AssetCache, onProgress: (f: number) => void, signal: AbortSignal, opts: { transparent?: boolean } = {}): Promise<Blob> {
  const clear = !!opts.transparent; // see-through: one palette entry stays fully transparent
  if (signal.aborted) throw abortError();
  const images = gifImages(p);
  if (images.length > GIF_MAX_IMAGES) throw new Error('GIF too long');
  const [w, h] = gifSize(p.width, p.height);
  await assets.ensure?.(videoAssetsAt(p, 0));
  const { gl, comp } = exportCompositor(p, assets);
  const out = new OffscreenCanvas(w, h);
  const ctx = out.getContext('2d', { willReadFrequently: true, alpha: clear })!;
  ctx.imageSmoothingQuality = 'high';
  const cache = new Map<string, Uint8ClampedArray>(); // cel × boil -> pixels, least recently used first
  const keep = Math.max(2, Math.floor(KEEP_BYTES / (w * h * 4)));
  let shown = '0|';
  const pixelsOf = async ({ cel, boil, sk, t }: GifImage): Promise<Uint8ClampedArray> => {
    const key = `${cel}|${boil}|${sk}`;
    const hit = cache.get(key);
    if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
    if (`${cel}|${sk}` !== shown) { await assets.ensure?.(videoAssetsAt(p, cel)); comp.setProject(expandStickers(atFrame(p, cel), t), assets); shown = `${cel}|${sk}`; }
    comp.render(boil, null, { cel, sheet: true });
    if (comp.isLost()) throw new ContextLostError();
    const bmp = gl.transferToImageBitmap();
    if (clear) ctx.clearRect(0, 0, w, h);
    else { ctx.fillStyle = p.background; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const px = ctx.getImageData(0, 0, w, h).data;
    cache.set(key, px);
    while (cache.size > keep) cache.delete(cache.keys().next().value!);
    return px;
  };
  try {
    // One palette for the whole loop, from pixels spread over up to 8 images.
    const picks = Array.from(new Set(Array.from({ length: Math.min(8, images.length) }, (_, i) => Math.floor((i * images.length) / Math.min(8, images.length)))));
    const per = Math.max(1, Math.floor((w * h * picks.length) / PALETTE_SAMPLE));
    const sample = new Uint8Array(Math.ceil((w * h) / per) * 4 * picks.length);
    let n = 0;
    for (const i of picks) {
      const px = await pixelsOf(images[i]);
      for (let k = 0; k < w * h; k += per) { const o = k * 4; sample[n++] = px[o]; sample[n++] = px[o + 1]; sample[n++] = px[o + 2]; sample[n++] = clear ? px[o + 3] : 255; }
      if (signal.aborted) throw abortError();
      await nextTask();
    }
    const fmt = clear ? 'rgba4444' : 'rgb565';
    const palette = quantize(sample.subarray(0, n), 256, clear ? { format: fmt, oneBitAlpha: true } : { format: fmt });
    const clearIndex = clear ? palette.findIndex((c) => c[3] === 0) : -1; // -1: nothing see-through after all
    onProgress(0.1);

    const enc = GIFEncoder();
    for (let i = 0; i < images.length; i++) {
      if (signal.aborted) throw abortError();
      const im = images[i];
      const index = applyPalette(await pixelsOf(im), palette, fmt);
      enc.writeFrame(index, w, h, {
        palette: i === 0 ? palette : undefined, delay: im.delay * 10, repeat: 0,
        ...(clearIndex >= 0 ? { transparent: true, transparentIndex: clearIndex, dispose: 2 } : {}),
      });
      onProgress(0.1 + ((i + 1) / images.length) * 0.9);
      await nextTask();
    }
    enc.finish();
    return new Blob([enc.bytes() as BlobPart], { type: 'image/gif' });
  } finally {
    comp.dispose();
  }
}
