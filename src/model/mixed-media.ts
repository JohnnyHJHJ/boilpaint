import { mulberry32 } from './rng';
import type { FillEffect, FillItem } from './types';

/** The lasso's looks, in menu order: a flat fill, then the mixed-media effects. */
export type LassoLook = 'fill' | FillEffect;
export const FILL_EFFECTS: LassoLook[] = ['fill', 'raise', 'press', 'torn'];
export const LASSO_LABELS: Record<LassoLook, string> = { fill: 'Fill', raise: 'Raise', press: 'Press in', torn: 'Torn paper' };
export const LASSO_NOTES: Record<LassoLook, string> = {
  fill: 'Draw a loop: the inside fills, solid',
  raise: 'Draw a loop: whatever is inside lifts off the page, like paper pushed up from behind',
  press: 'Draw a loop: whatever is inside is pressed into the page',
  torn: 'Draw a loop: a torn piece of paper in your color is stuck on',
};

/** How far a raised or pressed area lifts, in canvas px, for a w x h drawing. */
export function effectDepth(w: number, h: number): number {
  return Math.min(16, Math.max(3, Math.round(Math.max(w, h) / 240)));
}

/** Canvas px a fill can paint beyond its mask box (raised and torn pieces cast a shadow). Pure. */
export function fillSpill(it: FillItem): number {
  if (it.effect !== 'raise' && it.effect !== 'torn') return 1;
  const t = it.transform;
  const sc = Math.max(Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3]));
  return Math.ceil(3 * (it.depth ?? 8) * sc) + 1;
}

/** Ramer-Douglas-Peucker: drops points closer than `eps` to the line between the kept ones. Tape lays one strip per kept segment. */
export function simplifyPolyline(pts: number[], eps: number): number[] {
  const n = pts.length / 2;
  if (n <= 2) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = pts[a * 2], ay = pts[a * 2 + 1], bx = pts[b * 2], by = pts[b * 2 + 1];
    const len = Math.hypot(bx - ax, by - ay);
    let far = -1, best = eps;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i * 2], py = pts[i * 2 + 1];
      const d = len < 1e-9 ? Math.hypot(px - ax, py - ay) : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len;
      if (d > best) { best = d; far = i; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1]);
  return out;
}

/**
 * A closed loop with a torn edge: resampled every few px and pushed in and out along the edge by up to `amp`, with
 * a wandering, fibrous jitter. Deterministic for a seed. Pure.
 */
export function roughenLoop(poly: number[], amp: number, seed: number): number[] {
  const rnd = mulberry32(seed);
  const n = poly.length / 2;
  const step = Math.max(1.5, amp * 0.6);
  const out: number[] = [];
  let walk = 0;
  for (let i = 0; i < n; i++) {
    const ax = poly[i * 2], ay = poly[i * 2 + 1];
    const j = (i + 1) % n;
    const bx = poly[j * 2], by = poly[j * 2 + 1];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-9) continue;
    const nx = -(by - ay) / len, ny = (bx - ax) / len;
    for (let d = 0; d < len; d += step) {
      walk = Math.max(-1, Math.min(1, walk * 0.85 + (rnd() - 0.5) * 0.9)); // slow wander
      const jit = (rnd() - 0.5) * 0.5; // fine fibres
      const off = Math.max(-1, Math.min(1, walk + jit)) * amp;
      const t = d / len;
      out.push(ax + (bx - ax) * t + nx * off, ay + (by - ay) * t + ny * off);
    }
  }
  return out;
}

/**
 * Halftone screen: 0 at a dot's centre rising to 1 at the cell's corners, on a grid turned 45° with `cell` px
 * spacing. A pixel is inked where the stroke's coverage is above it, so dots grow where the ink is heavy. Pure.
 */
export function halftoneThreshold(x: number, y: number, cell: number): number {
  const u = (x + y) / Math.SQRT2 / cell, v = (y - x) / Math.SQRT2 / cell;
  const fu = u - Math.round(u), fv = v - Math.round(v);
  return Math.min(1, Math.hypot(fu, fv) / Math.SQRT1_2);
}

/** Halftone cell size for a brush size: a few dots across the stroke. */
export const halftoneCell = (size: number) => Math.max(3, size / 4);
