import { fillSpill, strokeSpill } from '../model/mixed-media';
import { apply, itemBounds } from '../model/geometry';
import type { Run, RunOp } from '../model/runs';
import type { Item } from '../model/types';
import type { AssetCache } from './brushes';
import { drawOp, opItems } from './torn';

/** x0 y0 x1 y1, integer canvas px, x1/y1 exclusive. */
export type Box = [number, number, number, number];

// Items are immutable: an edit produces a new object, so object identity is the version.
const versions = new WeakMap<RunOp, number>();
let nextVersion = 1;
function versionOf(it: RunOp): number {
  let v = versions.get(it);
  if (v === undefined) { v = nextVersion++; versions.set(it, v); }
  return v;
}

/** One token per op: its identity version; fill ops also record whether their mask is loaded. */
export function opTokens(run: Run, assets: AssetCache): string[] {
  return run.ops.map((o) => versionOf(o) + (o.kind === 'fill' ? (assets.get(o.mask) ? 'm' : 'x') : ''));
}

/** Cache key: run key plus each op's token. */
export function runCacheKey(run: Run, assets: AssetCache): string {
  return keyOf(run.key, opTokens(run, assets));
}

const keyOf = (runKey: string, tokens: string[]) => runKey + ':' + tokens.join('|');

/**
 * If `prev` is a strict prefix of `next` (same ops, same order, only new ops appended), the index of the first
 * new op; otherwise -1. Pure.
 */
export function appendedFrom(prev: readonly string[], next: readonly string[]): number {
  if (prev.length === 0 || prev.length >= next.length) return -1;
  for (let i = 0; i < prev.length; i++) if (prev[i] !== next[i]) return -1;
  return prev.length;
}

/** Canvas box the ops can paint (or erase), brush width and stamp slop included; null if empty. Pure. */
export function opsBounds(ops: readonly RunOp[], w: number, h: number): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of ops.flatMap((o): Item[] => (o.kind === 'erase' ? [o] : opItems(o)))) {
    const t = it.transform;
    const sc = Math.max(Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3]));
    if (it.kind === 'erase') {
      const r = (it.size / 2) * sc + 2;
      for (let i = 0; i + 1 < it.points.length; i += 2) {
        const [x, y] = apply(t, it.points[i], it.points[i + 1]);
        x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r);
      }
      continue;
    }
    const b = itemBounds(it);
    if (b.w <= 0 && b.h <= 0) continue;
    const extra = it.kind === 'fill' ? fillSpill(it) : Math.max(0, sc - 1) * (it.size / 2) + 2
      + strokeSpill(it.brush, it.size, it.kind === 'stroke' ? it.points : [...it.a, ...it.b]) * sc;
    x0 = Math.min(x0, b.x - extra); y0 = Math.min(y0, b.y - extra);
    x1 = Math.max(x1, b.x + b.w + extra); y1 = Math.max(y1, b.y + b.h + extra);
  }
  if (x0 === Infinity) return null;
  const box: Box = [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(w, Math.ceil(x1)), Math.min(h, Math.ceil(y1))];
  return box[2] > box[0] && box[3] > box[1] ? box : null;
}

/** A run's raster. After an append-only update, `baseKey` is the key the canvas held before and `dirty` the box that changed. */
export interface RasterEntry {
  key: string;
  tokens: string[];
  canvas: OffscreenCanvas;
  baseKey: string | null;
  dirty: Box | null;
}

/** Canvases kept for reuse after their run is pruned (each is canvas-sized). */
const SPARE_CANVASES = 1;

/**
 * Caches one full-size OffscreenCanvas per run; re-rasterizes only when the run's cache key changes.
 * When a run only gained ops at its end (the usual pen-up), just those ops are drawn onto the cached canvas.
 */
export class RunRaster {
  private cache = new Map<string, RasterEntry>();
  private spare: OffscreenCanvas[] = [];

  constructor(private width: number, private height: number) {}

  canvasFor(run: Run, assets: AssetCache): OffscreenCanvas {
    return this.entryFor(run, assets).canvas;
  }

  entryFor(run: Run, assets: AssetCache): RasterEntry {
    const tokens = opTokens(run, assets);
    const key = keyOf(run.key, tokens);
    const hit = this.cache.get(key);
    if (hit) return hit;

    // Same run with new ops appended? Draw only those, in order (eraser ops included), onto its canvas.
    for (const [oldKey, e] of this.cache) {
      if (!oldKey.startsWith(run.key + ':')) continue;
      const from = appendedFrom(e.tokens, tokens);
      if (from < 0) continue;
      const ctx = this.reset(e.canvas);
      const added = run.ops.slice(from);
      for (const op of added) drawOp(ctx, op, assets);
      this.cache.delete(oldKey);
      e.baseKey = oldKey;
      e.dirty = opsBounds(added, this.width, this.height);
      e.key = key;
      e.tokens = tokens;
      this.cache.set(key, e);
      return e;
    }

    const canvas = this.spare.pop() ?? new OffscreenCanvas(this.width, this.height);
    const ctx = this.reset(canvas);
    ctx.clearRect(0, 0, this.width, this.height);
    for (const op of run.ops) drawOp(ctx, op, assets);
    const e: RasterEntry = { key, tokens, canvas, baseKey: null, dirty: null };
    this.cache.set(key, e);
    return e;
  }

  prune(liveKeys: Set<string>): void {
    for (const [key, e] of this.cache) {
      if (liveKeys.has(key)) continue;
      this.cache.delete(key);
      if (this.spare.length < SPARE_CANVASES) this.spare.push(e.canvas);
    }
  }

  /** Drop everything, spares included. */
  clear(): void {
    this.cache.clear();
    this.spare = [];
  }

  private reset(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    return ctx;
  }
}
