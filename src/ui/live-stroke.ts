import { PENCIL_ALPHA, applyPencilGrain, drawItem, pressurePath, type AssetCache } from '../render/brushes';
import type { BrushId, Mat2D, StrokeItem } from '../model/types';

type Ctx = OffscreenCanvasRenderingContext2D;
const WHOLE = new Set<BrushId>(['tape', 'stitch', 'staple', 'coffee', 'fold', 'gouache', 'watercolor']);

/**
 * Incremental preview of the stroke under the pen. A screen-sized "prefix" canvas accumulates the stroke so far;
 * each frame only the points added since the last frame are drawn onto it (starting from the last drawn point so
 * segments join), then the prefix is blitted and the predicted tail is drawn on top. Per-frame cost is the new
 * segment plus one blit, independent of stroke length.
 *
 * Brushes whose look depends on drawing the whole stroke at once (pen, marker, pencil, pixel: one opaque pass,
 * then opacity / grain applied once) are accumulated opaque and get opacity (and pencil grain) at blit time, the
 * same way drawItem's layered() does it, so overlaps never darken. Crayon and spray stamp with per-stamp alpha
 * in drawItem too, so they are drawn as they are; each segment restarts the brush's stamp walk, so the live
 * preview can differ slightly at segment joins. The committed stroke is always drawItem on the full item.
 */
export class LiveStroke {
  private prefix: OffscreenCanvas;
  private pctx: Ctx;
  private scratch: OffscreenCanvas | null = null;
  private drawn = 0; // points (x, y pairs) already in the prefix
  private segments = 0;
  private viewKey = '';
  private box = [Infinity, Infinity, -Infinity, -Infinity]; // screen-space bounds of what's in the prefix

  /** `look.points` is read live: the caller keeps appending to it. */
  constructor(private look: StrokeItem, private assets: AssetCache) {
    this.prefix = new OffscreenCanvas(1, 1);
    this.pctx = this.prefix.getContext('2d')!;
  }

  private get accumulatesOpaque(): boolean {
    const b = this.look.brush;
    return b === 'pen' || b === 'marker' || b === 'pencil' || b === 'pixel';
  }

  /** Draw the preview onto `out` through view matrix `vm`. It draws on top of what is there (the onion skin). */
  render(out: Ctx, vm: Mat2D, predicted: number[]): void {
    const W = out.canvas.width, H = out.canvas.height;
    const key = `${W}x${H}:${vm.join(',')}`;
    if (key !== this.viewKey) this.reset(W, H, key); // view or size changed: rebuild once from the start
    const pts = this.look.points;
    const n = pts.length / 2;
    if (WHOLE.has(this.look.brush)) {
      // These look at the whole stroke at once (tape strips, stitch spacing, a staple or ring between the ends, paint
      // that pools or runs dry along its length), so they are redrawn whole each frame instead of piece by piece.
      drawItem(out, { ...this.look, points: pts.concat(predicted), transform: vm }, this.assets); // predicted points get full pressure
      return;
    }
    if (n > this.drawn) {
      const from = Math.max(0, this.drawn - 1);
      this.drawSegment(pts.slice(from * 2), from, vm);
      this.drawn = n;
    }

    out.save();
    out.setTransform(1, 0, 0, 1, 0, 0);
    out.globalAlpha = 1;
    out.globalCompositeOperation = 'source-over';
    this.blit(out);
    out.restore();

    if (predicted.length && n > 0) {
      const m = predicted.length / 2 + 1;
      const last = (f: number[] | undefined) => (f ? new Array(m).fill(f[n - 1] ?? 1) : undefined);
      const tail: StrokeItem = { ...this.look, points: [pts[n * 2 - 2], pts[n * 2 - 1], ...predicted], w: last(this.look.w), a: last(this.look.a), transform: vm };
      drawItem(out, tail, this.assets);
    }
  }

  private reset(w: number, h: number, key: string): void {
    if (this.prefix.width !== w || this.prefix.height !== h) {
      this.prefix.width = w;
      this.prefix.height = h;
    } else {
      this.pctx.setTransform(1, 0, 0, 1, 0, 0);
      this.pctx.clearRect(0, 0, w, h);
    }
    this.viewKey = key;
    this.drawn = 0;
    this.box = [Infinity, Infinity, -Infinity, -Infinity];
  }

  private drawSegment(points: number[], from: number, vm: Mat2D): void {
    const L = this.look;
    const end = from + points.length / 2;
    const w = L.w?.slice(from, end), a = L.a?.slice(from, end);
    if (a?.length && this.accumulatesOpaque && L.brush !== 'pixel') {
      // Opacity follows pressure: each piece replaces what's under it right in the prefix, so joins never darken.
      this.pctx.save();
      this.pctx.setTransform(...vm);
      this.pctx.fillStyle = L.color;
      pressurePath(this.pctx, points, L.size, { w, a });
      this.pctx.restore();
    } else {
      const seg: StrokeItem = this.accumulatesOpaque
        // pixel keeps its square stamps; pen, marker and pencil all share the round stroked path
        ? { ...L, brush: L.brush === 'pixel' ? 'pixel' : 'pen', opacity: 1, points, transform: vm, w, a: undefined }
        // spray: vary the seed per segment so segments don't repeat the same speckle pattern
        : { ...L, points, seed: L.brush === 'spray' ? (L.seed + this.segments * 0x9e3779b9) >>> 0 : L.seed, transform: vm, w, a };
      drawItem(this.pctx, seg, this.assets);
    }
    this.segments++;

    const scale = Math.hypot(vm[0], vm[1]);
    const pad = (L.size / 2) * scale + 3;
    const b = this.box;
    for (let i = 0; i < points.length; i += 2) {
      const x = vm[0] * points[i] + vm[2] * points[i + 1] + vm[4];
      const y = vm[1] * points[i] + vm[3] * points[i + 1] + vm[5];
      b[0] = Math.min(b[0], x - pad); b[1] = Math.min(b[1], y - pad);
      b[2] = Math.max(b[2], x + pad); b[3] = Math.max(b[3], y + pad);
    }
  }

  private blit(out: Ctx): void {
    const W = this.prefix.width, H = this.prefix.height;
    const x0 = Math.max(0, Math.floor(this.box[0])), y0 = Math.max(0, Math.floor(this.box[1]));
    const x1 = Math.min(W, Math.ceil(this.box[2])), y1 = Math.min(H, Math.ceil(this.box[3]));
    if (x1 <= x0 || y1 <= y0) return;
    const w = x1 - x0, h = y1 - y0;
    let src: OffscreenCanvas = this.prefix;
    let alpha = this.accumulatesOpaque ? this.look.opacity : 1;
    if (this.look.brush === 'pencil') {
      // grain is cut on a copy so the prefix stays a clean opaque path for the next segments
      const sc = (this.scratch ??= new OffscreenCanvas(W, H));
      if (sc.width !== W || sc.height !== H) { sc.width = W; sc.height = H; }
      const s = sc.getContext('2d')!;
      s.setTransform(1, 0, 0, 1, 0, 0);
      s.globalCompositeOperation = 'copy';
      s.drawImage(this.prefix, x0, y0, w, h, x0, y0, w, h);
      s.globalCompositeOperation = 'source-over';
      applyPencilGrain(s, this.look.seed, x0, y0, x1, y1);
      src = sc;
      alpha *= PENCIL_ALPHA;
    }
    out.globalAlpha = alpha;
    out.drawImage(src, x0, y0, w, h, x0, y0, w, h);
    out.globalAlpha = 1;
  }
}
