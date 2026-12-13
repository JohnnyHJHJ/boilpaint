export const CANVAS_PRESETS: { label: string; w: number; h: number }[] = [
  { label: '16:9', w: 1920, h: 1080 },
  { label: '9:16', w: 1080, h: 1920 },
  { label: '4:3', w: 1440, h: 1080 },
  { label: '3:4', w: 1080, h: 1440 },
  { label: '1:1', w: 1080, h: 1080 },
  { label: '4:5 Insta', w: 1080, h: 1350 }, // Instagram's tallest post
  { label: '1.91:1 Insta', w: 1080, h: 566 }, // Instagram's widest post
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

/** How an imported picture or video sits on the canvas. */
export type PlaceMode = 'fit' | 'fill' | 'original';
export const PLACE_LABELS: Record<PlaceMode, string> = { fit: 'Fit', fill: 'Fill', original: 'Original size' };

/**
 * Size and top-left of a picture of iw x ih on a cw x ch canvas, centered. fit: the whole picture shows (enlarged or
 * shrunk); fill: covers the canvas, edges hang over; original: as is, only shrunk when bigger than the canvas.
 */
export function placeSize(iw: number, ih: number, cw: number, ch: number, mode: PlaceMode): { w: number; h: number; x: number; y: number } {
  const fit = Math.min(cw / iw, ch / ih);
  const scale = mode === 'fill' ? Math.max(cw / iw, ch / ih) : mode === 'fit' ? fit : Math.min(1, fit);
  const w = Math.round(iw * scale), h = Math.round(ih * scale);
  return { w, h, x: Math.round((cw - w) / 2), y: Math.round((ch - h) / 2) };
}

/** A canvas the shape of an iw x ih picture, sized like the presets (long side 1920). */
export function matchCanvasSize(iw: number, ih: number): [number, number] {
  const k = 1920 / Math.max(iw, ih);
  return clampCanvasSize(iw * k, ih * k);
}
