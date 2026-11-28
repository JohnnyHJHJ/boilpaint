import type { Run } from '../model/runs';
import { drawItem, type AssetCache } from './brushes';

export function runCacheKey(run: Run): string {
  return run.key + ':' + run.ops.map((o) => o.id + o.transform.join(',')).join('|');
}

/** Caches one full-size OffscreenCanvas per run; re-rasterizes only when the run's cache key changes. */
export class RunRaster {
  private cache = new Map<string, OffscreenCanvas>();
  private spare: OffscreenCanvas[] = [];

  constructor(private width: number, private height: number) {}

  canvasFor(run: Run, assets: AssetCache): OffscreenCanvas {
    const key = runCacheKey(run);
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
