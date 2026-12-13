import { mulberry32 } from './rng';
import { DEFAULT_INSIDE } from './merge';
import { IDENTITY, type BoilSetting, type BrushId, type FillEffect, type FillItem, type Inside, type StrokeItem } from './types';

/** The lasso's looks, in menu order: a flat fill, then the mixed-media effects. */
export type LassoLook = 'fill' | FillEffect | 'tornline' | 'torntwo';
export const FILL_EFFECTS: LassoLook[] = ['fill', 'raise', 'press', 'torn', 'cut', 'collage', 'crumple', 'stamp', 'scribble'];
/** The lasso menu: the fills and effects, then the torn paper brushes as pieces. */
export const LASSO_LOOKS: LassoLook[] = [...FILL_EFFECTS, 'tornline', 'torntwo'];
export const LASSO_LABELS: Record<LassoLook, string> = {
  fill: 'Fill', raise: 'Raise', press: 'Press in', torn: 'Torn piece', cut: 'Cut paper', collage: 'Collage scrap', crumple: 'Crumple', stamp: 'Rubber stamp', scribble: 'Scribble',
  tornline: 'Torn outline', torntwo: 'Torn two-tone',
};
export const LASSO_NOTES: Record<LassoLook, string> = {
  fill: 'Draw a loop: the inside fills, solid',
  raise: 'Draw a loop: whatever is inside lifts off the page, like paper pushed up from behind',
  press: 'Draw a loop: whatever is inside is pressed into the page',
  torn: 'Draw a loop: a torn piece of paper in your color is stuck on',
  cut: 'Draw a loop: a scissor-cut piece of paper in your color is stuck on',
  collage: 'Draw a loop: a torn scrap of printed paper (newspaper, ledger, graph or sheet music, picked at random) printed in your color is stuck on',
  crumple: 'Draw a loop: whatever is inside gets creased, like paper scrunched up and smoothed flat',
  stamp: 'Draw a loop: it prints in your color like a rubber stamp, patchy and uneven',
  scribble: 'Draw a loop: the inside fills with loose pencil hatching in your color',
  tornline: 'Draw a loop: a torn paper ring follows it, see-through in the middle',
  torntwo: 'Draw a loop: a torn piece with its middle in the second color',
};

/** The lasso's torn paper looks: closed pieces drawn with the torn brushes (Torn outline / Torn two-tone). */
export const LASSO_PAPER: Record<'tornline' | 'torntwo', 'torn' | 'torn2'> = { tornline: 'torn', torntwo: 'torn2' };
export const isLassoPaper = (k: LassoLook): k is 'tornline' | 'torntwo' => k === 'tornline' || k === 'torntwo';

/** A lasso loop as a closed torn-paper stroke, with the torn brush's settings. Pure. */
export function lassoPaperItem(o: {
  id: string; look: 'tornline' | 'torntwo'; loop: number[]; color: string; color2: string; seed: number;
  settings: { size: number; opacity: number; boil: BoilSetting; merge: boolean; inside?: Inside };
}): StrokeItem {
  const brush = LASSO_PAPER[o.look], s = o.settings;
  return {
    id: o.id, kind: 'stroke', brush, color: o.color, size: s.size, opacity: s.opacity, points: o.loop.slice(), boil: { ...s.boil },
    seed: o.seed, transform: IDENTITY, closed: true,
    ...(s.merge ? { merge: true as const } : {}),
    ...(brush === 'torn2' ? { color2: o.color2, inside: { ...(s.inside ?? DEFAULT_INSIDE) } } : {}),
  };
}

/** How far a raised or pressed area lifts, in canvas px, for a w x h drawing. */
export function effectDepth(w: number, h: number): number {
  return Math.min(16, Math.max(3, Math.round(Math.max(w, h) / 240)));
}

/** Canvas px a fill can paint beyond its mask box (raised and torn pieces cast a shadow). Pure. */
export function fillSpill(it: FillItem): number {
  if (it.effect !== 'raise' && it.effect !== 'torn' && it.effect !== 'cut' && it.effect !== 'collage') return 1;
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

/** Each point moved `off` px sideways (to the left of the direction of travel, in y-down canvas space: +y for a line going right). Pure. */
export function offsetPolyline(pts: number[], off: number): number[] {
  const n = pts.length / 2;
  if (n < 2 || off === 0) return pts.slice();
  const out = new Array<number>(pts.length);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let dx = pts[b * 2] - pts[a * 2], dy = pts[b * 2 + 1] - pts[a * 2 + 1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) { dx = 1; dy = 0; } else { dx /= len; dy /= len; }
    out[i * 2] = pts[i * 2] - dy * off;
    out[i * 2 + 1] = pts[i * 2 + 1] + dx * off;
  }
  return out;
}

export function polylineLength(pts: number[]): number {
  let total = 0;
  for (let i = 2; i + 1 < pts.length; i += 2) total += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  return total;
}

/** The point `dist` px along the line (clamped to its ends). Pure. */
export function pointAtDistance(pts: number[], dist: number): [number, number] {
  if (pts.length < 2) return [0, 0];
  let left = Math.max(0, dist);
  for (let i = 2; i + 1 < pts.length; i += 2) {
    const len = Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
    if (left <= len && len > 0) { const t = left / len; return [pts[i - 2] + (pts[i] - pts[i - 2]) * t, pts[i - 1] + (pts[i + 1] - pts[i - 1]) * t]; }
    left -= len;
  }
  return [pts[pts.length - 2], pts[pts.length - 1]];
}

/** Px a stroke of this brush can paint beyond half its size around its points (soft halos, offset layers, rings). Pure. */
export function strokeSpill(brush: BrushId, size: number, pts: number[]): number {
  switch (brush) {
    case 'halftone': case 'riso': case 'watercolor': case 'photocopy': return Math.ceil(size * 0.3);
    case 'bloom': return Math.ceil(size * 0.75); // the bleed is wider than the line, and softened
    case 'charcoal': return Math.ceil(size * 0.6);
    case 'fold': return Math.ceil(size * 0.5);
    case 'staple': return size;
    case 'torn': case 'torn2': return Math.ceil(Math.min(size * 0.45, 60)) + 4; // shadow and torn fibres
    case 'coffee': {
      const n = pts.length / 2;
      if (n === 0) return 0;
      const r = Math.max(size / 2, Math.hypot(pts[n * 2 - 2] - pts[0], pts[n * 2 - 1] - pts[1]));
      return Math.ceil(r * 1.25) - size / 2 + 2;
    }
    default: return 0;
  }
}
