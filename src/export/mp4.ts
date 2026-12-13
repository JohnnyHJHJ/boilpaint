import { expandStickers, stickerKeyAt } from '../model/sticker';
import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, canEncodeVideo } from 'mediabunny';
import { evenSize } from '../model/presets';
import { animFrameAt, animHold, animOf, atFrame, exportLoopFrames, frameCount } from '../model/anim';
import { videoAssetsAt } from '../model/video';
import { boilFrameAt, roundExportLength, slowestBoil } from '../model/timing';
import { VIDEO_FPS, type Project } from '../model/types';
import type { AssetCache } from '../render/brushes';
import { Compositor } from '../render/compositor';

export { saveOrShare } from '../ui/share';

/** Estimated file size cap for an export (the file is built in memory). */
export const MAX_FILE_BYTES = 300e6;
/** Bitrate floor for very long exports, bits/s. */
export const MIN_BITRATE = 1e6;
/** Rendered boil frames are all kept during an export while they fit in this many bytes; beyond it only 2 are. */
export const FRAME_CACHE_BYTES = 128 * 1024 * 1024;

/** How many rendered boil frames an export keeps: all of them while they fit FRAME_CACHE_BYTES, else 2. Pure. */
export function frameCacheSize(frames: number, width: number, height: number): number {
  return frames * width * height * 4 <= FRAME_CACHE_BYTES ? frames : Math.min(frames, 2);
}

/** The GPU dropped the export's GL context (Android does this under memory pressure): the frames would be blank. */
export class ContextLostError extends Error {
  constructor() { super('The graphics context was lost'); this.name = 'ContextLostError'; }
}

export interface ExportPlan { frames: number; seconds: number; width: number; height: number; bitrate: number }

/** What an export of `seconds` will be: whole loops, even-sized frames, a bitrate for the size. Pure. */
export function planExport(p: Project, seconds: number): ExportPlan {
  const { frames, seconds: s } = roundExportLength(seconds, exportLoopFrames(p));
  const [width, height] = evenSize(p.width, p.height);
  const quality = Math.min(12e6, Math.max(2e6, width * height * VIDEO_FPS * 0.12));
  // The whole file sits in memory (BufferTarget, then the Blob): long videos get softer instead of crashing the tab.
  const bitrate = Math.round(Math.max(MIN_BITRATE, Math.min(quality, (MAX_FILE_BYTES * 8) / s))); // encoders want whole bits/s
  return { frames, seconds: s, width, height, bitrate };
}

/** Whether this browser can encode an H.264 MP4 of the plan's size. */
export async function canExportMp4(plan: ExportPlan): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  try {
    return await canEncodeVideo('avc', { width: plan.width, height: plan.height, quality: new Quality({ bitrate: plan.bitrate }), frameRate: VIDEO_FPS });
  } catch (e) {
    console.warn('avc encoder check failed', e);
    return false;
  }
}

/**
 * Hardware H.264 encoders (seen with Chrome on Windows) write a green last column when the width isn't a multiple of 8.
 * For such widths prefer the software encoder when this browser has one; otherwise take what there is.
 */
async function pickAcceleration(plan: ExportPlan): Promise<'prefer-software' | 'no-preference'> {
  if (plan.width % 8 === 0) return 'no-preference';
  try {
    const ok = await canEncodeVideo('avc', { width: plan.width, height: plan.height, quality: new Quality({ bitrate: plan.bitrate }), frameRate: VIDEO_FPS, hardwareAcceleration: 'prefer-software' });
    return ok ? 'prefer-software' : 'no-preference';
  } catch {
    return 'no-preference';
  }
}

const abortError = () => new DOMException('Export cancelled', 'AbortError');
const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));

/** A dedicated full-size compositor (its own GL context) for the project. Dispose it when done. */
export function exportCompositor(p: Project, assets: AssetCache): { gl: OffscreenCanvas; comp: Compositor } {
  const gl = new OffscreenCanvas(p.width, p.height); // view null renders 1:1 only at this exact buffer size
  const comp = new Compositor(gl);
  try { comp.setProject(expandStickers(atFrame(p, 0), 0), assets); } catch (e) { comp.dispose(); throw e; } // e.g. over the GPU texture limit
  if (comp.isLost()) { comp.dispose(); throw new ContextLostError(); }
  return { gl, comp };
}

/**
 * Encode `seconds` (rounded to whole loops) of the project as a looping H.264 MP4.
 * Each distinct boil frame is rendered once and reused while the cache holds it (see frameCacheSize; it is re-rendered
 * otherwise, identically), so frame N and frame 0 of the next loop match exactly.
 * Rejects with an AbortError when `signal` aborts.
 */
export async function exportMp4(p: Project, assets: AssetCache, seconds: number,
  onProgress: (f: number) => void, signal: AbortSignal): Promise<Blob> {
  if (signal.aborted) throw abortError();
  const plan = planExport(p, seconds);
  const frames = Math.max(1, Math.floor(p.timing.frames)) * slowestBoil(p.layers);
  const slow = slowestBoil(p.layers);
  const anim = animOf(p), cels = frameCount(p);
  const keep = frameCacheSize(frames * cels, p.width, p.height);
  const bitmaps = new Map<string, ImageBitmap>(); // animation frame × boil frame × sticker frames -> render, least recently used first
  let shown = '0|'; // the animation frame (and sticker frames) the export compositor holds
  let comp: Compositor | null = null;
  let output: Output | null = null;
  let started = false;
  try {
    await assets.ensure?.(videoAssetsAt(p, 0));
    const ex = exportCompositor(p, assets);
    comp = ex.comp;
    const frameCanvas = new OffscreenCanvas(plan.width, plan.height);
    const ctx = frameCanvas.getContext('2d', { alpha: false })!;

    const hardwareAcceleration = await pickAcceleration(plan);
    if (signal.aborted) throw abortError();
    output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const source = new CanvasSource(frameCanvas, { codec: 'avc', quality: new Quality({ bitrate: plan.bitrate }), hardwareAcceleration });
    output.addVideoTrack(source, { frameRate: VIDEO_FPS });
    await output.start();
    started = true;

    let lastYield = performance.now();
    for (let f = 0; f < plan.frames; f++) {
      if (signal.aborted) throw abortError();
      const bf = boilFrameAt(f, p.timing, slow);
      const cel = cels > 1 ? animFrameAt(f, anim) : 0;
      const t = f / VIDEO_FPS, sk = stickerKeyAt(p, t);
      const key = `${cel}|${bf}|${sk}`;
      let bmp = bitmaps.get(key);
      if (bmp) { bitmaps.delete(key); bitmaps.set(key, bmp); }
      else {
        if (`${cel}|${sk}` !== shown) { await assets.ensure?.(videoAssetsAt(p, cel)); comp.setProject(expandStickers(atFrame(p, cel), t), assets); shown = `${cel}|${sk}`; }
        comp.render(bf, null, { cel, sheet: true });
        if (comp.isLost()) throw new ContextLostError();
        bmp = ex.gl.transferToImageBitmap();
        bitmaps.set(key, bmp);
        while (bitmaps.size > keep) {
          const [old, b] = bitmaps.entries().next().value!;
          b.close();
          bitmaps.delete(old);
        }
      }
      ctx.fillStyle = p.background;
      ctx.fillRect(0, 0, plan.width, plan.height); // the odd-size padding row/column gets the background
      ctx.drawImage(bmp, 0, 0);
      await source.add(f / VIDEO_FPS, 1 / VIDEO_FPS);
      onProgress((f + 1) / plan.frames);
      if (performance.now() - lastYield > 30) { await nextTask(); lastYield = performance.now(); } // let the progress bar paint
    }
    if (signal.aborted) throw abortError();
    await output.finalize();
    const target = output.target as BufferTarget;
    const blob = new Blob([target.buffer!], { type: 'video/mp4' });
    target.buffer = null; // drop the encoder-side copy now so only the Blob stays alive
    output = null;
    return blob;
  } catch (e) {
    if (output && started && output.state !== 'finalized' && output.state !== 'canceled') {
      try { await output.cancel(); } catch { /* already failing */ }
    }
    throw signal.aborted ? abortError() : e;
  } finally {
    for (const b of bitmaps.values()) b.close();
    comp?.dispose();
  }
}

/** One boil frame (of animation frame `cel`) of the project at full size as a PNG. */
export async function exportPng(p: Project, assets: AssetCache, boilFrame = 0, cel = 0): Promise<Blob> {
  await assets.ensure?.(videoAssetsAt(p, cel));
  const { gl, comp } = exportCompositor(p, assets);
  try {
    if (cel) comp.setProject(expandStickers(atFrame(p, cel), (cel * animHold(animOf(p))) / VIDEO_FPS), assets);
    comp.render(boilFrame, null, { cel, sheet: true });
    if (comp.isLost()) throw new ContextLostError();
    const bmp = gl.transferToImageBitmap();
    const out = new OffscreenCanvas(p.width, p.height);
    const ctx = out.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    return await out.convertToBlob({ type: 'image/png' });
  } finally {
    comp.dispose();
  }
}
