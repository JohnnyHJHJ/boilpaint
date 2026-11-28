import type { Run } from '../model/runs';
import type { Item } from '../model/types';
import { drawItem, type AssetCache } from './brushes';

// Items are immutable: an edit produces a new object, so object identity is the version.
const versions = new WeakMap<Item, number>();
let nextVersion = 1;
function versionOf(it: Item): number {
  let v = versions.get(it);
  if (v === undefined) { v = nextVersion++; versions.set(it, v); }
  return v;
}

/** Cache key: run key plus each op's identity version; fill ops also record whether their mask is loaded. */
export function runCacheKey(run: Run, assets: AssetCache): string {
  return run.key + ':' + run.ops.map((o) => versionOf(o) + (o.kind === 'fill' ? (assets.get(o.mask) ? 'm' : 'x') : '')).join('|');
}

/** Caches one full-size OffscreenCanvas per run; re-rasterizes only when the run's cache key changes. */
export class RunRaster {
  private cache = new Map<string, OffscreenCanvas>();
  private spare: OffscreenCanvas[] = [];

  constructor(private width: number, private height: number) {}

  canvasFor(run: Run, assets: AssetCache): OffscreenCanvas {
    const key = runCacheKey(run, assets);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const canvas = this.spare.pop() ?? new OffscreenCanvas(this.width, this.height);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, this.width, this.height);
    for (const op of run.ops) drawItem(ctx, op, assets);
    this.cache.set(key, canvas);
    return canvas;
  }

  prune(liveKeys: Set<string>): void {
    for (const [key, canvas] of this.cache) {
      if (liveKeys.has(key)) continue;
      this.cache.delete(key);
      if (this.spare.length < 8) this.spare.push(canvas);
    }
  }
}
