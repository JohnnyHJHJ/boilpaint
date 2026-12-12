import { PAPER_TYPES } from '../render/paper';
import type { BoilSetting, EraseItem, Inside, InsideBlend, Item, Mat2D, PaperType, StrokeItem } from './types';

export const INSIDE_BLENDS: InsideBlend[] = ['normal', 'multiply', 'screen', 'add', 'overlay'];
export const DEFAULT_INSIDE: Inside = { fill: 'color', opacity: 1, blend: 'normal' };
const HEX = /^#[0-9a-f]{6}$/i;

/** A saved or stored inside setting, repaired: unknown fill / blend fall back, opacity is kept in 0.05..1. Pure. */
export function validInside(x: unknown): Inside {
  const o = (x && typeof x === 'object' ? x : {}) as Partial<Inside>;
  const fill = o.fill === 'color' || PAPER_TYPES.includes(o.fill as PaperType) ? (o.fill as Inside['fill']) : 'color';
  const blend = INSIDE_BLENDS.includes(o.blend as InsideBlend) ? (o.blend as InsideBlend) : 'normal';
  const opacity = typeof o.opacity === 'number' && Number.isFinite(o.opacity) && o.opacity >= 0.05 && o.opacity <= 1 ? o.opacity : 1;
  return { fill, opacity, blend };
}

/** A torn two-tone stroke's middle as drawn: its second color (white if missing) and repaired inside settings. Pure. */
export function insideOf(it: StrokeItem): Inside & { color: string } {
  return { color: typeof it.color2 === 'string' && HEX.test(it.color2) ? it.color2.toLowerCase() : '#ffffff', ...validInside(it.inside) };
}

/**
 * Overlapping Merge-on strokes of one look, drawn as one shape where the newest of them is. `cuts[i]` are the erases
 * made after member i and before member i+1: they cut the members drawn so far, as they did when they were made.
 */
export interface MergeOp { kind: 'merge'; id: string; boil: BoilSetting; transform: Mat2D; members: StrokeItem[]; cuts: EraseItem[][] }
export type RenderOp = Item | MergeOp;

const IDENT: Mat2D = [1, 0, 0, 1, 0, 0];

/** Strokes join only when these match; size and opacity may differ. */
export function mergeKey(it: StrokeItem): string {
  const base = `${it.brush}|${it.color.toLowerCase()}|${it.boil.type}:${it.boil.strength}`;
  if (it.brush !== 'torn2') return base;
  const i = insideOf(it);
  return `${base}|${i.color}|${i.fill}|${i.opacity}|${i.blend}`;
}

function canvasPoints(it: StrokeItem): number[] {
  const t = it.transform, p = it.points, out: number[] = [];
  for (let i = 0; i + 1 < p.length; i += 2) out.push(t[0] * p[i] + t[2] * p[i + 1] + t[4], t[1] * p[i] + t[3] * p[i + 1] + t[5]);
  return out;
}
const radius = (it: StrokeItem) => (it.size / 2) * Math.max(Math.hypot(it.transform[0], it.transform[1]), Math.hypot(it.transform[2], it.transform[3]));
function box(pts: number[], r: number): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); y0 = Math.min(y0, pts[i + 1]); x1 = Math.max(x1, pts[i]); y1 = Math.max(y1, pts[i + 1]); }
  return [x0 - r, y0 - r, x1 + r, y1 + r];
}
function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  const x = ax + dx * t - px, y = ay + dy * t - py;
  return x * x + y * y;
}

/** A stroke's canvas points; a closed (lasso) piece repeats its start so the closing edge counts. */
function loopPoints(it: StrokeItem): number[] {
  const p = canvasPoints(it);
  return it.closed && p.length >= 6 ? [...p, p[0], p[1]] : p;
}
/** Even-odd point in polygon (flat x,y list). Pure. */
export function inPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether the areas two strokes sweep touch (each is its path widened by half its size). Pure. */
export function strokesOverlap(a: StrokeItem, b: StrokeItem): boolean {
  const pa = loopPoints(a), pb = loopPoints(b), ra = radius(a), rb = radius(b);
  if (!pa.length || !pb.length) return false;
  const A = box(pa, ra), B = box(pb, rb);
  if (A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]) return false;
  if ((a.closed && pb.length && inPolygon(pb[0], pb[1], pa)) || (b.closed && pa.length && inPolygon(pa[0], pa[1], pb))) return true;
  const r2 = (ra + rb) * (ra + rb);
  const nb = pb.length / 2;
  for (let i = 0; i < pa.length; i += 2) {
    if (nb === 1) { if (segDist2(pa[i], pa[i + 1], pb[0], pb[1], pb[0], pb[1]) <= r2) return true; continue; }
    for (let j = 0; j + 3 < pb.length; j += 2) if (segDist2(pa[i], pa[i + 1], pb[j], pb[j + 1], pb[j + 2], pb[j + 3]) <= r2) return true;
  }
  // a's points can all miss b's segments while a's segments still cross b: check b's points against a too
  const na = pa.length / 2;
  for (let i = 0; i < pb.length; i += 2) {
    if (na === 1) continue;
    for (let j = 0; j + 3 < pa.length; j += 2) if (segDist2(pb[i], pb[i + 1], pa[j], pa[j + 1], pa[j + 2], pa[j + 3]) <= r2) return true;
  }
  return false;
}

const layoutCache = new WeakMap<readonly Item[], RenderOp[]>();
const opCache = new WeakMap<StrokeItem, MergeOp>(); // keyed by the newest member
const overlapCache = new WeakMap<StrokeItem, WeakMap<StrokeItem, boolean>>();
function overlapCached(a: StrokeItem, b: StrokeItem): boolean {
  let m = overlapCache.get(a);
  if (!m) { m = new WeakMap(); overlapCache.set(a, m); }
  let v = m.get(b);
  if (v === undefined) { v = strokesOverlap(a, b); m.set(b, v); }
  return v;
}

/**
 * A layer's items as they are drawn: each group of overlapping, matching Merge-on strokes becomes one MergeOp where
 * its newest stroke is; everything else keeps its place. Returns `items` itself when nothing merges. Pure, cached by
 * the array (and each MergeOp by its strokes), so unchanged layers keep their rasters.
 */
export function mergeLayout(items: readonly Item[]): RenderOp[] {
  const hit = layoutCache.get(items);
  if (hit) return hit;
  const idx: number[] = [];
  for (let i = 0; i < items.length; i++) { const it = items[i]; if (it.kind === 'stroke' && it.merge) idx.push(i); }
  let out: RenderOp[] = items as Item[];
  if (idx.length >= 2) {
    const parent = idx.map((_, k) => k);
    const find = (k: number): number => { while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; } return k; };
    const keys = idx.map((i) => mergeKey(items[i] as StrokeItem));
    for (let a = 0; a < idx.length; a++) {
      for (let b = a + 1; b < idx.length; b++) {
        if (keys[a] !== keys[b] || find(a) === find(b)) continue;
        if (overlapCached(items[idx[a]] as StrokeItem, items[idx[b]] as StrokeItem)) parent[find(b)] = find(a);
      }
    }
    const groups = new Map<number, number[]>();
    idx.forEach((i, k) => { const r = find(k); const g = groups.get(r); if (g) g.push(i); else groups.set(r, [i]); });
    const skip = new Set<number>();
    const at = new Map<number, MergeOp>();
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const members = g.map((i) => items[i] as StrokeItem);
      const cuts = g.slice(0, -1).map((i, k) => items.slice(i + 1, g[k + 1]).filter((x): x is EraseItem => x.kind === 'erase'));
      const newest = members[members.length - 1];
      const prev = opCache.get(newest);
      const same = prev && prev.members.length === members.length && prev.members.every((m, k) => m === members[k])
        && prev.cuts.every((c, k) => c.length === cuts[k].length && c.every((x, j) => x === cuts[k][j]));
      const op: MergeOp = same ? prev! : { kind: 'merge', id: newest.id, boil: newest.boil, transform: IDENT, members, cuts };
      opCache.set(newest, op);
      for (const i of g.slice(0, -1)) skip.add(i);
      at.set(g[g.length - 1], op);
    }
    if (at.size) out = items.flatMap((it, i) => (skip.has(i) ? [] : [at.get(i) ?? it]));
  }
  layoutCache.set(items, out);
  return out;
}
