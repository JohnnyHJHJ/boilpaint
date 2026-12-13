import { halftoneCell, offsetPolyline, pointAtDistance, polylineLength, simplifyPolyline } from '../model/mixed-media';
import { mulberry32 } from '../model/rng';
import type { BrushId, FillItem } from '../model/types';
import {
  TILE, at, cutBy, hasPress, layered, lerpAt, makeTile, maskAt, pointsBounds, pressurePath, scratch, strokePath, tintIn, walk,
  type Bounds, type Ctx, type Press, type Rng,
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

/**
 * While the live preview draws a stroke bit by bit, `on` is set and `from` is how far along the stroke (drawing px)
 * the bit starts, so dashed brushes carry their pattern on and brushes that need the whole stroke can hold back
 * (watercolor's pooled edge appears when the pen lifts).
 */
export const live = { on: false, from: 0 };

/**
 * Draws `draw` softened by about `blurPx` device px, cheaply: drawn small into a scratch and scaled back up with
 * smoothing (the graphics chip does this fast; a canvas blur filter runs in software). `b`: the device box to cover.
 */
function soft(s: Ctx, b: Bounds, blurPx: number, draw: (g: Ctx) => void): void {
  const k = Math.max(1, blurPx * 1.3);
  if (k < 1.4) { draw(s); return; }
  const [x0, y0, x1, y1] = b;
  const sw = Math.ceil((x1 - x0) / k) + 2, sh = Math.ceil((y1 - y0) / k) + 2;
  const c = scratch('soft', sw, sh);
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.filter = 'none';
  g.clearRect(0, 0, sw, sh);
  g.setTransform(new DOMMatrix().scale(1 / k).translate(-x0 + k, -y0 + k).multiply(s.getTransform()));
  draw(g);
  s.save();
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.imageSmoothingEnabled = true;
  s.imageSmoothingQuality = 'medium';
  s.drawImage(c, 0, 0, sw, sh, x0 - k, y0 - k, sw * k, sh * k);
  s.restore();
}

/**
 * A see-through line. While drawing (live), pieces share their end points, so round caps would overlap and leave a
 * darker dot at every join: live pieces get flat ends instead.
 */
function seeThrough(s: Ctx, pts: number[], width: number, smooth: boolean): void {
  if (!live.on || pts.length < 4) { strokePath(s, pts, width, smooth); return; }
  s.lineWidth = width;
  s.lineCap = 'butt';
  s.lineJoin = 'round';
  s.beginPath();
  s.moveTo(pts[0], pts[1]);
  for (let i = 2; i + 1 < pts.length; i += 2) s.lineTo(pts[i], pts[i + 1]);
  s.stroke();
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
  layered(ctx, pointsBounds(pts, size + 4), opacity, (s, b) => {
    soft(s, b, size * 0.12 * k, (g) => {
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      seeThrough(g, offsetPolyline(pts, size * 0.28 * toLight), size * 0.4, true);
      g.strokeStyle = 'rgba(0,0,0,0.32)';
      seeThrough(g, offsetPolyline(pts, -size * 0.28 * toLight), size * 0.45, true);
    });
    s.strokeStyle = 'rgba(0,0,0,0.3)';
    seeThrough(s, pts, Math.max(0.6, size * 0.06), true);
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

/**
 * Photocopy: hard-edged toner with a ragged fringe, a few dropouts inside and stray specks around the line. Built from
 * small squares of toner (one path, one fill), so it costs about as much as a plain stroke.
 */
function drawPhotocopy(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  const rnd = mulberry32(seed);
  const k = scaleOf(ctx);
  const grain = Math.max(1, 1.5 / k); // a toner grain is about a screen pixel and a half
  layered(ctx, pointsBounds(pts, size / 2 + size * 0.3 + 3), opacity, (s) => {
    s.strokeStyle = s.fillStyle = color;
    line(s, pts, size * 0.78, smooth, pr);
    s.beginPath();
    let inPath = 0;
    walk(pts, Math.max(grain, size * 0.06), (x, y, i, t) => {
      if (inPath > 200) { s.fill(); s.beginPath(); inPath = 0; } // small batches fill faster than one huge path
      inPath += 5;
      const f = pr?.w ? lerpAt(pr.w, i, t) : 1;
      const r = size * 0.39 * f;
      for (let n = 0; n < 4; n++) { // the ragged fringe: toner just outside and inside the edge
        const a = rnd() * Math.PI * 2, d = r + (rnd() - 0.35) * size * 0.14;
        const q = grain * (1 + rnd() * 1.5);
        s.rect(x + Math.cos(a) * d - q / 2, y + Math.sin(a) * d - q / 2, q, q);
      }
      if (rnd() < 0.12) { // a stray speck further out
        const a = rnd() * Math.PI * 2, d = r + size * (0.15 + rnd() * 0.35);
        s.rect(x + Math.cos(a) * d, y + Math.sin(a) * d, grain, grain);
      }
    });
    s.fill();
    s.globalCompositeOperation = 'destination-out'; // dropouts where the toner didn't take
    s.beginPath();
    walk(pts, Math.max(grain * 2, size * 0.2), (x, y) => {
      if (rnd() < 0.6) return;
      const a = rnd() * Math.PI * 2, d = rnd() * size * 0.3;
      const q = grain * (1 + rnd() * 2);
      s.rect(x + Math.cos(a) * d, y + Math.sin(a) * d, q, q);
    });
    s.fill();
    s.globalCompositeOperation = 'source-over';
  });
}

/** Gouache: flat, opaque paint laid by bristles; the outer bristles run dry and break up. Slightly chalky. */
function drawGouache(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number): void {
  const rnd = mulberry32(seed);
  const n = Math.max(3, Math.min(14, Math.round(size / 3)));
  const from = live.on ? live.from : 0; // while drawing, each bit carries the dry-brush pattern on
  layered(ctx, pointsBounds(pts, size / 2 + 2), opacity,
    (s) => {
      s.strokeStyle = s.fillStyle = color;
      for (let j = 0; j < n; j++) {
        const f = -0.5 + (j + 0.5) / n;
        const edge = Math.max(0, Math.abs(f) * 2 - 0.45); // 0 in the middle, up to 0.55 at the edges
        const dash = size * (0.8 + rnd() * 3), gap = size * edge * (0.6 + rnd() * 1.8), offset = rnd() * size * 4;
        if (edge > 0) { s.setLineDash([dash, gap]); s.lineDashOffset = offset + from; } else s.setLineDash([]);
        strokePath(s, offsetPolyline(pts, f * size * 0.92), (size / n) * (edge > 0 ? 1.2 : 1.9), !live.on);
      }
      s.setLineDash([]);
    },
    (s, b) => tileOver(s, getSpeck(), seed, b, 'destination-out', 0.35));
}

/** Watercolor: a see-through wash whose pigment pools at the edges, with a little granulation. */
function drawWatercolor(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  const k = scaleOf(ctx);
  // While drawing, pieces are full strength and the preview fades them once (see live-stroke.ts), so joins don't bead.
  layered(ctx, pointsBounds(pts, size / 2 + size * 0.2 + 2), live.on ? opacity : opacity * 0.8,
    (s, b) => {
      s.strokeStyle = s.fillStyle = color;
      soft(s, b, size * 0.05 * k, (g) => { g.strokeStyle = g.fillStyle = color; line(g, pts, size, smooth, pr); });
    },
    (s, b) => {
      if (!live.on) poolEdge(s, b, size, k);
      tileOver(s, getSpeck(), seed, b, 'destination-out', 0.5);
    });
}

/**
 * A softened copy is strong in the middle and weak at the edge: taking it away thins the middle, so the edge pools.
 * It needs the whole stroke, so watercolors call it when the pen lifts.
 */
function poolEdge(s: Ctx, b: Bounds, size: number, k: number): void {
  const [x0, y0, x1, y1] = b;
  const w = x1 - x0, h = y1 - y0;
  const copy = scratch('wc-copy', s.canvas.width, s.canvas.height);
  const cg = copy.getContext('2d')!;
  cg.setTransform(1, 0, 0, 1, 0, 0);
  cg.globalCompositeOperation = 'copy';
  cg.drawImage(s.canvas, x0, y0, w, h, x0, y0, w, h);
  cg.globalCompositeOperation = 'source-over';
  // The softened copy: drawn small and scaled back up.
  const kk = Math.max(1, size * 0.28 * k * 1.3);
  const sw = Math.ceil(w / kk) + 2, sh = Math.ceil(h / kk) + 2;
  const small = scratch('wc-small', sw, sh);
  const sg = small.getContext('2d')!;
  sg.setTransform(1, 0, 0, 1, 0, 0);
  sg.globalCompositeOperation = 'copy';
  sg.imageSmoothingEnabled = true;
  sg.drawImage(copy, x0, y0, w, h, 1, 1, w / kk, h / kk);
  sg.globalCompositeOperation = 'source-over';
  s.save();
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.globalCompositeOperation = 'destination-out';
  s.globalAlpha = 0.55;
  s.imageSmoothingEnabled = true;
  s.drawImage(small, 0, 0, sw, sh, x0 - kk, y0 - kk, sw * kk, sh * kk);
  s.restore();
}

/** Cauliflower blooms (backruns): where wet paint crept back into drying paint, a pale patch with a dark frilly rim. */
function blooms(s: Ctx, pts: number[], size: number, seed: number, color: string): void {
  const rnd = mulberry32((seed * 7 + 1) >>> 0);
  const n = pts.length / 2;
  if (n < 1) return;
  let len = 0;
  for (let i = 1; i < n; i++) len += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  const count = Math.min(5, 1 + Math.floor(len / (size * 3)));
  for (let c = 0; c < count; c++) {
    const at = Math.floor(rnd() * n);
    const cx = pts[at * 2] + (rnd() - 0.5) * size * 0.3, cy = pts[at * 2 + 1] + (rnd() - 0.5) * size * 0.3;
    const r = size * (0.3 + rnd() * 0.3);
    // An uneven blob with a frilly rim: a few slow wobbles plus many small bumps, each its own size.
    const waves = [2, 3, 5, 9, 14, 21].map((h) => [h, (h < 6 ? 0.08 : 0.035) * (0.4 + rnd()), rnd() * 6.28]);
    const path = new Path2D();
    for (let a = 0; a <= 120; a++) {
      const t = (a / 120) * Math.PI * 2;
      let rr = r;
      for (const [h, amp, ph] of waves) rr += r * amp * Math.sin(t * h + ph);
      const x = cx + Math.cos(t) * rr, y = cy + Math.sin(t) * rr;
      if (a === 0) path.moveTo(x, y); else path.lineTo(x, y);
    }
    path.closePath();
    s.save();
    s.globalCompositeOperation = 'destination-out';
    s.globalAlpha = 0.3;
    s.fill(path);
    s.globalCompositeOperation = 'source-atop'; // the rim only where there is paint
    s.globalAlpha = 0.9;
    s.strokeStyle = color;
    s.lineWidth = Math.max(1, size * 0.035);
    s.lineJoin = 'round';
    s.stroke(path);
    s.restore();
  }
}

/** Wet watercolor: it bleeds a little past the line, pools at the edge and dries with cauliflower blooms. */
function drawBloom(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  const k = scaleOf(ctx);
  layered(ctx, pointsBounds(pts, size / 2 + size * 0.45 + 2), live.on ? opacity : opacity * 0.8,
    (s, b) => {
      s.strokeStyle = s.fillStyle = color;
      if (!live.on) { // the bleed: a faint wider wash that spread after the pen lifted
        s.globalAlpha = 0.3;
        soft(s, b, size * 0.22 * k, (g) => { g.strokeStyle = g.fillStyle = color; line(g, pts, size * 1.4, smooth, pr); });
        s.globalAlpha = 1;
      }
      soft(s, b, size * 0.05 * k, (g) => { g.strokeStyle = g.fillStyle = color; line(g, pts, size, smooth, pr); });
    },
    (s, b) => {
      if (!live.on) { poolEdge(s, b, size, k); blooms(s, pts, size, seed, color); }
      tileOver(s, getSpeck(), seed, b, 'destination-out', 0.5);
    });
}

/** Charcoal: dark, grainy, with a soft smudge around it. */
function drawCharcoal(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, smooth: boolean, pr?: Press): void {
  const k = scaleOf(ctx);
  layered(ctx, pointsBounds(pts, size * 1.1 + 2), opacity,
    (s, b) => {
      s.globalAlpha = 0.2;
      soft(s, b, size * 0.2 * k, (g) => { g.strokeStyle = g.fillStyle = color; seeThrough(g, pts, size * 1.3, smooth); });
      s.globalAlpha = 1;
      s.strokeStyle = s.fillStyle = color;
      line(s, pts, size * 0.85, smooth, pr);
    },
    (s, b) => { if (!live.on) applyCharcoalGrain(s, seed, b); }); // while drawing, the preview grains it once (live-stroke.ts)
}

/** Cuts charcoal's grain into device box b of `s`. Shared with the live preview so both grain the same way. */
export function applyCharcoalGrain(s: Ctx, seed: number, b: [number, number, number, number]): void {
  tileOver(s, getCharcoal(), seed, b, 'destination-in');
}

const FLAKE_PX = 16; // flake picture size; drawn scaled to each flake's size
const FLAKE_TURNS = 6;
const flakeCache = new Map<string, OffscreenCanvas[]>();
/** Pre-drawn flakes for a color: a few turns, each plain, catching the light, and in shadow. Small LRU. */
function flakesFor(color: string): OffscreenCanvas[] {
  const hit = flakeCache.get(color);
  if (hit) return hit;
  const out: OffscreenCanvas[] = [];
  for (const shade of ['', 'rgba(255,255,255,0.6)', 'rgba(0,0,0,0.3)']) {
    for (let t = 0; t < FLAKE_TURNS; t++) {
      const c = new OffscreenCanvas(FLAKE_PX, FLAKE_PX);
      const g = c.getContext('2d')!;
      g.translate(FLAKE_PX / 2, FLAKE_PX / 2);
      g.rotate((t / FLAKE_TURNS) * Math.PI / 2);
      const h = FLAKE_PX * 0.32;
      g.fillStyle = color;
      g.fillRect(-h, -h, h * 2, h * 2);
      if (shade) { g.fillStyle = shade; g.fillRect(-h, -h, h * 2, h * 2); }
      out.push(c);
    }
  }
  flakeCache.set(color, out);
  if (flakeCache.size > 8) flakeCache.delete(flakeCache.keys().next().value!);
  return out;
}

/** Glitter: little turned flakes of the color, some catching the light, some in shadow (pre-drawn, stamped). */
function drawGlitter(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number, pr?: Press): void {
  const rnd = mulberry32(seed);
  const flakes = flakesFor(color);
  ctx.globalAlpha = opacity;
  walk(pts, Math.max(1.5, size * 0.12), (x, y, i, t) => {
    const f = pr?.w ? lerpAt(pr.w, i, t) : 1;
    const count = 2 + Math.floor(rnd() * 4);
    for (let c = 0; c < count; c++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * (size / 2) * f;
      const side = Math.max(1.6, size * 0.18 * (0.5 + rnd())); // the picture's flake fills about 2/3 of it
      const turn = Math.floor(rnd() * FLAKE_TURNS);
      const glint = rnd();
      const shade = glint < 0.3 ? 1 : glint > 0.75 ? 2 : 0;
      ctx.drawImage(flakes[shade * FLAKE_TURNS + turn], x + Math.cos(a) * d - side / 2, y + Math.sin(a) * d - side / 2, side, side);
    }
  });
}

/** Stitch: dashes of thread with a sheen, and a needle hole at each end of every stitch. */
function drawStitch(ctx: Ctx, pts: number[], color: string, size: number, opacity: number): void {
  const tw = Math.max(2, size * 0.38);
  const dash = Math.max(3, size * 1.4), gap = Math.max(2, size * 0.7);
  const from = live.on ? live.from : 0; // while drawing, each bit carries the stitch pattern on
  const total = polylineLength(pts);
  ctx.globalAlpha = opacity;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([dash, gap]);
  ctx.lineDashOffset = from;
  ctx.strokeStyle = color;
  strokePath(ctx, pts, tw, false);
  ctx.globalAlpha = opacity * 0.4;
  ctx.strokeStyle = '#fff';
  ctx.save();
  ctx.translate(-tw * 0.15, -tw * 0.15);
  strokePath(ctx, pts, tw * 0.3, false);
  ctx.restore();
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
  ctx.globalAlpha = opacity * 0.55;
  ctx.fillStyle = '#2a2420';
  const holes = new Path2D();
  const r = Math.max(0.6, tw * 0.32);
  const hole = (dist: number) => {
    if (dist < 0 || dist > total) return;
    const [x, y] = pointAtDistance(pts, dist);
    holes.moveTo(x + r, y);
    holes.arc(x, y, r, 0, Math.PI * 2);
  };
  const period = dash + gap;
  for (let p = Math.floor(from / period) * period; p <= from + total; p += period) { hole(p - from); hole(p + dash - from); }
  ctx.fill(holes);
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

/**
 * Halftone: dots on a 45° grid fixed to the drawing, big near the middle of the stroke and shrinking toward its edges,
 * like newspaper print. Each dot's size comes from how far its grid point is from the line, so only the dots are
 * drawn (one path, one fill), never every pixel.
 */
function drawHalftone(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, pr?: Press): void {
  const cell = halftoneCell(size);
  const n = pts.length / 2;
  if (n === 0) return;
  const reach = size * 0.75; // coverage reaches zero this far from the line
  const best = new Map<number, number>(); // grid point -> largest radius so far (key packs u, v)
  const s2 = Math.SQRT2;
  const consider = (ax: number, ay: number, bx: number, by: number, wa: number, wb: number) => {
    const x0 = Math.min(ax, bx) - reach, x1 = Math.max(ax, bx) + reach, y0 = Math.min(ay, by) - reach, y1 = Math.max(ay, by) + reach;
    // grid point (u, v): x = (u - v) * cell / √2, y = (u + v) * cell / √2
    const u0 = Math.floor((x0 + y0) / s2 / cell), u1 = Math.ceil((x1 + y1) / s2 / cell);
    const v0 = Math.floor((y0 - x1) / s2 / cell), v1 = Math.ceil((y1 - x0) / s2 / cell);
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    for (let u = u0; u <= u1; u++) {
      for (let v = v0; v <= v1; v++) {
        const x = ((u - v) * cell) / s2, y = ((u + v) * cell) / s2;
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
        const w = wa + (wb - wa) * t;
        const d = Math.hypot(x - (ax + dx * t), y - (ay + dy * t)) / w;
        const cov = d <= size * 0.2 ? 1 : Math.max(0, 1 - (d - size * 0.2) / (reach - size * 0.2));
        if (cov <= 0) continue;
        const r = cov * cov * (3 - 2 * cov) * 0.75 * cell * Math.SQRT1_2; // full ink: neighbouring dots just touch
        const key = u * 1048576 + v;
        if (r > (best.get(key) ?? 0)) best.set(key, r);
      }
    }
  };
  const wAt = (i: number) => (pr?.w ? Math.max(0.05, at(pr.w, i)) : 1); // pen pressure narrows the stroke
  if (n === 1) consider(pts[0], pts[1], pts[0], pts[1], wAt(0), wAt(0));
  for (let i = 1; i < n; i++) consider(pts[i * 2 - 2], pts[i * 2 - 1], pts[i * 2], pts[i * 2 + 1], wAt(i - 1), wAt(i));
  const path = new Path2D();
  const minR = 0.25 / scaleOf(ctx);
  for (const [key, r] of best) {
    if (r < minR) continue;
    const v = ((key % 1048576) + 1048576 + 524288) % 1048576 - 524288, u = Math.round((key - v) / 1048576);
    const x = ((u - v) * cell) / s2, y = ((u + v) * cell) / s2;
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.globalAlpha = opacity;
  ctx.fillStyle = color;
  ctx.fill(path);
}

/** One strip of tape from a to b: see-through, with torn ends and fine lengthwise streaks. Strip k has its own randomness. */
export function drawTapeStrip(ctx: Ctx, ax: number, ay: number, bx: number, by: number, color: string, size: number, opacity: number, seed: number, k: number, cutOnly = false): void {
  const rnd = mulberry32((seed + Math.imul(k + 1, 0x9e3779b1)) >>> 0);
  const hw = size / 2;
  const tooth = Math.max(1.5, size * 0.07);
  let len = Math.hypot(bx - ax, by - ay);
  let ux = 1, uy = 0;
  if (len > 1e-6) { ux = (bx - ax) / len; uy = (by - ay) / len; } else len = 0;
  const nx = -uy, ny = ux;
  const over = hw * 0.35; // tape runs a little past where the pen started and lifted
  const sx = ax - ux * over, sy = ay - uy * over, ex = bx + ux * over, ey = by + uy * over;
  const outline = new Path2D();
  const end = (cx: number, cy: number, dir: number) => {
    const teeth = Math.max(3, Math.round(size / (tooth * 2.2)));
    for (let t = 0; t <= teeth; t++) {
      const f = -1 + (2 * t) / teeth;
      const j = (t % 2 ? 1 : -0.3) * tooth * (0.6 + rnd() * 0.8) * dir;
      outline.lineTo(cx + nx * hw * f * -dir + ux * j, cy + ny * hw * f * -dir + uy * j);
    }
  };
  outline.moveTo(sx + nx * hw, sy + ny * hw);
  outline.lineTo(ex + nx * hw, ey + ny * hw);
  end(ex, ey, 1);
  outline.lineTo(sx - nx * hw, sy - ny * hw);
  end(sx, sy, -1);
  outline.closePath();
  if (cutOnly) { ctx.globalAlpha = 1; ctx.fill(outline); return; } // a peeled strip: just its outline
  ctx.globalAlpha = opacity * 0.72;
  ctx.fillStyle = color;
  ctx.fill(outline);
  // Streaks and edges stay inside the strip by construction, so no clipping is needed.
  const streaks = new Path2D();
  for (let t = 0; t < 4; t++) {
    const f = -0.8 + rnd() * 1.6;
    streaks.moveTo(sx + ux * tooth * 1.5 + nx * hw * f, sy + uy * tooth * 1.5 + ny * hw * f);
    streaks.lineTo(ex - ux * tooth * 1.5 + nx * hw * f, ey - uy * tooth * 1.5 + ny * hw * f);
  }
  ctx.globalAlpha = opacity * 0.18;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = Math.max(0.6, size * 0.03);
  ctx.stroke(streaks);
  const edges = new Path2D();
  const e = Math.max(0.5, size * 0.03);
  edges.moveTo(sx + ux * tooth + nx * (hw - e), sy + uy * tooth + ny * (hw - e)); edges.lineTo(ex - ux * tooth + nx * (hw - e), ey - uy * tooth + ny * (hw - e));
  edges.moveTo(sx + ux * tooth - nx * (hw - e), sy + uy * tooth - ny * (hw - e)); edges.lineTo(ex - ux * tooth - nx * (hw - e), ey - uy * tooth - ny * (hw - e));
  ctx.globalAlpha = opacity * 0.25;
  ctx.strokeStyle = color;
  ctx.lineWidth = e * 2;
  ctx.stroke(edges);
}

/** The corner points tape lays its strips between. */
export const tapeRuns = (pts: number[], size: number) => simplifyPolyline(pts, Math.max(6, size * 0.75));

/**
 * Tape: straight, see-through strips with torn ends, one per straight run of the stroke (a near-straight stroke is
 * one strip; a corner starts a new one, laid over the last so the overlap shows).
 */
function drawTape(ctx: Ctx, pts: number[], color: string, size: number, opacity: number, seed: number): void {
  const runs = tapeRuns(pts, size);
  const n = runs.length / 2;
  if (n === 1) { drawTapeStrip(ctx, runs[0], runs[1], runs[0], runs[1], color, size, opacity, seed, 0); return; }
  for (let i = 1; i < n; i++) drawTapeStrip(ctx, runs[i * 2 - 2], runs[i * 2 - 1], runs[i * 2], runs[i * 2 + 1], color, size, opacity, seed, i - 1);
}

/** Masking tape's color: it's always the beige paper kind. */
const MASKING = '#e2d2a2';

/** Fills the outline of every strip of a tape stroke (laid as tape would lay it), for cutting a peeled strip out. */
export function drawTapeCut(ctx: Ctx, pts: number[], size: number, seed: number): void {
  const runs = tapeRuns(pts, size);
  const n = runs.length / 2;
  if (n === 1) { drawTapeStrip(ctx, runs[0], runs[1], runs[0], runs[1], '#000', size, 1, seed, 0, true); return; }
  for (let i = 1; i < n; i++) drawTapeStrip(ctx, runs[i * 2 - 2], runs[i * 2 - 1], runs[i * 2], runs[i * 2 + 1], '#000', size, 1, seed, i - 1, true);
}

/** Draws the mixed-media brushes; false for the others. */
export function drawMixedBrush(ctx: Ctx, brush: BrushId, pts: number[], color: string, size: number, opacity: number,
  seed: number, smooth: boolean, pr?: Press): boolean {
  switch (brush) {
    case 'halftone': drawHalftone(ctx, pts, color, size, opacity, pr); return true;
    case 'tape': drawTape(ctx, pts, color, size, opacity, seed); return true;
    case 'masking': drawTape(ctx, pts, MASKING, size, Math.min(1, opacity) * 1.35, seed); return true;
    case 'bloom': drawBloom(ctx, pts, color, size, opacity, seed, smooth, pr); return true;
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
 * What's printed on a collage scrap, in `ink`, over a W x H scratch, turned a little: newspaper columns (0), ledger
 * lines (1), graph paper (2) or sheet music (3). `u`: the type size, px.
 */
function printPattern(g: Ctx, kind: number, ink: string, rnd: Rng, u: number, W: number, H: number): void {
  const R = Math.hypot(W, H) / 2 + u * 4;
  g.translate(W / 2, H / 2);
  g.rotate((rnd() - 0.5) * 0.7);
  g.fillStyle = g.strokeStyle = ink;
  const cap = 20000; // marks at most: a huge scrap prints coarser rather than slower
  let marks = 0;
  if (kind === 0) { // newspaper: columns of grey word blocks, now and then a bold headline
    g.globalAlpha = 0.7;
    const colW = u * 14, gut = u * 1.6;
    for (let x0 = -R; x0 < R && marks < cap; x0 += colW + gut) {
      for (let y = -R; y < R && marks < cap; y += u * 1.5) {
        const head = rnd() < 0.025;
        const hgt = head ? u * 1.4 : u * 0.42;
        for (let x = x0; x < x0 + colW && marks < cap;) {
          const w = Math.min(x0 + colW - x, u * (head ? 3 + rnd() * 5 : 1.2 + rnd() * 4));
          g.fillRect(x, y, w, hgt);
          marks++;
          x += w + u * (head ? 0.9 : 0.55);
        }
        if (head) y += u * 1.2;
      }
    }
  } else if (kind === 1) { // ledger: ruled lines and a double margin
    g.globalAlpha = 0.8;
    g.lineWidth = Math.max(1, u * 0.16);
    for (let y = -R; y < R; y += u * 2.3) { g.beginPath(); g.moveTo(-R, y); g.lineTo(R, y); g.stroke(); }
    g.globalAlpha = 0.95;
    const mx = -R * 0.2 + rnd() * R * 0.4;
    for (const dx of [0, u * 0.5]) { g.beginPath(); g.moveTo(mx + dx, -R); g.lineTo(mx + dx, R); g.stroke(); }
    for (let x = mx + u * 6; x < R; x += u * 6) { g.globalAlpha = 0.45; g.beginPath(); g.moveTo(x, -R); g.lineTo(x, R); g.stroke(); }
  } else if (kind === 2) { // graph paper: a fine grid, every fifth line stronger
    let i = 0;
    for (let v = -R; v < R; v += u * 1.4, i++) {
      g.lineWidth = Math.max(0.8, u * (i % 5 === 0 ? 0.18 : 0.1));
      g.globalAlpha = i % 5 === 0 ? 0.9 : 0.55;
      g.beginPath(); g.moveTo(-R, v); g.lineTo(R, v); g.moveTo(v, -R); g.lineTo(v, R); g.stroke();
    }
  } else { // sheet music: staves of five lines with a few notes
    g.lineWidth = Math.max(1, u * 0.13);
    for (let y0 = -R; y0 < R && marks < cap; y0 += u * 7.5) {
      g.globalAlpha = 0.9;
      for (let l = 0; l < 5; l++) { g.beginPath(); g.moveTo(-R, y0 + l * u * 0.85); g.lineTo(R, y0 + l * u * 0.85); g.stroke(); }
      g.globalAlpha = 1;
      for (let x = -R + rnd() * u * 4; x < R && marks < cap; x += u * (2.5 + rnd() * 3)) {
        const y = y0 + Math.floor(rnd() * 9) * u * 0.425;
        g.beginPath(); g.ellipse(x, y, u * 0.55, u * 0.4, -0.4, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.moveTo(x + u * 0.5, y); g.lineTo(x + u * 0.5, y - u * 3); g.stroke();
        marks++;
      }
    }
  }
}

/**
 * Cut paper, collage scrap, crumple, rubber stamp and scribble fill, drawn into `o` (mask px, margin P). Returns false for the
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
    case 'collage': {
      // A torn scrap of printed paper: a soft shadow, a white torn rim on the top-left, then the printed face.
      const sh = maskAt('fx-a', mask, W, H, P + d * 0.3, P + d * 0.5, d * 0.5);
      tintIn(sh, W, H, '#000');
      cutBy(sh, mask, P, P, 'destination-out');
      put(sh, 0.35);
      const rim = maskAt('fx-a', mask, W, H, P, P);
      tintIn(rim, W, H, '#fdfbf4');
      put(rim, 1);
      const face = maskAt('fx-c', mask, W, H, P, P);
      cutBy(face, mask, P + d * 0.45, P + d * 0.3, 'destination-in');
      const kind = Math.floor(rnd() * 4);
      tintIn(face, W, H, ['#efebdf', '#f6f2e3', '#f3f5ee', '#f5efe0'][kind]);
      const g = face.getContext('2d')!;
      g.save();
      g.globalCompositeOperation = 'source-atop';
      printPattern(g, kind, it.color, rnd, Math.max(3, d * 0.9), W, H);
      g.restore();
      put(face, 1);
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
