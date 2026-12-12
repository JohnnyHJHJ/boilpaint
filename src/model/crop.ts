/** A crop of a picture, in its own pixels. */
export interface CropRect { x: number; y: number; w: number; h: number }
export type CropHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const fullCrop = (iw: number, ih: number): CropRect => ({ x: 0, y: 0, w: iw, h: ih });

/** The crop after dragging `handle` by (dx, dy) picture pixels: kept inside the picture and at least `min` px a side. */
export function dragCrop(r: CropRect, handle: CropHandle, dx: number, dy: number, iw: number, ih: number, min = 16): CropRect {
  if (handle === 'move') {
    return { x: Math.min(iw - r.w, Math.max(0, r.x + dx)), y: Math.min(ih - r.h, Math.max(0, r.y + dy)), w: r.w, h: r.h };
  }
  let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (handle.includes('w')) x0 = Math.min(x1 - min, Math.max(0, x0 + dx));
  if (handle.includes('e')) x1 = Math.max(x0 + min, Math.min(iw, x1 + dx));
  if (handle.includes('n')) y0 = Math.min(y1 - min, Math.max(0, y0 + dy));
  if (handle.includes('s')) y1 = Math.max(y0 + min, Math.min(ih, y1 + dy));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
