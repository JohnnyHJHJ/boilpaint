import { halftoneCell, halftoneThreshold, simplifyPolyline } from '../model/mixed-media';
import { mulberry32 } from '../model/rng';
import { drawMixedBrush, drawMixedFill } from './mixed';
import type { BrushId, FillItem, Item, Mat2D } from '../model/types';

/** Decoded pictures by asset id. `ensure` (when present) loads ids that are decoded on demand, such as video frames. */
export interface AssetCache { get(id: string): ImageBitmap | undefined; ensure?(ids: string[]): Promise<void> }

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

/** Calls cb at the start and then every `step` px along the polyline; (i, t): between point i-1 and i, t of the way. */
function walk(pts: number[], step: number, cb: (x: number, y: number, i: number, t: number) => void): void {
  const n = pts.length / 2;
  if (n === 0) return;
  cb(pts[0], pts[1], 0, 1);
  let carry = 0;
  for (let i = 1; i < n; i++) {
    const x0 = pts[i * 2 - 2], y0 = pts[i * 2 - 1], x1 = pts[i * 2], y1 = pts[i * 2 + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len === 0) continue;
    let d = step - carry;
    while (d <= len) {
      const t = d / len;
      cb(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, i, t);
      d += step;
    }
    carry = len - (d - step);
  }
}

/** Per-point pressure factors: w for size, a for opacity (either may be absent). */
export interface Press { w?: number[]; a?: number[] }
const hasPress = (pr: Press | undefined): pr is Press => !!pr && (!!pr.w?.length || !!pr.a?.length);
/** The factor at point i (1 when there is none). */
const at = (f: number[] | undefined, i: number) => { const v = f?.[i]; return typeof v === 'number' && v > 0 ? Math.min(1, v) : 1; };
/** The factor between point i-1 and i, t of the way. */
const lerpAt = (f: number[] | undefined, i: number, t: number) => (f ? at(f, i - 1) + (at(f, i) - at(f, i - 1)) * t : 1);

/** A capsule from (x0,y0, radius r0) to (x1,y1, radius r1), all wound the same way so overlaps never cancel. */
function capsule(ctx: Ctx, x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): void {
  ctx.moveTo(x0 + r0, y0);
  ctx.arc(x0, y0, r0, 0, Math.PI * 2);
  ctx.moveTo(x1 + r1, y1);
  ctx.arc(x1, y1, r1, 0, Math.PI * 2);
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
  if (len < 1e-6) return;
  const nx = -dy / len, ny = dx / len;
  const q = [x0 + nx * r0, y0 + ny * r0, x1 + nx * r1, y1 + ny * r1, x1 - nx * r1, y1 - ny * r1, x0 - nx * r0, y0 - ny * r0];
  let area = 0;
  for (let k = 0; k < 8; k += 2) area += q[k] * q[(k + 3) % 8] - q[(k + 2) % 8] * q[k + 1];
  if (area < 0) for (let k = 0; k < 4; k += 2) { // reverse to match the arcs' direction
    const j = 6 - k;
    [q[k], q[j]] = [q[j], q[k]]; [q[k + 1], q[j + 1]] = [q[j + 1], q[k + 1]];
  }
  ctx.moveTo(q[0], q[1]);
  ctx.lineTo(q[2], q[3]); ctx.lineTo(q[4], q[5]); ctx.lineTo(q[6], q[7]);
  ctx.closePath();
}

/**
 * A stroke whose width and opacity change from point to point, as capsules between neighbouring points, in the
 * current fillStyle. Opacity changes are drawn so each piece replaces what is under it ('copy' inside its own shape)
 * instead of piling up, so the joins never darken. `ctx` must be a layer of its own (a scratch or the live preview).
 */
export function pressurePath(ctx: Ctx, pts: number[], size: number, pr: Press): void {
  const n = pts.length / 2;
  if (n === 0) return;
  const r = (i: number) => Math.max(size * at(pr.w, i), 0.5) / 2;
  const varyAlpha = !!pr.a?.length;
  const piece = (i: number) => { // capsule from point i-1 (or i itself, for the first) to point i
    const j = Math.max(0, i - 1);
    ctx.beginPath();
    capsule(ctx, pts[j * 2], pts[j * 2 + 1], r(j), pts[i * 2], pts[i * 2 + 1], r(i));
    if (!varyAlpha) { ctx.fill('nonzero'); return; }
    ctx.save();
    ctx.clip('nonzero');
    ctx.globalAlpha = at(pr.a, i);
    ctx.globalCompositeOperation = 'copy';
    const pad = Math.max(r(i), r(j)) + 2;
    const x0 = Math.min(pts[j * 2], pts[i * 2]) - pad, y0 = Math.min(pts[j * 2 + 1], pts[i * 2 + 1]) - pad;
    ctx.fillRect(x0, y0, Math.abs(pts[i * 2] - pts[j * 2]) + pad * 2, Math.abs(pts[i * 2 + 1] - pts[j * 2 + 1]) + pad * 2);
    ctx.restore();
  };
  if (n === 1) { piece(0); return; }
  for (let i = 1; i < n; i++) piece(i);
}

function drawPen(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, smooth: boolean, pr?: Press): void {
  if (hasPress(pr)) {
    layered(ctx, pointsBounds(pts, size / 2 + 2), opacity, (s) => { s.fillStyle = color; pressurePath(s, pts, size, pr); });
    return;
  }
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

function drawPencil(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  layered(ctx, pointsBounds(pts, size / 2 + 2), opacity,
    (s) => {
      s.strokeStyle = color;
      s.fillStyle = color;
      if (hasPress(pr)) { pressurePath(s, pts, size, pr); return; } // the grain alpha is applied in the mask below
      s.globalAlpha = PENCIL_ALPHA;
      strokePath(s, pts, size, smooth);
    },
    (s, b) => {
      applyPencilGrain(s, seed, b[0], b[1], b[2], b[3]);
      if (hasPress(pr)) { // same overall ink as the plain pencil
        s.globalCompositeOperation = 'destination-in';
        s.fillStyle = `rgba(0,0,0,${PENCIL_ALPHA})`;
        s.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
        s.globalCompositeOperation = 'source-over';
      }
    });
}

function drawMarker(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, smooth: boolean, pr?: Press): void {
  layered(ctx, pointsBounds(pts, size / 2 + 2), opacity, (s) => {
    s.strokeStyle = color;
    s.fillStyle = color;
    if (hasPress(pr)) pressurePath(s, pts, size, pr);
    else strokePath(s, pts, size, smooth);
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

function drawCrayon(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, pr?: Press): void {
  const rnd = mulberry32(seed);
  const side = Math.max(2, Math.ceil(size) + 2);
  const variants = crayonVariants(color, size, side);
  // The variants used to take their texture offsets from this stream: skip those draws so each stroke keeps its stamp order.
  for (let i = 0; i < CRAYON_VARIANTS * 2; i++) rnd();
  ctx.globalAlpha = opacity;
  const step = Math.max(size * 0.25, 0.5);
  if (!hasPress(pr)) {
    walk(pts, step, (x, y) => {
      const v = variants[Math.floor(rnd() * variants.length)];
      ctx.drawImage(v, x - side / 2, y - side / 2);
    });
    return;
  }
  walk(pts, step, (x, y, i, t) => {
    const v = variants[Math.floor(rnd() * variants.length)];
    const d = side * lerpAt(pr.w, i, t);
    ctx.globalAlpha = opacity * lerpAt(pr.a, i, t);
    ctx.drawImage(v, x - d / 2, y - d / 2, d, d);
  });
}

function drawSpray(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, pr?: Press): void {
  const rnd = mulberry32(seed);
  ctx.globalAlpha = opacity;
  ctx.fillStyle = color;
  walk(pts, 4, (x, y, i, t) => {
    const f = pr?.w ? lerpAt(pr.w, i, t) : 1;
    if (pr?.a) ctx.globalAlpha = opacity * lerpAt(pr.a, i, t);
    const perStep = size * size * 0.02 * f * f;
    const r = (size / 2) * f;
    let count = Math.floor(perStep);
    if (rnd() < perStep - count) count++;
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r;
      ctx.fillRect(x + Math.cos(a) * d - 0.5, y + Math.sin(a) * d - 0.5, 1, 1);
    }
  });
}

/** Pixel strokes follow pressure in size only: pixel art keeps solid color. */
function drawPixel(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, w?: number[]): void {
  const sizeAt = (i: number) => Math.max(1, Math.round(size * at(w, i)));
  let s = sizeAt(0), off = Math.floor(s / 2);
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
      if (w) { s = sizeAt(i); off = Math.floor(s / 2); }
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

/**
 * Halftone: the stroke is laid down soft, then screened into dots on a 45° grid fixed to the drawing, so dots are
 * big in the middle of the stroke and shrink toward its edges, like newspaper print.
 */
function drawHalftone(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, smooth: boolean, pr?: Press): void {
  const m = ctx.getTransform();
  const scale = Math.hypot(m.a, m.b) || 1;
  const cell = halftoneCell(size);
  layered(ctx, pointsBounds(pts, size / 2 + cell + 2), opacity,
    (s) => {
      s.strokeStyle = s.fillStyle = '#000';
      s.filter = `blur(${Math.max(0.5, size * 0.16 * scale)}px)`;
      if (hasPress(pr)) pressurePath(s, pts, size * 0.8, pr);
      else strokePath(s, pts, size * 0.8, smooth);
      s.filter = 'none';
    },
    (s, b) => {
      const [x0, y0, x1, y1] = b;
      const w = x1 - x0, h = y1 - y0;
      const img = s.getImageData(x0, y0, w, h);
      const d = img.data;
      const inv = m.inverse();
      const aa = Math.max(0.04, 1.2 / (cell * scale)); // about a pixel of soft edge on each dot
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const c = d[i + 3] / 255;
          if (c <= 0) continue;
          const dx = x0 + x + 0.5, dy = y0 + y + 0.5;
          const lx = inv.a * dx + inv.c * dy + inv.e, ly = inv.b * dx + inv.d * dy + inv.f;
          const t = halftoneThreshold(lx, ly, cell);
          d[i + 3] = Math.round(255 * Math.max(0, Math.min(1, (c * 0.75 - t) / aa + 0.5))); // full ink: dots just touch
        }
      }
      s.putImageData(img, x0, y0);
      s.globalCompositeOperation = 'source-in';
      s.fillStyle = color;
      s.fillRect(x0, y0, w, h);
      s.globalCompositeOperation = 'source-over';
    });
}

/**
 * Tape: straight, see-through strips with torn ends, one per straight run of the stroke (a near-straight stroke is
 * one strip; a corner starts a new one, laid over the last so the overlap shows).
 */
function drawTape(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number): void {
  const runs = simplifyPolyline(pts, Math.max(6, size * 0.75));
  const n = runs.length / 2;
  const rnd = mulberry32(seed);
  const hw = size / 2;
  const tooth = Math.max(1.5, size * 0.07);
  const strip = (ax: number, ay: number, bx: number, by: number) => {
    let len = Math.hypot(bx - ax, by - ay);
    let ux = 1, uy = 0;
    if (len > 1e-6) { ux = (bx - ax) / len; uy = (by - ay) / len; } else len = 0;
    const nx = -uy, ny = ux;
    const over = hw * 0.35; // tape runs a little past where the pen started and lifted
    const sx = ax - ux * over, sy = ay - uy * over, ex = bx + ux * over, ey = by + uy * over;
    // Outline: one long side, a torn end, the other side, the other torn end.
    const end = (cx: number, cy: number, dir: number) => {
      const teeth = Math.max(3, Math.round(size / (tooth * 2.2)));
      for (let k = 0; k <= teeth; k++) {
        const f = -1 + (2 * k) / teeth;
        const j = (k % 2 ? 1 : -0.3) * tooth * (0.6 + rnd() * 0.8) * dir;
        ctx.lineTo(cx + nx * hw * f * -dir + ux * j, cy + ny * hw * f * -dir + uy * j);
      }
    };
    ctx.beginPath();
    ctx.moveTo(sx + nx * hw, sy + ny * hw);
    ctx.lineTo(ex + nx * hw, ey + ny * hw);
    end(ex, ey, 1);
    ctx.lineTo(sx - nx * hw, sy - ny * hw);
    end(sx, sy, -1);
    ctx.closePath();
    ctx.globalAlpha = opacity * 0.72;
    ctx.fillStyle = color;
    ctx.fill();
    // Fine lengthwise streaks and a crisper edge, so it reads as a translucent strip, not a flat band.
    ctx.save();
    ctx.clip();
    ctx.globalAlpha = opacity * 0.18;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(0.6, size * 0.03);
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const f = -0.8 + rnd() * 1.6;
      ctx.moveTo(sx + nx * hw * f, sy + ny * hw * f);
      ctx.lineTo(ex + nx * hw * f, ey + ny * hw * f);
    }
    ctx.stroke();
    ctx.globalAlpha = opacity * 0.25;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, size * 0.06);
    ctx.beginPath();
    ctx.moveTo(sx + nx * hw, sy + ny * hw); ctx.lineTo(ex + nx * hw, ey + ny * hw);
    ctx.moveTo(sx - nx * hw, sy - ny * hw); ctx.lineTo(ex - nx * hw, ey - ny * hw);
    ctx.stroke();
    ctx.restore();
  };
  if (n === 1) { strip(runs[0], runs[1], runs[0], runs[1]); return; }
  for (let i = 1; i < n; i++) strip(runs[i * 2 - 2], runs[i * 2 - 1], runs[i * 2], runs[i * 2 + 1]);
}

function drawBrush(
  ctx: Ctx, brush: BrushId, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press,
): void {
  switch (brush) {
    case 'pen': drawPen(ctx, pts, color, size, opacity, smooth, pr); break;
    case 'pencil': drawPencil(ctx, pts, color, size, opacity, seed, smooth, pr); break;
    case 'marker': drawMarker(ctx, pts, color, size, opacity, smooth, pr); break;
    case 'crayon': drawCrayon(ctx, pts, color, size, opacity, seed, pr); break;
    case 'spray': drawSpray(ctx, pts, color, size, opacity, seed, pr); break;
    case 'pixel': drawPixel(ctx, pts, color, size, opacity, pr?.w?.length ? pr.w : undefined); break;
    case 'halftone': drawHalftone(ctx, pts, color, size, opacity, smooth, pr); break;
    case 'tape': drawTape(ctx, pts, color, size, opacity, seed); break;
    default: drawMixedBrush(ctx, brush, pts, color, size, opacity, seed, smooth, pr);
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

/** A canvas copy of `src` (an alpha mask) drawn at (dx, dy), as alpha only, in a padded scratch. */
function maskAt(name: string, src: CanvasImageSource, W: number, H: number, dx: number, dy: number, blur = 0): OffscreenCanvas {
  const c = scratch(name, W, H);
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, c.width, c.height);
  if (blur > 0) g.filter = `blur(${blur}px)`;
  g.drawImage(src, dx, dy);
  g.filter = 'none';
  return c;
}

/** Keeps `tint` where `c` has alpha (multiplied by alpha `a`). */
function tintIn(c: OffscreenCanvas, W: number, H: number, tint: string): void {
  const g = c.getContext('2d')!;
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = tint;
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'source-over';
}

/** Cuts `cut` (drawn at dx, dy) out of `c`, or keeps only it with 'destination-in'. */
function cutBy(c: OffscreenCanvas, cut: CanvasImageSource, dx: number, dy: number, op: GlobalCompositeOperation): void {
  const g = c.getContext('2d')!;
  g.globalCompositeOperation = op;
  g.drawImage(cut, dx, dy);
  g.globalCompositeOperation = 'source-over';
}

/**
 * Raised, pressed-in and torn-paper fills. Everything is worked out in the mask's own pixels with a margin for the
 * shadow, then drawn over the item's box. Light comes from the top left.
 */
function drawFillEffect(ctx: Ctx, it: FillItem, mask: ImageBitmap): void {
  const k = it.w / mask.width || 1; // canvas px per mask px
  const d = Math.max(1, (it.depth ?? 8) / k);
  const P = Math.ceil(3 * d) + 2;
  const W = mask.width + P * 2, H = mask.height + P * 2;
  const out = scratch('fx-out', W, H);
  const o = out.getContext('2d')!;
  o.setTransform(1, 0, 0, 1, 0, 0);
  o.globalAlpha = 1;
  o.globalCompositeOperation = 'source-over';
  o.clearRect(0, 0, out.width, out.height);
  const put = (c: OffscreenCanvas, alpha: number) => { o.globalAlpha = alpha; o.drawImage(c, 0, 0); o.globalAlpha = 1; };
  drawMixedFill(o, it, mask, P, W, H, d); // cut paper, crumple, stamp, scribble (draws nothing for the looks below)

  if (it.effect === 'raise' || it.effect === 'torn') {
    const lift = it.effect === 'torn' ? 0.6 : 1;
    const sh = maskAt('fx-a', mask, W, H, P + d * 0.5 * lift, P + d * 0.8 * lift, d * 0.8 * lift); // soft drop shadow
    tintIn(sh, W, H, '#000');
    cutBy(sh, mask, P, P, 'destination-out');
    put(sh, it.effect === 'torn' ? 0.35 : 0.42);
  }
  if (it.effect === 'torn') {
    const paper = maskAt('fx-a', mask, W, H, P, P);
    tintIn(paper, W, H, '#fbf8ef');
    put(paper, 1);
    // The colored face sits a little off the torn edge: a white fibrous rim shows on the top-left side.
    const face = maskAt('fx-a', mask, W, H, P, P);
    cutBy(face, mask, P + d * 0.45, P + d * 0.3, 'destination-in');
    tintIn(face, W, H, it.color);
    put(face, 1);
  }
  if (it.effect === 'raise' || it.effect === 'torn') {
    const b = d * (it.effect === 'torn' ? 0.25 : 0.5);
    const lit = maskAt('fx-a', mask, W, H, P, P); // inside, along the top-left edges
    cutBy(lit, mask, P + b, P + b, 'destination-out');
    tintIn(lit, W, H, '#fff');
    const litSoft = maskAt('fx-b', lit, W, H, 0, 0, b * 0.6);
    cutBy(litSoft, mask, P, P, 'destination-in');
    put(litSoft, it.effect === 'torn' ? 0.5 : 0.75);
    const dark = maskAt('fx-a', mask, W, H, P, P); // inside, along the bottom-right edges
    cutBy(dark, mask, P - b, P - b, 'destination-out');
    tintIn(dark, W, H, '#000');
    const darkSoft = maskAt('fx-b', dark, W, H, 0, 0, b * 0.6);
    cutBy(darkSoft, mask, P, P, 'destination-in');
    put(darkSoft, it.effect === 'torn' ? 0.15 : 0.3);
  }
  if (it.effect === 'press') {
    // An inner shadow where the top-left wall falls away, and a lit rim along the bottom right.
    const hole = maskAt('fx-a', mask, W, H, P, P);
    cutBy(hole, mask, P + d * 0.5, P + d * 0.8, 'destination-out');
    tintIn(hole, W, H, '#000');
    const holeSoft = maskAt('fx-b', hole, W, H, 0, 0, d * 0.5);
    cutBy(holeSoft, mask, P, P, 'destination-in');
    put(holeSoft, 0.5);
    const b = d * 0.4;
    const rim = maskAt('fx-a', mask, W, H, P, P);
    cutBy(rim, mask, P - b, P - b, 'destination-out');
    tintIn(rim, W, H, '#fff');
    const rimSoft = maskAt('fx-b', rim, W, H, 0, 0, b * 0.5);
    cutBy(rimSoft, mask, P, P, 'destination-in');
    put(rimSoft, 0.7);
    const floor = maskAt('fx-a', mask, W, H, P, P); // the pressed floor sits a touch darker
    tintIn(floor, W, H, '#000');
    put(floor, 0.05);
  }
  ctx.globalAlpha = it.opacity;
  ctx.drawImage(out, 0, 0, W, H, it.x - P * k, it.y - P * k, W * k, H * k);
}

function drawFill(ctx: Ctx, it: Extract<Item, { kind: 'fill' }>, assets: AssetCache): void {
  const mask = assets.get(it.mask);
  if (!mask) return;
  if (it.effect) { drawFillEffect(ctx, it, mask); return; }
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
      drawBrush(ctx, it.brush, it.points, it.color, it.size, it.opacity, it.seed, true, it.w || it.a ? { w: it.w, a: it.a } : undefined);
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

// Shared with the mixed-media renderers (render/mixed.ts).
export { TILE, at, cutBy, hasPress, layered, lerpAt, makeTile, maskAt, pointsBounds, scratch, strokePath, tintIn, walk };
export type { Bounds, Ctx, Rng };
