export const CANVAS_PRESETS: { label: string; w: number; h: number }[] = [
  { label: '16:9', w: 1920, h: 1080 },
  { label: '9:16', w: 1080, h: 1920 },
  { label: '4:3', w: 1440, h: 1080 },
  { label: '3:4', w: 1080, h: 1440 },
  { label: '1:1', w: 1080, h: 1080 },
];

const clamp = (v: number) => Math.min(4096, Math.max(16, Math.round(v)));

/** The canvas preset whose shape is closest to w x h (for a new drawing made from a video). */
export function closestPreset(w: number, h: number): { label: string; w: number; h: number } {
  const r = Math.log(w / h);
  return CANVAS_PRESETS.reduce((best, p) => (Math.abs(Math.log(p.w / p.h) - r) < Math.abs(Math.log(best.w / best.h) - r) ? p : best));
}

export function clampCanvasSize(w: number, h: number): [number, number] {
  return [clamp(w), clamp(h)];
}

/** Round each side up to an even number (video encoders need even sizes). */
export function evenSize(w: number, h: number): [number, number] {
  return [w + (w % 2), h + (h % 2)];
}

/** Scale to fit within max bounds, keeping aspect; never upscales. */
export function fitImageSize(iw: number, ih: number, maxW: number, maxH: number): [number, number] {
  const scale = Math.min(1, maxW / iw, maxH / ih);
  return [Math.round(iw * scale), Math.round(ih * scale)];
}
