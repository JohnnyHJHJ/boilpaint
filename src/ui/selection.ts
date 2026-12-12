import { cssVar } from './theme';
import { apply, aroundPoint, itemBounds, mul } from '../model/geometry';
import { IDENTITY, type DrawItem, type Mat2D } from '../model/types';
import { drawItem, type AssetCache } from '../render/brushes';
import { canvasToScreen, type View } from '../render/view';

type Ctx = OffscreenCanvasRenderingContext2D;
type Pt = [number, number];
export type Hit = 'move' | 'rotate' | 'scale';
export type SelectTarget = { items: DrawItem[] } | { image: { w: number; h: number; transform: Mat2D } };

export interface SelectionHost {
  view(): View;
  dpr(): number;
  assets: AssetCache;
  /** The pending transform or the drag state changed (redraw / live preview). */
  changed(): void;
  /** Writes `m` (pre-multiplied) into the selected items (ids) or, for an image layer (ids empty), into layer.transform. */
  onCommit(m: Mat2D, ids: string[]): void;
}

const HIT_PX = 22;      // finger-friendly hit radius, CSS px
const KNOB_PX = 38;     // rotate knob distance above the top edge, CSS px
const MIN_K = 0.02, MAX_K = 60;

const viewMatrix = (v: View): Mat2D => {
  const c = Math.cos(v.rotation) * v.scale, s = Math.sin(v.rotation) * v.scale;
  return [c, s, -s, c, v.tx, v.ty];
};
const isIdentity = (m: Mat2D) => m.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9);

type Drag = { kind: Hit; corner: number; start: Pt; m0: Mat2D; anchor: Pt; center: Pt };

/** The selection box: lasso drawing, handles, hit testing, and the live preview of the pending transform. */
export class SelectionOverlay {
  private items: DrawItem[] = [];
  private image = false;
  private corners: Pt[] = []; // canvas-space quad (TL, TR, BR, BL) before the pending matrix
  private m: Mat2D = IDENTITY;
  private drag: Drag | null = null;
  private lasso: number[] | null = null;

  constructor(private host: SelectionHost) {}

  get active(): boolean { return this.corners.length === 4; }
  get isImage(): boolean { return this.active && this.image; }
  get ids(): string[] { return this.items.map((i) => i.id); }
  get pending(): boolean { return this.active && !isIdentity(this.m); }
  get dragging(): boolean { return this.drag !== null; }
  get lassoing(): boolean { return this.lasso !== null; }
  get matrix(): Mat2D { return this.m; }

  begin(target: SelectTarget): void {
    this.clear();
    if ('image' in target) {
      const l = target.image;
      this.image = true;
      this.corners = ([[0, 0], [l.w, 0], [l.w, l.h], [0, l.h]] as Pt[]).map(([x, y]) => apply(l.transform, x, y));
    } else {
      if (target.items.length === 0) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const it of target.items) {
        const b = itemBounds(it);
        x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
      }
      this.items = target.items;
      this.corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    }
    this.host.changed();
  }

  clear(): void {
    this.items = [];
    this.image = false;
    this.corners = [];
    this.m = IDENTITY;
    this.drag = null;
    this.lasso = null;
    this.host.changed();
  }

  /** Drops the pending transform (the box snaps back). */
  resetPending(): void {
    this.m = IDENTITY;
    this.drag = null;
    this.host.changed();
  }

  /** Sends the pending matrix to the host, then clears the selection. */
  commit(): void {
    if (!this.active) return;
    const m = this.m, ids = this.ids;
    this.drag = null;
    if (!isIdentity(m)) this.host.onCommit(m, ids);
    else this.clear();
  }

  // ---------- lasso ----------
  startLasso(x: number, y: number): void { this.lasso = [x, y]; this.host.changed(); }
  lassoTo(points: number[]): void { this.lasso?.push(...points); this.host.changed(); }
  endLasso(): number[] {
    const l = this.lasso ?? [];
    this.lasso = null;
    this.host.changed();
    return l;
  }

  // ---------- geometry ----------
  private quad(m: Mat2D = this.m): Pt[] { return this.corners.map(([x, y]) => apply(m, x, y)); }
  private screenQuad(): Pt[] { const v = this.host.view(); return this.quad().map(([x, y]) => canvasToScreen(v, x, y)); }

  private knob(sq: Pt[]): { top: Pt; knob: Pt } {
    const top: Pt = [(sq[0][0] + sq[1][0]) / 2, (sq[0][1] + sq[1][1]) / 2];
    const c: Pt = [(sq[0][0] + sq[2][0]) / 2, (sq[0][1] + sq[2][1]) / 2];
    let dx = top[0] - c[0], dy = top[1] - c[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    const d = KNOB_PX * this.host.dpr();
    return { top, knob: [top[0] + dx * d, top[1] + dy * d] };
  }

  /** Screen-space (device px) bounds of the box and knob, or null. */
  screenBounds(): { x0: number; y0: number; x1: number; y1: number } | null {
    if (!this.active) return null;
    const sq = this.screenQuad();
    const k = this.knob(sq).knob;
    const xs = [...sq.map((p) => p[0]), k[0]], ys = [...sq.map((p) => p[1]), k[1]];
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }

  /** What a press at canvas point (cx, cy) would grab, or null when it is outside the box. */
  hit(cx: number, cy: number): { kind: Hit; corner: number } | null {
    if (!this.active) return null;
    const v = this.host.view(), r = HIT_PX * this.host.dpr();
    const [sx, sy] = canvasToScreen(v, cx, cy);
    const sq = this.screenQuad();
    const { knob } = this.knob(sq);
    if (Math.hypot(sx - knob[0], sy - knob[1]) <= r) return { kind: 'rotate', corner: -1 };
    let best = -1, bd = Infinity;
    sq.forEach((p, i) => { const d = Math.hypot(sx - p[0], sy - p[1]); if (d <= r && d < bd) { bd = d; best = i; } });
    if (best >= 0) return { kind: 'scale', corner: best };
    let inside = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      const [xi, yi] = sq[i], [xj, yj] = sq[j];
      if ((yi > sy) !== (yj > sy) && sx < ((xj - xi) * (sy - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside ? { kind: 'move', corner: -1 } : null;
  }

  startDrag(h: { kind: Hit; corner: number }, cx: number, cy: number): void {
    const q = this.quad();
    this.drag = {
      kind: h.kind, corner: h.corner, start: [cx, cy], m0: this.m,
      anchor: h.corner >= 0 ? q[(h.corner + 2) % 4] : q[0],
      center: [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2],
    };
  }

  dragTo(cx: number, cy: number): void {
    const d = this.drag;
    if (!d) return;
    let delta: Mat2D = IDENTITY;
    if (d.kind === 'move') {
      delta = [1, 0, 0, 1, cx - d.start[0], cy - d.start[1]];
    } else if (d.kind === 'scale') {
      const ax = d.start[0] - d.anchor[0], ay = d.start[1] - d.anchor[1];
      const l2 = ax * ax + ay * ay;
      if (l2 > 1e-6) {
        const k = Math.min(MAX_K, Math.max(MIN_K, ((cx - d.anchor[0]) * ax + (cy - d.anchor[1]) * ay) / l2));
        delta = aroundPoint([k, 0, 0, k, 0, 0], d.anchor[0], d.anchor[1]);
      }
    } else {
      const a = Math.atan2(cy - d.center[1], cx - d.center[0]) - Math.atan2(d.start[1] - d.center[1], d.start[0] - d.center[0]);
      const c = Math.cos(a), s = Math.sin(a);
      delta = aroundPoint([c, s, -s, c, 0, 0], d.center[0], d.center[1]);
    }
    this.m = mul(delta, d.m0);
    this.host.changed();
  }

  endDrag(): void { this.drag = null; this.host.changed(); }

  // ---------- drawing ----------
  draw(ctx: Ctx): void {
    const v = this.host.view(), dpr = this.host.dpr();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    if (this.active && !this.image) {
      const vm = viewMatrix(v);
      for (const it of this.items) drawItem(ctx, { ...it, transform: mul(vm, mul(this.m, it.transform)) }, this.host.assets);
    }
    if (this.active) this.drawBox(ctx, dpr);
    if (this.lasso && this.lasso.length >= 4) {
      ctx.beginPath();
      for (let i = 0; i + 1 < this.lasso.length; i += 2) {
        const [x, y] = canvasToScreen(v, this.lasso[i], this.lasso[i + 1]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.save();
      ctx.fillStyle = cssVar('--bp-accent', '#8266b8');
      ctx.globalAlpha *= 0.08;
      ctx.fill();
      ctx.restore();
      this.dashed(ctx, dpr);
    }
  }

  private dashed(ctx: Ctx, dpr: number): void {
    ctx.lineJoin = 'round';
    ctx.setLineDash([]);
    ctx.lineWidth = 4 * dpr;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.stroke();
    ctx.setLineDash([8 * dpr, 6 * dpr]);
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = '#2b2840';
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawBox(ctx: Ctx, dpr: number): void {
    const sq = this.screenQuad();
    ctx.beginPath();
    sq.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    this.dashed(ctx, dpr);
    const { top, knob } = this.knob(sq);
    ctx.beginPath();
    ctx.moveTo(top[0], top[1]);
    ctx.lineTo(knob[0], knob[1]);
    ctx.setLineDash([]);
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = '#2b2840';
    ctx.stroke();
    const dot = (p: Pt, r: number, fill: string) => {
      ctx.beginPath();
      ctx.arc(p[0], p[1], r * dpr, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 2.5 * dpr;
      ctx.strokeStyle = cssVar('--bp-accent', '#8266b8');
      ctx.stroke();
    };
    for (const p of sq) dot(p, 9, '#fff');
    dot(knob, 10, cssVar('--bp-accent-soft', '#ece4f8'));
  }
}
