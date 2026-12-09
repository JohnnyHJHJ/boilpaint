import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { VIDEO_FPS, type Project, type Timing } from '../model/types';
import type { AssetCache } from '../render/brushes';
import { ContextLostError, exportCompositor } from './mp4';

/** GIFs are scaled down to this on the long side: bigger ones get slow to make and heavy to send. */
export const GIF_MAX_SIDE = 1080;
/** Pixels sampled (across all frames) to choose the shared 256-color palette. */
const PALETTE_SAMPLE = 600_000;

/** Output size: the canvas, scaled down to fit GIF_MAX_SIDE. Pure. */
export function gifSize(w: number, h: number): [number, number] {
  const k = Math.min(1, GIF_MAX_SIDE / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/**
 * Per-frame delays in 1/100 s for one boil loop (GIF delays are whole hundredths). Each boil frame holds `hold` frames at
 * 24 fps; rounding is spread so the loop keeps its true length (e.g. on 3s: 12, 13, 12 … ≈ 12.5 each). Pure.
 */
export function gifDelays(t: Timing): number[] {
  const per = (t.hold * 100) / VIDEO_FPS;
  const frames = Math.max(1, Math.floor(t.frames));
  const out: number[] = [];
  for (let i = 0; i < frames; i++) out.push(Math.max(2, Math.round((i + 1) * per) - Math.round(i * per)));
  return out;
}

const abortError = () => new DOMException('Export cancelled', 'AbortError');
const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * One boil loop as an endlessly looping GIF: one image per boil frame, sharing one palette (so colors don't flicker).
 * Rejects with an AbortError when `signal` aborts.
 */
export async function exportGif(p: Project, assets: AssetCache, onProgress: (f: number) => void, signal: AbortSignal): Promise<Blob> {
  if (signal.aborted) throw abortError();
  const delays = gifDelays(p.timing);
  const [w, h] = gifSize(p.width, p.height);
  const { gl, comp } = exportCompositor(p, assets);
  const pixels: Uint8ClampedArray[] = [];
  try {
    const out = new OffscreenCanvas(w, h);
    const ctx = out.getContext('2d', { willReadFrequently: true, alpha: false })!;
    ctx.imageSmoothingQuality = 'high';
    for (let f = 0; f < delays.length; f++) {
      if (signal.aborted) throw abortError();
      comp.render(f, null);
      if (comp.isLost()) throw new ContextLostError();
      const bmp = gl.transferToImageBitmap();
      ctx.fillStyle = p.background;
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bmp, 0, 0, w, h);
      bmp.close();
      pixels.push(ctx.getImageData(0, 0, w, h).data);
      onProgress(((f + 1) / delays.length) * 0.4);
      await nextTask();
    }
  } finally {
    comp.dispose();
  }

  // One palette for the whole loop, from pixels spread evenly over every frame.
  const total = w * h * pixels.length;
  const step = Math.max(1, Math.floor(total / PALETTE_SAMPLE));
  const sample = new Uint8Array(Math.ceil(total / step) * 4);
  let n = 0;
  for (let i = 0; i < total; i += step) {
    const px = pixels[Math.floor(i / (w * h))], o = (i % (w * h)) * 4;
    sample[n++] = px[o]; sample[n++] = px[o + 1]; sample[n++] = px[o + 2]; sample[n++] = 255;
  }
  const palette = quantize(sample.subarray(0, n), 256, { format: 'rgb565' });
  if (signal.aborted) throw abortError();

  const enc = GIFEncoder();
  for (let f = 0; f < pixels.length; f++) {
    if (signal.aborted) throw abortError();
    const index = applyPalette(pixels[f], palette, 'rgb565');
    enc.writeFrame(index, w, h, { palette: f === 0 ? palette : undefined, delay: delays[f] * 10, repeat: 0 });
    pixels[f] = new Uint8ClampedArray(0); // let it go
    onProgress(0.4 + ((f + 1) / delays.length) * 0.6);
    await nextTask();
  }
  enc.finish();
  return new Blob([enc.bytes() as BlobPart], { type: 'image/gif' });
}
