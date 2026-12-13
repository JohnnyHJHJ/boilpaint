import { VIDEO_FPS, type BoilSpeed, type Timing } from './types';

export const DEFAULT_TIMING: Timing = { hold: 3, frames: 3 };

/** Video frames in one full boil loop. */
export function loopVideoFrames(t: Timing): number {
  return t.hold * t.frames;
}

/** Which boil frame (0..frames-1) is shown at a given video frame. */
export function boilFrameAt(videoFrame: number, t: Timing): number {
  return Math.floor(videoFrame / t.hold) % t.frames;
}

/** Round a requested length to a whole number of loops (at least one). `t` is the boil timing or a loop length in video frames. */
export function roundExportLength(seconds: number, t: Timing | number): { frames: number; seconds: number } {
  const loop = typeof t === 'number' ? Math.max(1, t) : loopVideoFrames(t);
  const loops = Math.max(1, Math.round((seconds * VIDEO_FPS) / loop));
  const frames = loops * loop;
  return { frames, seconds: frames / VIDEO_FPS };
}

/** The boil frame a layer shows when the drawing is on boil frame `fi`: slower layers repeat a shape. */
export function layerBoilFrame(fi: number, speed: BoilSpeed | undefined): number {
  if (speed === 'still') return 0;
  const k = speed === 'half' ? 2 : speed === 'quarter' ? 4 : 1;
  return fi - (fi % k);
}
