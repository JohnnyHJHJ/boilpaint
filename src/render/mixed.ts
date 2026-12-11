import { offsetPolyline, polylineLength, pointAtDistance } from '../model/mixed-media';
import { mulberry32 } from '../model/rng';
import type { BrushId, FillItem } from '../model/types';
import {
  TILE, cutBy, hasPress, layered, lerpAt, makeTile, maskAt, pointsBounds, pressurePath, scratch, strokePath, tintIn, walk,
  type Ctx, type Press,
} from './brushes';

// Mixed-media brushes and lasso looks: paper, print, paint and found objects.

let risoTile: OffscreenCanvas | null = null;
let charcoalTile: OffscreenCanvas | null = null;
let speckTile: OffscreenCanvas | null = null;
/** Coarse print grain: mostly solid ink with pale pinholes. */
const getRiso = () => (risoTile ??= makeTile(0x2c1b3c6d, (r) => (r() < 0.2 ? r() * 0.45 : 0.78 + r() * 0.22)));
/** Charcoal tooth: lots of gaps where the stick skipped over the paper. */
const getCharcoal = () => (charcoalTile ??= makeTile(0x297a2d39, (r, x, y) => {
  const ridge = 0.5 + 0.5 * Math.sin(x * 0.7 + y * 1.3 + r() * 1.5);
  return r() < 0.22 ? r() * 0.3 : 0.55 + 0.45 * ridge * (0.5 + 0.5 * r());
}));
/** Sparse speckle: used to knock tiny light flecks out of paint (chalky gouache, granulating watercolor). */
const getSpeck = () => (speckTile ??= makeTile(0x1b873593, (r) => (r() < 0.12 ? 0.6 + r() * 0.4 : 0)));

/** Fills device box b of `s` with a repeating tile pattern using `op`, offset by the seed. */
function tileOver(s: Ctx, tile: OffscreenCanvas, seed: number, b: [number, number, number, number], op: GlobalCompositeOperation, alpha = 1): void {
  const pat = s.createPattern(tile, 'repeat');
  if (!pat) return;
  const rnd = mulberry32(seed);
  pat.setTransform(new DOMMatrix().translate(Math.floor(rnd() * TILE), Math.floor(rnd() * TILE)));
  s.save();
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.globalCompositeOperation = op;
  s.globalAlpha = alpha;
  s.fillStyle = pat;
  s.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
  s.restore();
}

const scaleOf = (ctx: Ctx) => { const m = ctx.getTransform(); return Math.hypot(m.a, m.b) || 1; };
const line = (s: Ctx, pts: number[], size: number, smooth: boolean, pr?: Press) => {
  if (hasPress(pr)) pressurePath(s, pts, size, pr); else strokePath(s, pts, size, smooth);
};

/** A crease: a lit side toward the top left, a shaded side, and a fine fold line. Color is not used. */
function drawFold(ctx: Ctx, pts: number[], size: number, opacity: number): void {
  const k = scaleOf(ctx);
  // Which side of the stroke faces the light: decided once for the whole stroke so the sides never swap.
  let sx = 0, sy = 0;
  for (let i = 2; i < pts.length; i += 2) { sx += -(pts[i + 1] - pts[i - 1]); sy += pts[i] - pts[i - 2]; }
  const toLight = sx * -1 + sy * -1 >= 0 ? 1 : -1;
  layered(ctx, pointsBounds(pts, size + 4), opacity, (s) => {
    s.filter = `blur(${Math.max(0.4, size * 0.12 * k)}px)`;
    s.strokeStyle = 'rgba(255,255,255,0.85)';
    strokePath(s, offsetPolyline(pts, size * 0.28 * toLight), size * 0.4, true);
    s.strokeStyle = 'rgba(0,0,0,0.32)';
    strokePath(s, offsetPolyline(pts, -size * 0.28 * toLight), size * 0.45, true);
    s.filter = 'none';
    s.strokeStyle = 'rgba(0,0,0,0.3)';
    strokePath(s, pts, Math.max(0.6, size * 0.06), true);
  });
}

/** Risograph: the color and a fluorescent pink layer, printed a little out of line, with coarse print grain. */
function drawRiso(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  const rnd = mulberry32(seed);
  const dx = size * (0.14 + rnd() * 0.1), dy = size * (0.1 + rnd() * 0.1);
  layered(ctx, pointsBounds(pts, size / 2 + size * 0.3 + 2), opacity * 0.92,
    (s) => {
      s.save();
      s.translate(dx, dy);
      s.strokeStyle = s.fillStyle = '#ff4fa3';
      line(s, pts, size, smooth, pr);
      s.restore();
      s.globalCompositeOperation = 'multiply';
      s.strokeStyle = s.fillStyle = color;
      line(s, pts, size, smooth, pr);
      s.globalCompositeOperation = 'source-over';
    },
    (s, b) => tileOver(s, getRiso(), seed, b, 'destination-in'));
}

/** Linocut: bold ink with white gouge marks carved along the stroke. */
function drawLinocut(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  const rnd = mulberry32(seed);
  layered(ctx, pointsBounds(pts, size / 2 + 2), opacity, (s) => {
    s.strokeStyle = s.fillStyle = color;
    line(s, pts, size, smooth, pr);
    s.globalCompositeOperation = 'destination-out';
    s.fillStyle = '#000';
    walk(pts, Math.max(2, size * 0.22), (x, y, i) => {
      if (rnd() < 0.25) return;
      const j = Math.max(1, i);
      let ux = pts[j * 2] - pts[j * 2 - 2], uy = pts[j * 2 + 1] - pts[j * 2 - 1];
      const len = Math.hypot(ux, uy) || 1;
      ux /= len; uy /= len;
      const nx = -uy, ny = ux;
      if (rnd() < 0.35) {
        // a nick carved in from the edge: a thin wedge pointing into the ink
        const side = rnd() < 0.5 ? 1 : -1;
        const ex = x + nx * side * size * 0.52, ey = y + ny * side * size * 0.52;
        const deep = size * (0.15 + rnd() * 0.3), wide = size * (0.04 + rnd() * 0.06);
        s.beginPath();
        s.moveTo(ex + ux * wide, ey + uy * wide);
        s.lineTo(ex - ux * wide, ey - uy * wide);
        s.lineTo(ex - nx * side * deep + ux * (rnd() - 0.5) * wide * 3, ey - ny * side * deep + uy * (rnd() - 0.5) * wide * 3);
        s.closePath();
        s.fill();
        return;
      }
      // a gouge mark: a thin sliver tapering at both ends, roughly along the stroke at a slight angle
      const off = (rnd() - 0.5) * size * 0.7;
      const tilt = (rnd() - 0.5) * 0.7;
      const dx = ux * Math.cos(tilt) - nx * Math.sin(tilt), dy = uy * Math.cos(tilt) - ny * Math.sin(tilt);
      const cx = x + nx * off, cy = y + ny * off;
      const half = size * (0.08 + rnd() * 0.3);
      const fat = Math.max(0.5, size * (0.025 + rnd() * 0.05));
      s.beginPath();
      s.moveTo(cx - dx * half, cy - dy * half);
      s.quadraticCurveTo(cx - dy * fat * 2, cy + dx * fat * 2, cx + dx * half, cy + dy * half);
      s.quadraticCurveTo(cx + dy * fat * 0.5, cy - dx * fat * 0.5, cx - dx * half, cy - dy * half);
      s.fill();
    });
    s.globalCompositeOperation = 'source-over';
  });
}

/** A fixed hash of a lattice point, 0..1. */
function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Photocopy: hard-edged, all-or-nothing toner with ragged edges and stray specks around the line. */
function drawPhotocopy(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  const m = ctx.getTransform();
  const k = scaleOf(ctx);
  layered(ctx, pointsBounds(pts, size / 2 + size * 0.3 + 3), opacity,
    (s) => {
      s.strokeStyle = s.fillStyle = '#000';
      s.filter = `blur(${Math.max(0.6, size * 0.14 * k)}px)`;
      line(s, pts, size * 0.9, smooth, pr);
      s.filter = 'none';
    },
    (s, b) => {
      const [x0, y0, x1, y1] = b;
      const w = x1 - x0, h = y1 - y0;
      const img = s.getImageData(x0, y0, w, h);
      const d = img.data;
      const inv = m.inverse();
      const grain = Math.max(1, 1.4 / k); // toner grain in drawing px, so it stays put when zoomed
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const c = d[i + 3] / 255;
          if (c <= 0) continue;
          const px = x0 + x + 0.5, py = y0 + y + 0.5;
          const lx = inv.a * px + inv.c * py + inv.e, ly = inv.b * px + inv.d * py + inv.f;
          const n = hash2(Math.floor(lx / grain), Math.floor(ly / grain), seed);
          const on = c + (n - 0.5) * 0.55 > 0.5 || (c > 0.05 && n > 0.993); // ragged edge, plus stray toner specks
          d[i + 3] = on ? 255 : 0;
        }
      }
      s.putImageData(img, x0, y0);
      s.globalCompositeOperation = 'source-in';
      s.fillStyle = color;
      s.fillRect(x0, y0, w, h);
      s.globalCompositeOperation = 'source-over';
    });
}

/** Gouache: flat, opaque paint laid by bristles; the outer bristles run dry and break up. Slightly chalky. */
function drawGouache(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number): void {
  const rnd = mulberry32(seed);
  const n = Math.max(3, Math.min(14, Math.round(size / 3)));
  layered(ctx, pointsBounds(pts, size / 2 + 2), opacity,
    (s) => {
      s.strokeStyle = s.fillStyle = color;
      for (let j = 0; j < n; j++) {
        const f = -0.5 + (j + 0.5) / n;
        const edge = Math.max(0, Math.abs(f) * 2 - 0.45); // 0 in the middle, up to 0.55 at the edges
        if (edge > 0) s.setLineDash([size * (0.8 + rnd() * 3), size * edge * (0.6 + rnd() * 1.8)]);
        else s.setLineDash([]);
        s.lineDashOffset = rnd() * size * 4;
        strokePath(s, offsetPolyline(pts, f * size * 0.92), (size / n) * (edge > 0 ? 1.2 : 1.9), true);
      }
      s.setLineDash([]);
    },
    (s, b) => tileOver(s, getSpeck(), seed, b, 'destination-out', 0.35));
}

/** Watercolor: a see-through wash whose pigment pools at the edges, with a little granulation. */
function drawWatercolor(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  const k = scaleOf(ctx);
  layered(ctx, pointsBounds(pts, size / 2 + size * 0.2 + 2), opacity * 0.8,
    (s) => {
      s.strokeStyle = s.fillStyle = color;
      s.filter = `blur(${Math.max(0.5, size * 0.05 * k)}px)`;
      line(s, pts, size, smooth, pr);
      s.filter = 'none';
    },
    (s, b) => {
      const [x0, y0, x1, y1] = b;
      const w = x1 - x0, h = y1 - y0;
      const soft = scratch('wc-soft', s.canvas.width, s.canvas.height);
      const g = soft.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = 'copy';
      g.filter = `blur(${Math.max(1, size * 0.28 * k)}px)`;
      g.drawImage(s.canvas, x0, y0, w, h, x0, y0, w, h);
      g.filter = 'none';
      g.globalCompositeOperation = 'source-over';
      // The blurred copy is strong in the middle and weak at the edge: taking it away thins the middle, so the edge pools.
      s.globalCompositeOperation = 'destination-out';
      s.globalAlpha = 0.55;
      s.drawImage(soft, x0, y0, w, h, x0, y0, w, h);
      s.globalAlpha = 1;
      s.globalCompositeOperation = 'source-over';
      tileOver(s, getSpeck(), seed, b, 'destination-out', 0.5);
    });
}

/** Charcoal: dark, grainy, with a soft smudge around it. */
function drawCharcoal(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  const k = scaleOf(ctx);
  layered(ctx, pointsBounds(pts, size * 1.1 + 2), opacity,
    (s) => {
      s.strokeStyle = s.fillStyle = color;
      s.globalAlpha = 0.2;
      s.filter = `blur(${Math.max(1, size * 0.2 * k)}px)`;
      strokePath(s, pts, size * 1.3, smooth);
      s.globalAlpha = 1;
      s.filter = `blur(${Math.max(0.3, size * 0.04 * k)}px)`;
      line(s, pts, size * 0.85, smooth, pr);
      s.filter = 'none';
    },
    (s, b) => tileOver(s, getCharcoal(), seed, b, 'destination-in'));
}

/** Glitter: little turned flakes of the color, some catching the light, some in shadow. */
function drawGlitter(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, pr?: Press): void {
  const rnd = mulberry32(seed);
  walk(pts, Math.max(1, size * 0.08), (x, y, i, t) => {
    const f = pr?.w ? lerpAt(pr.w, i, t) : 1;
    const count = 3 + Math.floor(rnd() * 4);
    for (let c = 0; c < count; c++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * (size / 2) * f;
      const side = Math.max(1.2, size * 0.1 * (0.5 + rnd()));
      const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rnd() * Math.PI);
      ctx.globalAlpha = opacity;
      ctx.fillStyle = color;
      ctx.fillRect(-side / 2, -side / 2, side, side);
      const glint = rnd();
      if (glint < 0.3) { ctx.fillStyle = `rgba(255,255,255,${0.35 + rnd() * 0.5})`; ctx.fillRect(-side / 2, -side / 2, side, side); }
      else if (glint > 0.75) { ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(-side / 2, -side / 2, side, side); }
      ctx.restore();
    }
  });
}

/** Stitch: dashes of thread with a sheen, and a needle hole at each end of every stitch. */
function drawStitch(ctx: Ctx, pts: number[], color: string, size: number, opacity: number): void {
  const tw = Math.max(2, size * 0.38);
  const dash = Math.max(3, size * 1.4), gap = Math.max(2, size * 0.7);
  const total = polylineLength(pts);
  ctx.globalAlpha = opacity;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([dash, gap]);
  ctx.strokeStyle = color;
  strokePath(ctx, pts, tw, false);
  ctx.globalAlpha = opacity * 0.4;
  ctx.strokeStyle = '#fff';
  ctx.save();
  ctx.translate(-tw * 0.15, -tw * 0.15);
  strokePath(ctx, pts, tw * 0.3, false);
  ctx.restore();
  ctx.setLineDash([]);
  ctx.globalAlpha = opacity * 0.55;
  ctx.fillStyle = '#2a2420';
  const hole = (dist: number) => {
    const [x, y] = pointAtDistance(pts, dist);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.6, tw * 0.32), 0, Math.PI * 2);
    ctx.fill();
  };
  for (let s = 0; s <= total; s += dash + gap) { hole(s); hole(Math.min(total, s + dash)); }
}

/** Staple: a metal staple from where the pen went down to where it lifted (a tap lays one flat). Color is not used. */
function drawStaple(ctx: Ctx, pts: number[], size: number, opacity: number): void {
  const n = pts.length / 2;
  if (n === 0) return;
  const ax = pts[0], ay = pts[1];
  let bx = pts[n * 2 - 2], by = pts[n * 2 - 1];
  let len = Math.hypot(bx - ax, by - ay);
  if (len < size * 0.8) { bx = ax + size * 0.8; by = ay; len = size * 0.8; } // a tap: a flat staple, its size long
  const ux = (bx - ax) / len, uy = (by - ay) / len;
  const w = Math.max(1.5, size * 0.12);
  ctx.globalAlpha = opacity;
  ctx.lineCap = 'butt';
  ctx.save();
  ctx.filter = `blur(${Math.max(0.5, w * 0.5)}px)`;
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.lineWidth = w;
  ctx.beginPath(); ctx.moveTo(ax + w * 0.4, ay + w * 0.7); ctx.lineTo(bx + w * 0.4, by + w * 0.7); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#9aa1ad';
  ctx.lineWidth = w;
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  ctx.strokeStyle = '#eef1f6';
  ctx.lineWidth = w * 0.35;
  ctx.beginPath(); ctx.moveTo(ax + uy * w * 0.2, ay - ux * w * 0.2); ctx.lineTo(bx + uy * w * 0.2, by - ux * w * 0.2); ctx.stroke();
  ctx.fillStyle = '#4d5260'; // where the legs go through the paper
  for (const [x, y] of [[ax, ay], [bx, by]]) { ctx.beginPath(); ctx.arc(x, y, w * 0.6, 0, Math.PI * 2); ctx.fill(); }
}

export const COFFEE = '#6f4219';

/** Coffee ring: centred where the pen went down, as wide as the drag (or the size for a tap): an uneven stained rim. */
function drawCoffee(ctx: Ctx, pts: number[], size: number, opacity: number, seed: number): void {
  const n = pts.length / 2;
  if (n === 0) return;
  const rnd = mulberry32(seed);
  const cx = pts[0], cy = pts[1];
  const r = Math.max(size / 2, Math.hypot(pts[n * 2 - 2] - cx, pts[n * 2 - 1] - cy));
  const phase = [rnd() * 6.3, rnd() * 6.3, rnd() * 6.3];
  const wob = (a: number) => 0.5 + 0.25 * Math.sin(a * 2 + phase[0]) + 0.15 * Math.sin(a * 5 + phase[1]) + 0.1 * Math.sin(a * 11 + phase[2]);
  ctx.globalAlpha = opacity * 0.07;
  ctx.fillStyle = COFFEE;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = COFFEE;
  ctx.lineCap = 'round';
  const rim = (rr: number, ox: number, oy: number, strength: number, from: number, to: number) => {
    const steps = 96;
    for (let i = 0; i < steps; i++) {
      const a0 = from + ((to - from) * i) / steps, a1 = from + ((to - from) * (i + 1)) / steps;
      const v = wob(a0);
      ctx.globalAlpha = opacity * strength * (0.3 + 0.7 * v);
      ctx.lineWidth = Math.max(0.6, rr * 0.045 * (0.4 + v));
      ctx.beginPath(); ctx.arc(cx + ox, cy + oy, rr, a0, a1); ctx.stroke();
    }
  };
  rim(r, 0, 0, 0.55, 0, Math.PI * 2);
  const start = rnd() * Math.PI * 2; // a second, partial ring from the cup being set down twice
  rim(r * (0.97 + rnd() * 0.04), r * 0.05 * (rnd() - 0.5), r * 0.05 * (rnd() - 0.5), 0.25, start, start + Math.PI * (0.6 + rnd() * 0.8));
  ctx.fillStyle = COFFEE;
  for (let i = 0; i < 3; i++) { // a few drips just outside
    if (rnd() < 0.4) continue;
    const a = rnd() * Math.PI * 2, d = r * (1.06 + rnd() * 0.12);
    ctx.globalAlpha = opacity * 0.3;
    ctx.beginPath(); ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, Math.max(0.8, r * 0.025 * (0.5 + rnd())), 0, Math.PI * 2); ctx.fill();
  }
}

/** Draws the mixed-media brushes; false for the others. */
export function drawMixedBrush(ctx: Ctx, brush: BrushId, pts: number[], color: string, size: number, opacity: number,
  seed: number, smooth: boolean, pr?: Press): boolean {
  switch (brush) {
    case 'fold': drawFold(ctx, pts, size, opacity); return true;
    case 'riso': drawRiso(ctx, pts, color, size, opacity, seed, smooth, pr); return true;
    case 'linocut': drawLinocut(ctx, pts, color, size, opacity, seed, smooth, pr); return true;
    case 'photocopy': drawPhotocopy(ctx, pts, color, size, opacity, seed, smooth, pr); return true;
    case 'gouache': drawGouache(ctx, pts, color, size, opacity, seed); return true;
    case 'watercolor': drawWatercolor(ctx, pts, color, size, opacity, seed, smooth, pr); return true;
    case 'charcoal': drawCharcoal(ctx, pts, color, size, opacity, seed, smooth, pr); return true;
    case 'glitter': drawGlitter(ctx, pts, color, size, opacity, seed, pr); return true;
    case 'stitch': drawStitch(ctx, pts, color, size, opacity); return true;
    case 'staple': drawStaple(ctx, pts, size, opacity); return true;
    case 'coffee': drawCoffee(ctx, pts, size, opacity, seed); return true;
    default: return false;
  }
}

/** A seed from an item id, so a lasso look keeps the same creases and patches every time it is drawn. */
function seedOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/**
 * Cut paper, crumple, rubber stamp and scribble fill, drawn into `o` (mask px, margin P). Returns false for the
 * other looks.
 */
export function drawMixedFill(o: Ctx, it: FillItem, mask: ImageBitmap, P: number, W: number, H: number, d: number): boolean {
  const put = (c: OffscreenCanvas, alpha: number) => { o.globalAlpha = alpha; o.drawImage(c, 0, 0); o.globalAlpha = 1; };
  const rnd = mulberry32(seedOf(it.id));
  const mw = mask.width, mh = mask.height;
  switch (it.effect) {
    case 'cut': {
      const sh = maskAt('fx-a', mask, W, H, P + d * 0.35, P + d * 0.55, d * 0.35); // a crisp, close shadow
      tintIn(sh, W, H, '#000');
      cutBy(sh, mask, P, P, 'destination-out');
      put(sh, 0.4);
      const face = maskAt('fx-a', mask, W, H, P, P);
      tintIn(face, W, H, it.color);
      put(face, 1);
      const lit = maskAt('fx-a', mask, W, H, P, P); // a hairline of light along the cut's top-left edge
      cutBy(lit, mask, P + Math.max(1, d * 0.15), P + Math.max(1, d * 0.15), 'destination-out');
      tintIn(lit, W, H, '#fff');
      put(lit, 0.45);
      return true;
    }
    case 'crumple': {
      // Creases: straight folds across the area, each with a lit and a shaded side, and faint facets between.
      const layer = scratch('fx-b', W, H);
      const g = layer.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, layer.width, layer.height);
      const pick = () => [P + rnd() * mw, P + rnd() * mh] as const;
      for (let i = 0; i < 9; i++) { // facets
        const [x0, y0] = pick(), [x1, y1] = pick(), [x2, y2] = pick();
        g.fillStyle = rnd() < 0.5 ? `rgba(0,0,0,${0.025 + rnd() * 0.035})` : `rgba(255,255,255,${0.06 + rnd() * 0.1})`;
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.lineTo(x2, y2); g.closePath(); g.fill();
      }
      const creases = 4 + Math.floor((mw + mh) / Math.max(60, d * 18));
      g.lineCap = 'round';
      for (let i = 0; i < Math.min(28, creases); i++) {
        const [ax, ay] = pick(), [bx, by] = pick();
        // A crease runs right across the sheet: stretch it well past both points (the loop clips it).
        const x0 = ax - (bx - ax) * 3, y0 = ay - (by - ay) * 3, x1 = bx + (bx - ax) * 3, y1 = by + (by - ay) * 3;
        const len = Math.hypot(x1 - x0, y1 - y0) || 1;
        const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
        const side = nx + ny < 0 ? 1 : -1; // the side toward the top left is lit
        const o2 = Math.max(0.8, d * 0.18);
        g.filter = `blur(${Math.max(0.6, d * 0.2)}px)`;
        g.lineWidth = Math.max(1, d * 0.35);
        g.strokeStyle = 'rgba(255,255,255,0.6)';
        g.beginPath(); g.moveTo(x0 + nx * o2 * side, y0 + ny * o2 * side); g.lineTo(x1 + nx * o2 * side, y1 + ny * o2 * side); g.stroke();
        g.strokeStyle = 'rgba(0,0,0,0.2)';
        g.beginPath(); g.moveTo(x0 - nx * o2 * side, y0 - ny * o2 * side); g.lineTo(x1 - nx * o2 * side, y1 - ny * o2 * side); g.stroke();
        g.filter = 'none';
      }
      cutBy(layer, mask, P, P, 'destination-in');
      put(layer, 1);
      return true;
    }
    case 'stamp': {
      // Patchy ink: a few soft blotches where the stamp didn't take, a faded rim, and fine pinholes.
      const ink = maskAt('fx-a', mask, W, H, P, P);
      tintIn(ink, W, H, it.color);
      const g = ink.getContext('2d')!;
      g.globalCompositeOperation = 'destination-out';
      g.filter = `blur(${Math.max(2, Math.min(mw, mh) * 0.06)}px)`;
      const blots = 5 + Math.floor(rnd() * 6);
      for (let i = 0; i < blots; i++) {
        g.fillStyle = `rgba(0,0,0,${0.25 + rnd() * 0.45})`;
        g.beginPath();
        g.ellipse(P + rnd() * mw, P + rnd() * mh, Math.max(2, mw * (0.05 + rnd() * 0.15)), Math.max(2, mh * (0.03 + rnd() * 0.1)), rnd() * Math.PI, 0, Math.PI * 2);
        g.fill();
      }
      g.filter = 'none';
      g.globalCompositeOperation = 'source-over';
      const soft = maskAt('fx-b', mask, W, H, P, P, Math.max(1, d * 0.4)); // the rim prints a little lighter
      cutBy(ink, soft, 0, 0, 'destination-in');
      tileOver(g, getRiso(), seedOf(it.id), [0, 0, W, H], 'destination-in');
      put(ink, 0.92);
      return true;
    }
    case 'scribble': {
      // Loose back-and-forth hatching across the area, at a slant, clipped to the loop.
      const layer = scratch('fx-b', W, H);
      const g = layer.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, layer.width, layer.height);
      const gap = Math.max(3, d * 1.1);
      const ang = -Math.PI / 4 + (rnd() - 0.5) * 0.4;
      const cs = Math.cos(ang), sn = Math.sin(ang);
      const cxm = P + mw / 2, cym = P + mh / 2, R = Math.hypot(mw, mh) / 2 + gap;
      g.strokeStyle = it.color;
      g.lineWidth = Math.max(1, d * 0.3);
      g.lineJoin = g.lineCap = 'round';
      g.beginPath();
      let first = true;
      for (let v = -R, k = 0; v <= R; v += gap, k++) {
        const u = (k % 2 ? 1 : -1) * R * (0.95 + rnd() * 0.1); // the scribble turns back at alternate ends
        const vv = v + (rnd() - 0.5) * gap * 0.5;
        const x = cxm + cs * u - sn * vv, y = cym + sn * u + cs * vv;
        if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y);
      }
      g.stroke();
      cutBy(layer, mask, P, P, 'destination-in');
      put(layer, 1);
      return true;
    }
    default:
      return false;
  }
}
