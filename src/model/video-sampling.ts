import { MAX_ANIM_FRAMES } from './anim';
import { fitImageSize, placeSize, type PlaceMode } from './presets';
import type { AnimFps } from './types';

/** The clip times (seconds) sampled for a trim of start..end at `fps`, at most `max`. Empty when nothing fits. */
export function sampleTimes(start: number, end: number, fps: AnimFps, max = MAX_ANIM_FRAMES): number[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 1 / fps) return [];
  const out: number[] = [];
  for (let i = 0; out.length < max; i++) {
    const t = start + i / fps;
    if (t >= end - 1e-9) break;
    out.push(t);
  }
  return out;
}

/** The latest end the trim may have: the clip's end, or `max` frames' worth after start. */
export function maxEnd(start: number, fps: AnimFps, duration: number, max = MAX_ANIM_FRAMES): number {
  return Math.min(duration, start + max / fps);
}

/**
 * Frame size for a clip of w x h (stored with `rotation`): the size it shows at on the canvas under `mode`, but never
 * bigger than the clip itself (an enlarged clip is decoded at its own size and drawn bigger).
 */
export function sampleSize(w: number, h: number, rotation: 0 | 90 | 180 | 270, canvasW: number, canvasH: number,
  mode: PlaceMode = 'original'): [number, number] {
  const [dw, dh] = rotation === 90 || rotation === 270 ? [h, w] : [w, h];
  if (mode === 'original') return fitImageSize(dw, dh, canvasW, canvasH);
  // Capped at the canvas's long side: a Fill picture is mostly off the canvas, so more pixels only cost memory.
  const k = Math.min(1, placeSize(dw, dh, canvasW, canvasH, mode).w / dw, Math.max(canvasW, canvasH) / Math.max(dw, dh));
  return [Math.round(dw * k), Math.round(dh * k)];
}

/** Rough storage for `frames` JPEG frames of w x h. */
export const estimateBytes = (frames: number, w: number, h: number): number => Math.round(frames * w * h * 0.08);

/** Where the trim may start: never past the last whole frame, never before 0 (a clip shorter than one frame). */
export const clampStart = (value: number, duration: number, fps: AnimFps): number =>
  Math.max(0, Math.min(value, duration - 1 / fps));

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|3gp|avi)$/i;
/** Some Android pickers give video files no type: fall back to the name. */
export function isVideoFile(f: { type: string; name?: string }): boolean {
  return f.type ? f.type.startsWith('video/') : VIDEO_EXT.test(f.name ?? '');
}
