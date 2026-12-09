import type { DrawItem, Item, Mat2D } from './types';

export interface Rect { x: number; y: number; w: number; h: number }

/** Matrix that applies `b` first, then `a`. */
export function mul(a: Mat2D, b: Mat2D): Mat2D {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function invert(m: Mat2D): Mat2D {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (det === 0) return [1, 0, 0, 1, -e, -f];
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function apply(m: Mat2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** translate(cx,cy) · m · translate(-cx,-cy) */
export function aroundPoint(m: Mat2D, cx: number, cy: number): Mat2D {
  return mul([1, 0, 0, 1, cx, cy], mul(m, [1, 0, 0, 1, -cx, -cy]));
}

/** Item geometry as polylines in canvas coordinates (flat [x0,y0,...]). Fills yield their bounds rectangle. */
export function itemPolylines(it: Item): number[][] {
  const out: number[][] = [];
  const tf = (pts: number[]) => {
    const r: number[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) { const [x, y] = apply(it.transform, pts[i], pts[i + 1]); r.push(x, y); }
    return r;
  };
  if (it.kind === 'stroke' || it.kind === 'erase') out.push(tf(it.points));
  else if (it.kind === 'shape') {
    const [ax, ay] = it.a, [bx, by] = it.b;
    if (it.shape === 'line') out.push(tf([ax, ay, bx, by]));
    else if (it.shape === 'rect') out.push(tf([ax, ay, bx, ay, bx, by, ax, by, ax, ay]));
    else {
      const cx = (ax + bx) / 2, cy = (ay + by) / 2, rx = Math.abs(bx - ax) / 2, ry = Math.abs(by - ay) / 2;
      const pts: number[] = [];
      for (let i = 0; i <= 24; i++) { const t = (i / 24) * Math.PI * 2; pts.push(cx + Math.cos(t) * rx, cy + Math.sin(t) * ry); }
      out.push(tf(pts));
    }
  } else {
    out.push(tf([it.x, it.y, it.x + it.w, it.y, it.x + it.w, it.y + it.h, it.x, it.y + it.h, it.x, it.y]));
  }
  return out;
}

/** Uniform scale factor of a transform: sqrt(|det|). */
export function scaleOf(m: Mat2D): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** Bounds after transform, including half the brush size times the transform's scale (strokes/shapes/erase; fills have no padding). */
export function itemBounds(it: DrawItem): Rect {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const pl of itemPolylines(it)) {
    for (let i = 0; i + 1 < pl.length; i += 2) {
      if (pl[i] < minX) minX = pl[i];
      if (pl[i] > maxX) maxX = pl[i];
      if (pl[i + 1] < minY) minY = pl[i + 1];
      if (pl[i + 1] > maxY) maxY = pl[i + 1];
    }
  }
  if (minX === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
  const pad = it.kind === 'fill' ? 0 : (it.size / 2) * scaleOf(it.transform);
  return { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad };
}

/** Even-odd point-in-polygon; polygon is flat [x0,y0,...], implicitly closed. */
export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  const n = Math.floor(poly.length / 2);
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i * 2], yi = poly[i * 2 + 1], xj = poly[j * 2], yj = poly[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  const v = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}
function onSeg(ax: number, ay: number, bx: number, by: number, px: number, py: number): boolean {
  return Math.min(ax, bx) <= px && px <= Math.max(ax, bx) && Math.min(ay, by) <= py && py <= Math.max(ay, by);
}

/** True if segment (a→b) intersects segment (c→d), touching included. */
export function segmentsIntersect(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const o1 = orient(ax, ay, bx, by, cx, cy), o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay), o4 = orient(cx, cy, dx, dy, bx, by);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSeg(ax, ay, bx, by, cx, cy)) return true;
  if (o2 === 0 && onSeg(ax, ay, bx, by, dx, dy)) return true;
  if (o3 === 0 && onSeg(cx, cy, dx, dy, ax, ay)) return true;
  if (o4 === 0 && onSeg(cx, cy, dx, dy, bx, by)) return true;
  return false;
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Whole-pixel box around a flat point list, grown by `pad` and clipped to the canvas; null when nothing is on it. */
export function pointsBox(pts: number[], w: number, h: number, pad = 1): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  if (x0 === Infinity) return null;
  const bx0 = Math.max(0, Math.floor(x0 - pad)), by0 = Math.max(0, Math.floor(y0 - pad));
  const bx1 = Math.min(w, Math.ceil(x1 + pad)), by1 = Math.min(h, Math.ceil(y1 + pad));
  return bx1 > bx0 && by1 > by0 ? { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 } : null;
}
