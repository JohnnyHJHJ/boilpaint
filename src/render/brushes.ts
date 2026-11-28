import { mulberry32 } from '../model/rng';
import type { BrushId, Item, Mat2D } from '../model/types';

export interface AssetCache { get(id: string): ImageBitmap | undefined }

type Ctx = OffscreenCanvasRenderingContext2D;
type Rng = () => number;
type Bounds = [number, number, number, number]; // x0 y0 x1 y1 (device pixels, integer)

const TILE = 64;
let grainTile: OffscreenCanvas | null = null;
let waxTile: OffscreenCanvas | null = null;

function makeTile(seed: number, alphaOf: (rnd: Rng, x: number, y: number) => number): OffscreenCanvas {
  const c = new OffscreenCanvas(TILE, TILE);
  const g = c.getContext('2d')!;
  const img = g.createImageData(TILE, TILE);
  const rnd = mulberry32(seed);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const i = (y * TILE + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
      img.data[i + 3] = Math.round(255 * alphaOf(rnd, x, y));
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Fine noise used to roughen the pencil edge. */
function getGrain(): OffscreenCanvas {
  return (grainTile ??= makeTile(0x9e3779b1, (r) => (r() < 0.22 ? r() * 0.35 : 0.7 + r() * 0.3)));
}

/** Waxy, slightly streaky noise used for crayon stamps. */
function getWax(): OffscreenCanvas {
  return (waxTile ??= makeTile(0x85ebca6b, (r, x, y) => {
    const streak = 0.5 + 0.5 * Math.sin(x * 0.9 + y * 0.15 + r() * 0.6);
    return r() < 0.28 ? r() * 0.3 : 0.45 + 0.55 * streak * (0.6 + 0.4 * r());
  }));
}

const scratches = new Map<string, OffscreenCanvas>();
function scratch(name: string, w: number, h: number): OffscreenCanvas {
  let c = scratches.get(name);
  if (!c) { c = new OffscreenCanvas(w, h); scratches.set(name, c); }
  else if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
  return c;
}

function pointsBounds(pts: number[], pad: number): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

/** Device-space integer bounds of a local-space box under the ctx transform, clamped to the canvas. */
function deviceBounds(ctx: Ctx, b: [number, number, number, number]): Bounds | null {
  const m = ctx.getTransform();
  const xs: number[] = [], ys: number[] = [];
  for (const [x, y] of [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]]) {
    xs.push(m.a * x + m.c * y + m.e);
    ys.push(m.b * x + m.d * y + m.f);
  }
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const x1 = Math.min(ctx.canvas.width, Math.ceil(Math.max(...xs)));
  const y1 = Math.min(ctx.canvas.height, Math.ceil(Math.max(...ys)));
  return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
}

/**
 * Draw into an isolated scratch layer (same transform as ctx), optionally mask it, then composite it
 * onto ctx once with `opacity`. Overlaps inside the layer never darken.
 */
function layered(
  ctx: Ctx, local: [number, number, number, number], opacity: number,
  draw: (s: Ctx) => void, mask?: (s: Ctx, b: Bounds) => void,
): void {
  const b = deviceBounds(ctx, local);
  if (!b) return;
  const [x0, y0, x1, y1] = b;
  const sc = scratch('layer', ctx.canvas.width, ctx.canvas.height);
  const s = sc.getContext('2d')!;
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.globalAlpha = 1;
  s.globalCompositeOperation = 'source-over';
  s.clearRect(x0, y0, x1 - x0, y1 - y0);
  s.save();
  s.setTransform(ctx.getTransform());
  s.beginPath(); // keep a clean path; clip not needed, only the bbox is copied back
  draw(s);
  s.restore();
  if (mask) {
    s.save();
    s.setTransform(1, 0, 0, 1, 0, 0);
    mask(s, b);
    s.restore();
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = opacity;
  ctx.drawImage(sc, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
  ctx.restore();
}

function dot(ctx: Ctx, x: number, y: number, size: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(size / 2, 0.5), 0, Math.PI * 2);
  ctx.fill();
}

/** Round-capped stroked path; smooth = quadratic curves through segment midpoints. */
function strokePath(ctx: Ctx, pts: number[], size: number, smooth: boolean): void {
  const n = pts.length / 2;
  if (n === 0) return;
  if (n === 1) { dot(ctx, pts[0], pts[1], size); return; }
  ctx.lineWidth = size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  if (smooth && n > 2) {
    for (let i = 1; i < n - 1; i++) {
      const mx = (pts[i * 2] + pts[i * 2 + 2]) / 2, my = (pts[i * 2 + 1] + pts[i * 2 + 3]) / 2;
      ctx.quadraticCurveTo(pts[i * 2], pts[i * 2 + 1], mx, my);
    }
    ctx.lineTo(pts[(n - 1) * 2], pts[(n - 1) * 2 + 1]);
  } else {
    for (let i = 1; i < n; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
  }
  ctx.stroke();
}

/** Calls cb at the start and then every `step` px along the polyline. */
function walk(pts: number[], step: number, cb: (x: number, y: number) => void): void {
  const n = pts.length / 2;
  if (n === 0) return;
  cb(pts[0], pts[1]);
  let carry = 0;
  for (let i = 1; i < n; i++) {
    const x0 = pts[i * 2 - 2], y0 = pts[i * 2 - 1], x1 = pts[i * 2], y1 = pts[i * 2 + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len === 0) continue;
    let d = step - carry;
    while (d <= len) {
      const t = d / len;
      cb(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      d += step;
    }
    carry = len - (d - step);
  }
}

function drawPen(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, smooth: boolean): void {
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  strokePath(ctx, pts, size, smooth);
}

/** Pencil ink alpha before the grain cut (the grain multiplies it further). */
export const PENCIL_ALPHA = 0.9;

/**
 * Cut the pencil grain into device-space box [x0, y0, x1, y1) of `s` (destination-in), offset by the stroke's seed.
 * Shared by drawPencil and the editor's live stroke preview so both grain the same way.
 */
export function applyPencilGrain(s: Ctx, seed: number, x0: number, y0: number, x1: number, y1: number): void {
  const rnd = mulberry32(seed);
  const pat = s.createPattern(getGrain(), 'repeat');
  if (!pat) return;
  pat.setTransform(new DOMMatrix().translate(Math.floor(rnd() * TILE), Math.floor(rnd() * TILE)));
  s.save();
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.globalCompositeOperation = 'destination-in';
  s.fillStyle = pat;
  s.fillRect(x0, y0, x1 - x0, y1 - y0);
  s.restore();
}

function drawPencil(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean): void {
  layered(ctx, pointsBounds(pts, size / 2 + 2), opacity,
    (s) => {
      s.globalAlpha = PENCIL_ALPHA;
      s.strokeStyle = color;
      s.fillStyle = color;
      strokePath(s, pts, size, smooth);
    },
    (s, b) => applyPencilGrain(s, seed, b[0], b[1], b[2], b[3]));
}

function drawMarker(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, smooth: boolean): void {
  layered(ctx, pointsBounds(pts, size / 2 + 2), opacity, (s) => {
    s.strokeStyle = color;
    s.fillStyle = color;
    strokePath(s, pts, size, smooth);
  });
}

const CRAYON_VARIANTS = 4;
const CRAYON_CACHE_MAX = 16;
/** Tinted crayon stamp variants by color and size, most recently used last (a small LRU). */
const crayonCache = new Map<string, OffscreenCanvas[]>();

/** A few tinted stamp variants (different wax texture offsets) for this color and size, cached. */
function crayonVariants(color: string, size: number, side: number): OffscreenCanvas[] {
  const key = `${color}|${size}`;
  const hit = crayonCache.get(key);
  if (hit) { crayonCache.delete(key); crayonCache.set(key, hit); return hit; }
  const wax = getWax();
  const variants: OffscreenCanvas[] = [];
  for (let v = 0; v < CRAYON_VARIANTS; v++) {
    const c = new OffscreenCanvas(side, side);
    const g = c.getContext('2d')!;
    g.fillStyle = color;
    g.beginPath();
    g.arc(side / 2, side / 2, size / 2 > 0.5 ? size / 2 : 0.5, 0, Math.PI * 2);
    g.fill();
    const pat = g.createPattern(wax, 'repeat');
    if (pat) {
      pat.setTransform(new DOMMatrix().translate((v * 23 + 5) % TILE, (v * 41 + 11) % TILE));
      g.globalCompositeOperation = 'destination-in';
      g.fillStyle = pat;
      g.fillRect(0, 0, side, side);
    }
    variants.push(c);
  }
  crayonCache.set(key, variants);
  if (crayonCache.size > CRAYON_CACHE_MAX) crayonCache.delete(crayonCache.keys().next().value!);
  return variants;
}

function drawCrayon(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number): void {
  const rnd = mulberry32(seed);
  const side = Math.max(2, Math.ceil(size) + 2);
  const variants = crayonVariants(color, size, side);
  // The variants used to take their texture offsets from this stream: skip those draws so each stroke keeps its stamp order.
  for (let i = 0; i < CRAYON_VARIANTS * 2; i++) rnd();
  ctx.globalAlpha = opacity;
  const step = Math.max(size * 0.25, 0.5);
  walk(pts, step, (x, y) => {
    const v = variants[Math.floor(rnd() * variants.length)];
    ctx.drawImage(v, x - side / 2, y - side / 2);
  });
}

function drawSpray(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number): void {
  const rnd = mulberry32(seed);
  const perStep = size * size * 0.02;
  const r = size / 2;
  ctx.globalAlpha = opacity;
  ctx.fillStyle = color;
  walk(pts, 4, (x, y) => {
    let count = Math.floor(perStep);
    if (rnd() < perStep - count) count++;
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r;
      ctx.fillRect(x + Math.cos(a) * d - 0.5, y + Math.sin(a) * d - 0.5, 1, 1);
    }
  });
}

function drawPixel(ctx: Ctx, pts: number[], color: string, size: number, opacity: number): void {
  const s = Math.max(1, Math.round(size));
  const off = Math.floor(s / 2);
  // Opaque stamps in a scratch layer, composited once with opacity, so overlapping stamps never blotch.
  layered(ctx, pointsBounds(pts, s + 2), opacity, (g) => {
    g.imageSmoothingEnabled = false;
    g.fillStyle = color;
    const put = (x: number, y: number) => g.fillRect(x - off, y - off, s, s);
    const n = pts.length / 2;
    if (n === 0) return;
    let px = Math.round(pts[0]), py = Math.round(pts[1]);
    put(px, py);
    for (let i = 1; i < n; i++) {
      const qx = Math.round(pts[i * 2]), qy = Math.round(pts[i * 2 + 1]);
      // Bresenham from (px,py) to (qx,qy); the start was already stamped.
      const dx = Math.abs(qx - px), dy = -Math.abs(qy - py);
      const sx = px < qx ? 1 : -1, sy = py < qy ? 1 : -1;
      let err = dx + dy, x = px, y = py;
      while (x !== qx || y !== qy) {
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x += sx; }
        if (e2 <= dx) { err += dx; y += sy; }
        put(x, y);
      }
      px = qx; py = qy;
    }
  });
}

function drawBrush(
  ctx: Ctx, brush: BrushId, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean,
): void {
  switch (brush) {
    case 'pen': drawPen(ctx, pts, color, size, opacity, smooth); break;
    case 'pencil': drawPencil(ctx, pts, color, size, opacity, seed, smooth); break;
    case 'marker': drawMarker(ctx, pts, color, size, opacity, smooth); break;
    case 'crayon': drawCrayon(ctx, pts, color, size, opacity, seed); break;
    case 'spray': drawSpray(ctx, pts, color, size, opacity, seed); break;
    case 'pixel': drawPixel(ctx, pts, color, size, opacity); break;
  }
}

function shapePoints(shape: 'line' | 'rect' | 'ellipse', a: [number, number], b: [number, number]): number[] {
  if (shape === 'line') return [a[0], a[1], b[0], b[1]];
  if (shape === 'rect') return [a[0], a[1], b[0], a[1], b[0], b[1], a[0], b[1], a[0], a[1]];
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
  const rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2;
  const n = Math.max(24, Math.min(96, Math.ceil((rx + ry) / 2)));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2;
    out.push(cx + Math.cos(t) * rx, cy + Math.sin(t) * ry);
  }
  return out;
}

function drawFill(ctx: Ctx, it: Extract<Item, { kind: 'fill' }>, assets: AssetCache): void {
  const mask = assets.get(it.mask);
  if (!mask) return;
  const sc = scratch('tint', mask.width, mask.height);
  const s = sc.getContext('2d')!;
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.globalAlpha = 1;
  s.globalCompositeOperation = 'source-over';
  s.clearRect(0, 0, mask.width, mask.height);
  s.drawImage(mask, 0, 0);
  s.globalCompositeOperation = 'source-in';
  s.fillStyle = it.color;
  s.fillRect(0, 0, mask.width, mask.height);
  s.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = it.opacity;
  ctx.drawImage(sc, 0, 0, mask.width, mask.height, it.x, it.y, it.w, it.h);
}

/** Draw one item onto the (identity-based, 1:1) raster canvas. Erase items cut with destination-out. */
export function drawItem(ctx: OffscreenCanvasRenderingContext2D, it: Item, assets: AssetCache): void {
  ctx.save();
  const t = it.transform as Mat2D;
  // Pixel items snap the translation to whole pixels so stamps stay crisp. fillRect ignores
  // imageSmoothingEnabled, so rotated or scaled pixel items are still anti-aliased (accepted).
  const isPixel = (it.kind === 'stroke' || it.kind === 'shape') && it.brush === 'pixel';
  ctx.setTransform(t[0], t[1], t[2], t[3], isPixel ? Math.round(t[4]) : t[4], isPixel ? Math.round(t[5]) : t[5]);
  switch (it.kind) {
    case 'stroke':
      drawBrush(ctx, it.brush, it.points, it.color, it.size, it.opacity, it.seed, true);
      break;
    case 'shape':
      drawBrush(ctx, it.brush, shapePoints(it.shape, it.a, it.b), it.color, it.size, it.opacity, it.seed, it.shape !== 'rect');
      break;
    case 'fill':
      drawFill(ctx, it, assets);
      break;
    case 'erase':
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#000';
      ctx.fillStyle = '#000';
      strokePath(ctx, it.points, it.size, true);
      break;
  }
  ctx.restore();
}
