import { distToSegment, itemBounds, itemPolylines, mul, scaleOf, pointInPolygon, segmentsIntersect } from './geometry';
import type { DrawingLayer, Mat2D } from './types';

function polyArea(poly: number[]): number {
  const n = Math.floor(poly.length / 2);
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += poly[j * 2] * poly[i * 2 + 1] - poly[i * 2] * poly[j * 2 + 1];
  return Math.abs(a) / 2;
}

/** Ids of items selected by a lasso polygon (or a tap if it is tiny). Topmost = highest index. Erase items are never selected. */
export function lassoSelect(layer: DrawingLayer, poly: number[], tapRadius = 12): string[] {
  const n = Math.floor(poly.length / 2);
  if (n < 2) return [];

  if (n < 3 || polyArea(poly) < 64) {
    let tx = 0, ty = 0;
    for (let i = 0; i < n; i++) { tx += poly[i * 2]; ty += poly[i * 2 + 1]; }
    tx /= n; ty /= n;
    for (let k = layer.items.length - 1; k >= 0; k--) {
      const it = layer.items[k];
      if (it.kind === 'erase') continue;
      if (it.kind === 'fill') {
        const b = itemBounds(it);
        if (tx >= b.x && tx <= b.x + b.w && ty >= b.y && ty <= b.y + b.h) return [it.id];
        continue;
      }
      const reach = tapRadius + (it.size / 2) * scaleOf(it.transform);
      for (const pl of itemPolylines(it)) {
        if (pl.length === 2 && Math.hypot(tx - pl[0], ty - pl[1]) <= reach) return [it.id];
        for (let i = 0; i + 3 < pl.length; i += 2) {
          if (distToSegment(tx, ty, pl[i], pl[i + 1], pl[i + 2], pl[i + 3]) <= reach) return [it.id];
        }
      }
    }
    return [];
  }

  const ids: string[] = [];
  for (const it of layer.items) {
    if (it.kind === 'erase') continue;
    if (it.kind === 'fill') {
      const b = itemBounds(it);
      if (pointInPolygon(b.x + b.w / 2, b.y + b.h / 2, poly)) ids.push(it.id);
      continue;
    }
    let hit = false;
    for (const pl of itemPolylines(it)) {
      for (let i = 0; i + 1 < pl.length && !hit; i += 2) if (pointInPolygon(pl[i], pl[i + 1], poly)) hit = true;
      for (let i = 0; i + 3 < pl.length && !hit; i += 2) {
        for (let j = 0; j < n; j++) {
          const k = (j + 1) % n;
          if (segmentsIntersect(pl[i], pl[i + 1], pl[i + 2], pl[i + 3], poly[j * 2], poly[j * 2 + 1], poly[k * 2], poly[k * 2 + 1])) { hit = true; break; }
        }
      }
      if (hit) break;
    }
    if (hit) ids.push(it.id);
  }
  return ids;
}

/** Pre-multiplies `m` into the transform of each listed item. Returns a new layer. */
export function transformItems(layer: DrawingLayer, ids: string[], m: Mat2D): DrawingLayer {
  const set = new Set(ids);
  return { ...layer, items: layer.items.map((it) => (set.has(it.id) ? { ...it, transform: mul(m, it.transform) } : it)) };
}

