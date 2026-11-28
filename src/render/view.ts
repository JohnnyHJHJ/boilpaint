/** Screen = rotate(rotation) · scale · canvas + (tx, ty). Screen units are the GL canvas's drawing-buffer pixels. */
export interface View { scale: number; tx: number; ty: number; rotation: number }

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 8;

/** Fit the whole canvas inside the screen with `margin` px on the tighter axis, centered, unrotated. */
export function fitView(canvasW: number, canvasH: number, screenW: number, screenH: number, margin = 40): View {
  const s = Math.min((screenW - 2 * margin) / canvasW, (screenH - 2 * margin) / canvasH);
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
  return { scale, tx: (screenW - canvasW * scale) / 2, ty: (screenH - canvasH * scale) / 2, rotation: 0 };
}

export function canvasToScreen(v: View, x: number, y: number): [number, number] {
  const c = Math.cos(v.rotation) * v.scale, s = Math.sin(v.rotation) * v.scale;
  return [c * x - s * y + v.tx, s * x + c * y + v.ty];
}

export function screenToCanvas(v: View, x: number, y: number): [number, number] {
  const dx = x - v.tx, dy = y - v.ty;
  const c = Math.cos(v.rotation) / v.scale, s = Math.sin(v.rotation) / v.scale;
  return [c * dx + s * dy, -s * dx + c * dy];
}

/** Multiply the scale by `factor` (clamped 0.1..8) keeping screen point (sx, sy) over the same canvas point. */
export function zoomAround(v: View, factor: number, sx: number, sy: number): View {
  const [cx, cy] = screenToCanvas(v, sx, sy);
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
  const next: View = { scale, tx: 0, ty: 0, rotation: v.rotation };
  const [px, py] = canvasToScreen(next, cx, cy);
  next.tx = sx - px;
  next.ty = sy - py;
  return next;
}
