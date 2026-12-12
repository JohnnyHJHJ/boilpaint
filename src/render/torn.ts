import { mul } from '../model/geometry';
import { insideOf, type MergeOp } from '../model/merge';
import { fillSpill, strokeSpill } from '../model/mixed-media';
import { mulberry32 } from '../model/rng';
import type { PartOp, RunOp } from '../model/runs';
import type { DrawItem, EraseItem, InsideBlend, Mat2D, StrokeItem } from '../model/types';
import { drawItem, type AssetCache } from './brushes';
import { paperTile } from './paper';

type Ctx = OffscreenCanvasRenderingContext2D;
export const isTorn = (b: string): boolean => b === 'torn' || b === 'torn2';

/** The strokes (or other items) an op draws: used for bounds. Pure. */
export function opItems(op: RunOp): DrawItem[] {
  if (op.kind === 'merge') return op.members;
  if (op.kind === 'part') return op.of.kind === 'merge' ? op.of.members : [op.of];
  if (op.kind === 'erase') return [];
  return [op];
}

/**
 * Canvas px an op's item may paint past its own swept area: a merged piece's shadow and tear follow its newest
 * member, so a thin old member gets the newest one's room. Pure.
 */
export function itemSpill(op: RunOp, it: DrawItem): number {
  if (it.kind === 'fill') return fillSpill(it);
  const t = it.transform;
  const sc = Math.max(Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3]));
  const own = strokeSpill(it.brush, it.size, it.kind === 'stroke' ? it.points : [...it.a, ...it.b]) * sc;
  const items = opItems(op), top = items[items.length - 1];
  const group = top !== it && top.kind === 'stroke' ? strokeSpill(top.brush, top.size, top.points) * sc : 0;
  return Math.max(0, sc - 1) * (it.size / 2) + 2 + Math.max(own, group);
}

/**
 * Torn-paper measures in canvas px for a stroke of `size` drawn at scale `sc`: `band` is the colored edge's width
 * (the middle is see-through or the inside), `depth` how far the shadow falls, `rough` how far the edge wanders. Pure.
 */
export function tornParams(size: number, sc: number): { band: number; depth: number; rough: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return { band: clamp(size * 0.2, 2, 30) * sc, depth: clamp(size * 0.08, 1.5, 10) * sc, rough: clamp(size * 0.07, 1.5, 7) * sc };
}

const scaleOf = (t: Mat2D) => Math.max(Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3]));

// ---- noise: one tileable two-octave value-noise tile, built once ----
const NT = 256;
let noise: Float32Array | null = null;
function noiseTile(): Float32Array {
  if (noise) return noise;
  const rnd = mulberry32(90210);
  const out = new Float32Array(NT * NT);
  for (const [cell, amp] of [[32, 0.45], [8, 0.3], [2, 0.25]] as const) { // wander, ragged bites, fibres
    const g = NT / cell;
    const grid = new Float32Array(g * g).map(() => rnd() * 2 - 1);
    for (let y = 0; y < NT; y++) {
      const gy = y / cell, y0 = Math.floor(gy), fy = gy - y0, sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < NT; x++) {
        const gx = x / cell, x0 = Math.floor(gx), fx = gx - x0, sx = fx * fx * (3 - 2 * fx);
        const at = (i: number, j: number) => grid[((j % g) * g) + (i % g)];
        const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
        const bot = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
        out[y * NT + x] += (top + (bot - top) * sy) * amp;
      }
    }
  }
  noise = out;
  return out;
}

const cans = new Map<string, OffscreenCanvas>();
function can(name: string, w: number, h: number): OffscreenCanvas {
  let c = cans.get(name);
  if (!c || c.width < w || c.height < h) {
    c = new OffscreenCanvas(Math.max(w, c?.width ?? 0), Math.max(h, c?.height ?? 0));
    cans.set(name, c);
  }
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.filter = 'none';
  g.clearRect(0, 0, w, h);
  return c;
}

function canvasPts(it: StrokeItem): number[] {
  const t = it.transform, p = it.points, out: number[] = [];
  for (let i = 0; i + 1 < p.length; i += 2) out.push(t[0] * p[i] + t[2] * p[i + 1] + t[4], t[1] * p[i] + t[3] * p[i + 1] + t[5]);
  return out;
}

/** The swept area of the members (each widened by `shrink` less on both sides), cuts applied in order, white on clear. */
function sweep(g: Ctx, members: StrokeItem[], cuts: EraseItem[][], ox: number, oy: number, shrink: number, assets: AssetCache): void {
  members.forEach((m, i) => {
    const w = m.size * scaleOf(m.transform) - shrink * 2;
    if (w > 0.5 || m.closed) {
      const pts = canvasPts(m);
      g.setTransform(1, 0, 0, 1, -ox, -oy);
      g.globalCompositeOperation = 'source-over';
      g.strokeStyle = g.fillStyle = '#fff';
      g.lineWidth = w;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      if (pts.length === 2) { g.arc(pts[0], pts[1], w / 2, 0, Math.PI * 2); g.fill(); }
      else if (m.closed) {
        // a lasso piece: the loop's inside, pulled in by `shrink` (its edge rubbed off by a line that wide), worked out
        // on its own so the rubbing doesn't eat members already swept
        const W = g.canvas.width, H = g.canvas.height;
        const c = can('torn-closed', W, H);
        const cg = c.getContext('2d')!;
        cg.setTransform(1, 0, 0, 1, -ox, -oy);
        cg.fillStyle = cg.strokeStyle = '#fff';
        cg.lineJoin = 'round';
        cg.beginPath();
        cg.moveTo(pts[0], pts[1]);
        for (let k = 2; k + 1 < pts.length; k += 2) cg.lineTo(pts[k], pts[k + 1]);
        cg.closePath();
        cg.fill('nonzero');
        if (shrink > 0) {
          cg.globalCompositeOperation = 'destination-out';
          cg.lineWidth = shrink * 2;
          cg.stroke();
        }
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(c, 0, 0);
      } else {
        g.moveTo(pts[0], pts[1]);
        for (let k = 2; k + 1 < pts.length; k += 2) g.lineTo(pts[k], pts[k + 1]);
        g.stroke();
      }
    }
    for (const e of cuts[i] ?? []) drawItem(g, { ...e, transform: mul([1, 0, 0, 1, -ox, -oy], e.transform) }, assets);
  });
  g.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * Blurs the swept mask in `src` and thresholds it against the noise, writing torn masks (alpha) into the `outs`
 * canvases: one per threshold. Higher thresholds eat further into the shape. The noise is sampled in canvas px, so a
 * merged shape's edge stays put when a far part of it changes.
 */
function tear(src: OffscreenCanvas, W: number, H: number, ox: number, oy: number, blur: number, amp: number, seed: number,
  outs: Array<[OffscreenCanvas, number]>): void {
  const b = can('torn-blur', W, H);
  const bg = b.getContext('2d')!;
  bg.filter = `blur(${Math.max(0.5, blur)}px)`;
  bg.drawImage(src, 0, 0);
  bg.filter = 'none';
  const a = bg.getImageData(0, 0, W, H).data;
  const n = noiseTile();
  const sx = Math.round(ox) + (seed & 255), sy = Math.round(oy) + ((seed >>> 8) & 255);
  const imgs = outs.map(([c]) => c.getContext('2d')!.createImageData(W, H));
  const soft = 0.05;
  for (let y = 0; y < H; y++) {
    const row = ((((y + sy) % NT) + NT) % NT) * NT;
    for (let x = 0; x < W; x++) {
      const i = y * W + x, v = a[i * 4 + 3] / 255;
      if (v === 0) continue;
      const nz = n[row + ((((x + sx) % NT) + NT) % NT)] * amp;
      for (let k = 0; k < outs.length; k++) {
        const t = (v + nz - outs[k][1]) / soft;
        if (t <= -1) continue;
        const d = imgs[k].data;
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255;
        d[i * 4 + 3] = t >= 1 ? 255 : Math.round((t + 1) * 127.5);
      }
    }
  }
  outs.forEach(([c], k) => c.getContext('2d')!.putImageData(imgs[k], 0, 0));
}

function fillWith(c: OffscreenCanvas, W: number, H: number, color: string): void {
  const g = c.getContext('2d')!;
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'source-over';
}
function cut(c: OffscreenCanvas, by: OffscreenCanvas, op: GlobalCompositeOperation, dx = 0, dy = 0): void {
  const g = c.getContext('2d')!;
  g.globalCompositeOperation = op;
  g.drawImage(by, dx, dy);
  g.globalCompositeOperation = 'source-over';
}

const BLEND_OPS: Record<InsideBlend, GlobalCompositeOperation> = {
  normal: 'source-over', multiply: 'multiply', screen: 'screen', add: 'lighter', overlay: 'overlay',
};

/** A torn piece as drawn: its edge (shadow, rim, color, flecks) and a two-tone middle, at (ox, oy) in canvas px. */
interface Piece { edge: OffscreenCanvas; mid: OffscreenCanvas | null; ox: number; oy: number; W: number; H: number; box: string }

/** Finished pieces by op (a stroke or merged group), most recently used last, within a pixel budget. */
const pieces = new Map<object, Piece>();
const PIECE_BUDGET_PX = 12e6;
let piecePx = 0;
function remember(key: object, pc: Piece): void {
  const old = pieces.get(key);
  if (old) { pieces.delete(key); piecePx -= old.W * old.H * (old.mid ? 2 : 1); }
  pieces.set(key, pc);
  piecePx += pc.W * pc.H * (pc.mid ? 2 : 1);
  for (const [k, v] of pieces) {
    if (piecePx <= PIECE_BUDGET_PX || k === key) break;
    pieces.delete(k);
    piecePx -= v.W * v.H * (v.mid ? 2 : 1);
  }
}

/**
 * Torn paper for one stroke or a merged group, into ctx (whatever its transform). part 'all' draws everything (a
 * two-tone middle blends into ctx); 'edge' leaves out a two-tone middle; 'inside' draws only that middle, plain (the
 * compositor blends its run). The members' newest one sets the opacity, color and inside; the oldest one the tear, so
 * adding paper doesn't re-tear what is there. `key` (the op) lets a finished piece be reused, e.g. by the other half.
 */
export function drawTorn(ctx: Ctx, members: StrokeItem[], cuts: EraseItem[][], part: 'all' | 'edge' | 'inside', assets: AssetCache, key?: object): void {
  const top = members[members.length - 1];
  const sc = scaleOf(top.transform);
  const { band, depth, rough } = tornParams(top.size, sc);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const m of members) {
    const r = (m.size * scaleOf(m.transform)) / 2, p = canvasPts(m);
    for (let i = 0; i + 1 < p.length; i += 2) { x0 = Math.min(x0, p[i] - r); y0 = Math.min(y0, p[i + 1] - r); x1 = Math.max(x1, p[i] + r); y1 = Math.max(y1, p[i + 1] + r); }
  }
  if (![x0, y0, x1, y1].every(Number.isFinite)) return; // no points, or broken ones
  const P = Math.ceil(depth * 3 + rough * 2 + 4);
  // Only what can show on the canvas is worked out (a huge piece is clipped, not dropped).
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const ox = Math.max(-P, Math.floor(x0) - P), oy = Math.max(-P, Math.floor(y0) - P);
  const W = Math.min(cw + P, Math.ceil(x1) + P) - ox, H = Math.min(ch + P, Math.ceil(y1) + P) - oy;
  if (W <= 0 || H <= 0 || W * H > 24e6) return;
  const two = top.brush === 'torn2';
  const ins = two ? insideOf(top) : null;
  const box = `${ox},${oy},${W},${H}`;
  let pc = key ? pieces.get(key) : undefined;
  if (!pc || pc.box !== box) {
    pc = makePiece(members, cuts, ox, oy, W, H, band, depth, rough, sc, top, two, ins, assets);
    pc.box = box;
    if (key) remember(key, pc);
  } else remember(key!, pc); // most recently used
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (part !== 'inside') {
    ctx.globalAlpha = top.opacity;
    ctx.drawImage(pc.edge, ox, oy);
  }
  if (pc.mid && ins && part !== 'edge') {
    ctx.globalAlpha = top.opacity * ins.opacity;
    ctx.globalCompositeOperation = part === 'all' ? BLEND_OPS[ins.blend] : 'source-over'; // 'inside': its run blends in GL
    ctx.drawImage(pc.mid, ox, oy);
  }
  ctx.restore();
}

function makePiece(members: StrokeItem[], cuts: EraseItem[][], ox: number, oy: number, W: number, H: number, band: number,
  depth: number, rough: number, sc: number, top: StrokeItem, two: boolean, ins: ReturnType<typeof insideOf> | null,
  assets: AssetCache): Piece {
  const seed = members[0].seed >>> 0;
  // The piece (white rim showing) and its colored face, a little smaller; then the middle hole the same way.
  const raw = can('torn-raw', W, H);
  sweep(raw.getContext('2d')!, members, cuts, ox, oy, 0, assets);
  const paper = can('torn-paper', W, H), face = can('torn-face', W, H);
  tear(raw, W, H, ox, oy, rough, 0.38, seed, [[paper, 0.45]]);
  tear(raw, W, H, ox, oy, rough, 0.6, seed + 3, [[face, 0.62]]); // the colored face tears on its own line: an uneven white rim
  const holeRim = can('torn-holerim', W, H), holeFace = can('torn-holeface', W, H);
  const rawH = can('torn-raw', W, H);
  sweep(rawH.getContext('2d')!, members, cuts, ox, oy, band, assets);
  tear(rawH, W, H, ox, oy, rough, 0.6, seed + 7, [[holeFace, 0.38]]);
  tear(rawH, W, H, ox, oy, rough, 0.38, seed + 11, [[holeRim, 0.55]]);

  const edge = new OffscreenCanvas(W, H);
  const o = edge.getContext('2d')!;
  {
    // The ring of paper (the whole piece for two-tone: its middle is paper too, only drawn in another run).
    const piece = can('torn-piece', W, H);
    piece.getContext('2d')!.drawImage(paper, 0, 0);
    if (!two) cut(piece, holeRim, 'destination-out');
    const sh = can('torn-shadow', W, H);
    const sg = sh.getContext('2d')!;
    sg.filter = `blur(${depth * 0.8}px)`;
    sg.drawImage(piece, depth * 0.5, depth * 0.8);
    sg.filter = 'none';
    fillWith(sh, W, H, '#000');
    cut(sh, piece, 'destination-out');
    o.globalAlpha = 0.35;
    o.drawImage(sh, 0, 0);
    o.globalAlpha = 1;
    const rim = can('torn-rim', W, H);
    rim.getContext('2d')!.drawImage(paper, 0, 0);
    cut(rim, holeRim, 'destination-out');
    fillWith(rim, W, H, '#fbf8ef');
    o.drawImage(rim, 0, 0);
    const col = can('torn-col', W, H);
    col.getContext('2d')!.drawImage(face, 0, 0);
    cut(col, holeFace, 'destination-out');
    fillWith(col, W, H, top.color);
    o.drawImage(col, 0, 0);
    // pale flecks of paper fibre in the color, thickest near the torn edges
    const fl = can('torn-fleck', W, H);
    const fg = fl.getContext('2d')!;
    const rnd = mulberry32(seed ^ 0x5bd1e995);
    fg.fillStyle = '#fbf8ef';
    const count = Math.min(24000, Math.round((W * H) / 260)); // the same density on big pieces
    for (let i = 0; i < count; i++) {
      const x = rnd() * W, y = rnd() * H, l = (0.6 + rnd() * 2.2) * Math.max(1, sc), a = rnd() * Math.PI;
      fg.globalAlpha = 0.35 + rnd() * 0.5;
      fg.beginPath();
      fg.ellipse(x, y, l, Math.max(0.35, l * 0.22), a, 0, Math.PI * 2);
      fg.fill();
    }
    fg.globalAlpha = 1;
    cut(fl, col, 'destination-in');
    const inner = can('torn-inner', W, H); // keep flecks off the middle of a wide band
    const ig = inner.getContext('2d')!;
    ig.filter = `blur(${Math.max(1, band * 0.35)}px)`;
    ig.drawImage(col, 0, 0);
    ig.filter = 'none';
    cut(fl, inner, 'destination-out');
    o.drawImage(fl, 0, 0);
    // a soft dark line just inside the torn edge gives the paper some thickness
    const lip = can('torn-lip', W, H);
    const lg = lip.getContext('2d')!;
    lg.drawImage(col, 0, 0);
    cut(lip, col, 'destination-out', -depth * 0.4, -depth * 0.4);
    fillWith(lip, W, H, '#000');
    o.globalAlpha = 0.18;
    o.drawImage(lip, 0, 0);
    o.globalAlpha = 1;
  }
  let mid: OffscreenCanvas | null = null;
  if (two && ins) {
    mid = new OffscreenCanvas(W, H);
    const mg = mid.getContext('2d')!;
    mg.drawImage(holeRim, 0, 0);
    if (ins.fill === 'color') fillWith(mid, W, H, ins.color);
    else {
      mg.globalCompositeOperation = 'source-in';
      mg.fillStyle = mg.createPattern(paperTile(ins.fill), 'repeat')!;
      mg.setTransform(1, 0, 0, 1, -ox, -oy); // the texture stays put on the page
      mg.fillRect(ox, oy, W, H);
      mg.setTransform(1, 0, 0, 1, 0, 0);
      mg.globalCompositeOperation = 'multiply';
      mg.fillStyle = ins.color;
      mg.fillRect(0, 0, W, H);
      mg.globalCompositeOperation = 'destination-in';
      mg.drawImage(holeRim, 0, 0);
      mg.globalCompositeOperation = 'source-over';
    }
  }
  if (W * H > 2e6) cans.clear(); // big scratch canvases are not kept between pieces
  return { edge, mid, ox, oy, W, H, box: '' };
}

function flush(ctx: Ctx, out: OffscreenCanvas, ox: number, oy: number, W: number, H: number, opacity: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = opacity;
  ctx.drawImage(out, 0, 0, W, H, ox, oy, W, H);
  ctx.restore();
}

/**
 * A merged group of a non-torn brush: drawn as if in one stroke (each member at full strength onto one sheet, cuts
 * applied between them), then put down at the newest member's opacity, so overlaps don't darken.
 */
function drawUnion(ctx: Ctx, op: MergeOp, assets: AssetCache): void {
  const top = op.members[op.members.length - 1];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const m of op.members) {
    const r = m.size * scaleOf(m.transform) + 8, p = canvasPts(m);
    for (let i = 0; i + 1 < p.length; i += 2) { x0 = Math.min(x0, p[i] - r); y0 = Math.min(y0, p[i + 1] - r); x1 = Math.max(x1, p[i] + r); y1 = Math.max(y1, p[i + 1] + r); }
  }
  if (![x0, y0, x1, y1].every(Number.isFinite)) return;
  // only what can show on the canvas (a huge shape is clipped, not dropped)
  const ox = Math.max(0, Math.floor(x0)), oy = Math.max(0, Math.floor(y0));
  const W = Math.min(ctx.canvas.width, Math.ceil(x1)) - ox, H = Math.min(ctx.canvas.height, Math.ceil(y1)) - oy;
  if (W <= 0 || H <= 0 || W * H > 24e6) return;
  const sheet = new OffscreenCanvas(W, H);
  const g = sheet.getContext('2d')!;
  const shift: Mat2D = [1, 0, 0, 1, -ox, -oy];
  op.members.forEach((m, i) => {
    drawItem(g, { ...m, opacity: 1, transform: mul(shift, m.transform) }, assets);
    for (const e of op.cuts[i] ?? []) drawItem(g, { ...e, transform: mul(shift, e.transform) }, assets);
  });
  flush(ctx, sheet, ox, oy, W, H, top.opacity);
}

/** Draws any run op: plain items, merged groups and torn two-tone halves. */
export function drawOp(ctx: Ctx, op: RunOp, assets: AssetCache): void {
  if (op.kind === 'merge') {
    if (isTorn(op.members[0].brush)) drawTorn(ctx, op.members, op.cuts, 'all', assets, op);
    else drawUnion(ctx, op, assets);
    return;
  }
  if (op.kind === 'part') {
    const of = op.of;
    if (of.kind === 'merge') drawTorn(ctx, of.members, of.cuts, op.part, assets, of);
    else drawTorn(ctx, [of], [], op.part, assets, of);
    return;
  }
  drawItem(ctx, op, assets);
}

export type { PartOp };
