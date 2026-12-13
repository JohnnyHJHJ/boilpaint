import { VIDEO_FPS, type BoilSpeed, type Layer, type Timing } from './types';

export const DEFAULT_TIMING: Timing = { hold: 3, frames: 3 };

/** Video frames in one full boil loop; `slow`: the slowest layer's factor (slowestBoil), which stretches the loop. */
export function loopVideoFrames(t: Timing, slow = 1): number {
  return t.hold * t.frames * slow;
}

/** Which boil step (0..frames*slow-1) is shown at a given video frame. With every layer at full speed it is the boil frame. */
export function boilFrameAt(videoFrame: number, t: Timing, slow = 1): number {
  return Math.floor(videoFrame / t.hold) % (t.frames * slow);
}

const SLOW: Record<BoilSpeed, number> = { half: 2, quarter: 4, still: 1 };

/** How many times longer the boil loop runs so the slowest visible layer gets through all its shapes (1, 2 or 4). Pure. */
export function slowestBoil(layers: readonly Layer[]): number {
  let k = 1;
  for (const l of layers) {
    if (!l.visible) continue;
    if (l.kind === 'drawing' && l.boilSpeed) k = Math.max(k, SLOW[l.boilSpeed]);
    if (l.kind === 'sticker') for (const part of l.layers) if (part.visible && part.kind === 'drawing' && part.boilSpeed) k = Math.max(k, SLOW[part.boilSpeed]);
  }
  return k;
}

/** Round a requested length to a whole number of loops (at least one). `t` is the boil timing or a loop length in video frames. */
export function roundExportLength(seconds: number, t: Timing | number): { frames: number; seconds: number } {
  const loop = typeof t === 'number' ? Math.max(1, t) : loopVideoFrames(t);
  const loops = Math.max(1, Math.round((seconds * VIDEO_FPS) / loop));
  const frames = loops * loop;
  return { frames, seconds: frames / VIDEO_FPS };
}

/** The boil frame (0..frames-1) a layer shows on boil step `fi`: slower layers hold each shape for 2 or 4 steps. */
export function layerBoilFrame(fi: number, speed: BoilSpeed | undefined, frames: number): number {
  if (speed === 'still') return 0;
  const k = speed === 'half' ? 2 : speed === 'quarter' ? 4 : 1;
  return Math.floor(fi / k) % frames;
}
