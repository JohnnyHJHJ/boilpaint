import type { PaperType } from '../model/types';

/**
 * Paper textures, made in code (no downloads, works offline): each is a seamless TILE×TILE image that the canvas is
 * multiplied by. Every kind is built from the structure of the real paper, lit from the top left so the grain reads
 * as raised: the tooth of drawing paper, the cold-press bumps of watercolor paper, woven threads, fibers and flecks.
 */
export const PAPER_TILE = 512;
export const PAPER_TYPES: PaperType[] = ['sketch', 'watercolor', 'canvas', 'kraft', 'newsprint', 'rice'];
export const PAPER_LABELS: Record<PaperType | 'none', string> = {
  none: 'Plain', sketch: 'Sketch', watercolor: 'Watercolor', canvas: 'Canvas', kraft: 'Kraft', newsprint: 'Newsprint', rice: 'Rice paper',
};

const N = PAPER_TILE;

/** Small seeded random (the same paper every time). */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seamless value noise: a lattice of `cells` per side that wraps, smoothly interpolated. Returns N×N in 0..1. */
function valueNoise(cells: number, seed: number): Float32Array {
  const r = rng(seed);
  const lat = new Float32Array(cells * cells);
  for (let i = 0; i < lat.length; i++) lat[i] = r();
  const out = new Float32Array(N * N);
  const step = cells / N;
  for (let y = 0; y < N; y++) {
    const fy = y * step, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
    const y0 = iy % cells, y1 = (iy + 1) % cells;
    for (let x = 0; x < N; x++) {
      const fx = x * step, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
      const x0 = ix % cells, x1 = (ix + 1) % cells;
      const a = lat[y0 * cells + x0], b = lat[y0 * cells + x1], c = lat[y1 * cells + x0], d = lat[y1 * cells + x1];
      out[y * N + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

/** Sum of seamless noise octaves (cells double each octave), normalized to 0..1. */
function fbm(cells: number, octaves: number, gain: number, seed: number): Float32Array {
  const out = new Float32Array(N * N);
  let amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const n = valueNoise(cells << o, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    norm += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

/** Seamless rounded bumps (`count` domes of random size, wrapping at the edges): like cold-press paper. */
function bumps(count: number, seed: number): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(N * N);
  const reach = Math.sqrt((N * N) / count) * 0.9;
  for (let i = 0; i < count; i++) {
    const cx = r() * N, cy = r() * N, rad = reach * (0.6 + r() * 0.8);
    const x0 = Math.floor(cx - rad), x1 = Math.ceil(cx + rad), y0 = Math.floor(cy - rad), y1 = Math.ceil(cy + rad);
    for (let y = y0; y <= y1; y++) {
      const row = ((y % N) + N) % N * N, dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const t = 1 - Math.hypot(x - cx, dy) / rad;
        if (t <= 0) continue;
        out[row + (((x % N) + N) % N)] += t * t * (3 - 2 * t); // smooth domes that run into each other
      }
    }
  }
  let max = 0;
  for (let i = 0; i < out.length; i++) max = Math.max(max, out[i]);
  for (let i = 0; i < out.length; i++) out[i] /= max || 1;
  return out;
}

/** Woven threads: warp and weft alternating over and under, each thread a little uneven. */
function weave(period: number, seed: number): Float32Array {
  const wob = fbm(16, 3, 0.5, seed);
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const w = (wob[y * N + x] - 0.5) * 1.2;
    const u = (x + w) / period, v = (y + w) / period;
    const over = (Math.floor(u) + Math.floor(v)) % 2 === 0; // which thread is on top here
    const across = Math.sin(Math.PI * (u - Math.floor(u))); // rounded thread profile
    const down = Math.sin(Math.PI * (v - Math.floor(v)));
    out[y * N + x] = over ? 0.55 + 0.45 * down * Math.sqrt(across) : 0.55 + 0.45 * across * Math.sqrt(down);
  }
  return out;
}

/** Light the height map from the top left; returns a brightness per pixel (about 0.7..1). */
function shade(h: Float32Array, relief: number, out = new Float32Array(N * N)): Float32Array {
  for (let y = 0; y < N; y++) {
    const ym = ((y - 1 + N) % N) * N, yp = ((y + 1) % N) * N;
    for (let x = 0; x < N; x++) {
      const xm = (x - 1 + N) % N, xp = (x + 1) % N;
      const gx = h[y * N + xp] - h[y * N + xm], gy = h[yp + x] - h[ym + x];
      const lit = -(gx + gy) * relief; // slopes facing the light brighten, the others darken
      out[y * N + x] = Math.min(1, 0.93 + lit + (h[y * N + x] - 0.5) * relief * 0.15);
    }
  }
  return out;
}

/** Short curved strokes drawn wrapped around the tile edges: paper fibers. */
function fibers(g: OffscreenCanvasRenderingContext2D, r: () => number, count: number, len: [number, number], width: [number, number],
  colors: string[], alpha: [number, number], curl: number): void {
  for (let i = 0; i < count; i++) {
    const x = r() * N, y = r() * N, L = len[0] + r() * (len[1] - len[0]);
    let a = r() * Math.PI * 2;
    const pts: [number, number][] = [[x, y]];
    const steps = Math.max(3, Math.round(L / 6));
    for (let k = 0; k < steps; k++) {
      a += (r() - 0.5) * curl;
      const [px, py] = pts[pts.length - 1];
      pts.push([px + Math.cos(a) * (L / steps), py + Math.sin(a) * (L / steps)]);
    }
    g.strokeStyle = colors[Math.floor(r() * colors.length)];
    g.globalAlpha = alpha[0] + r() * (alpha[1] - alpha[0]);
    g.lineWidth = width[0] + r() * (width[1] - width[0]);
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      g.beginPath();
      g.moveTo(pts[0][0] + ox, pts[0][1] + oy);
      for (const [px, py] of pts.slice(1)) g.lineTo(px + ox, py + oy);
      g.stroke();
    }
  }
  g.globalAlpha = 1;
}

function specks(g: OffscreenCanvasRenderingContext2D, r: () => number, count: number, size: [number, number], colors: string[], alpha: [number, number]): void {
  for (let i = 0; i < count; i++) {
    const x = r() * N, y = r() * N, s = size[0] + r() * (size[1] - size[0]);
    g.fillStyle = colors[Math.floor(r() * colors.length)];
    g.globalAlpha = alpha[0] + r() * (alpha[1] - alpha[0]);
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      g.beginPath();
      g.ellipse(x + ox, y + oy, s, s * (0.5 + r() * 0.5), r() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.globalAlpha = 1;
}

/** Paints base color × lighting into the tile. */
function base(g: OffscreenCanvasRenderingContext2D, color: [number, number, number], light: Float32Array, tone?: Float32Array, toneAmt = 0): void {
  const img = g.createImageData(N, N);
  const d = img.data;
  for (let i = 0; i < N * N; i++) {
    const t = tone ? 1 - toneAmt * (tone[i] - 0.5) : 1;
    const k = Math.min(1, light[i] * t);
    d[i * 4] = Math.round(255 * Math.min(1, color[0] * k));
    d[i * 4 + 1] = Math.round(255 * Math.min(1, color[1] * k));
    d[i * 4 + 2] = Math.round(255 * Math.min(1, color[2] * k));
    d[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}

const cache = new Map<PaperType, OffscreenCanvas>();

/** The seamless tile for a paper kind (built once, then cached). */
export function paperTile(type: PaperType): OffscreenCanvas {
  const hit = cache.get(type);
  if (hit) return hit;
  const c = new OffscreenCanvas(N, N);
  const g = c.getContext('2d')!;
  const r = rng(PAPER_TYPES.indexOf(type) * 7919 + 17);
  switch (type) {
    case 'sketch': {
      // Fine tooth that catches a pencil, over a soft, barely-there cloudiness.
      const tooth = fbm(128, 2, 0.45, 11);
      base(g, [1, 0.995, 0.985], shade(tooth, 0.28), fbm(4, 3, 0.5, 12), 0.04);
      fibers(g, r, 160, [8, 26], [0.5, 1], ['#b9b4a8', '#ffffff'], [0.08, 0.18], 0.5);
      break;
    }
    case 'watercolor': {
      // Cold press: big rounded bumps with a finer grain on them.
      const h = bumps(700, 21);
      const fine = fbm(128, 2, 0.5, 22);
      for (let i = 0; i < h.length; i++) h[i] = h[i] * 0.85 + fine[i] * 0.15;
      base(g, [1, 0.99, 0.975], shade(h, 1.0), fbm(6, 3, 0.5, 23), 0.05);
      fibers(g, r, 90, [10, 30], [0.6, 1.2], ['#c8bfae'], [0.05, 0.12], 0.6);
      break;
    }
    case 'canvas': {
      const h = weave(8, 31);
      const fine = fbm(128, 2, 0.5, 32);
      for (let i = 0; i < h.length; i++) h[i] = h[i] * 0.85 + fine[i] * 0.15;
      base(g, [0.985, 0.965, 0.93], shade(h, 0.7), fbm(8, 3, 0.5, 33), 0.08);
      specks(g, r, 40, [0.6, 1.4], ['#8a7b62'], [0.15, 0.35]);
      break;
    }
    case 'kraft': {
      // Brown wrapping paper: mottled, full of short dark and light fibers and the odd fleck.
      const tooth = fbm(128, 2, 0.45, 41);
      base(g, [0.8, 0.655, 0.47], shade(tooth, 0.22), fbm(6, 4, 0.55, 42), 0.18);
      fibers(g, r, 1100, [5, 20], [0.6, 1.4], ['#6e5233', '#5c4329', '#ead3b0', '#9a7448'], [0.2, 0.5], 0.9);
      specks(g, r, 220, [0.5, 1.6], ['#4a3520', '#2e2216', '#f0dcc0'], [0.25, 0.6]);
      break;
    }
    case 'newsprint': {
      const tooth = fbm(128, 2, 0.45, 51);
      base(g, [0.94, 0.925, 0.875], shade(tooth, 0.16), fbm(5, 4, 0.55, 52), 0.1);
      fibers(g, r, 1500, [3, 11], [0.4, 0.9], ['#8f8a7c', '#a9a391', '#6e6a60'], [0.18, 0.4], 1.2);
      specks(g, r, 160, [0.4, 1.0], ['#3d3a33', '#77705f'], [0.2, 0.5]);
      break;
    }
    case 'rice': {
      // Washi: thin, cloudy where the pulp gathers, with long curly fibers floating in it.
      const tooth = fbm(64, 3, 0.5, 61);
      base(g, [0.975, 0.965, 0.93], shade(tooth, 0.14), fbm(6, 4, 0.6, 62), 0.14);
      fibers(g, r, 300, [30, 120], [0.6, 1.6], ['#ffffff', '#fffdf6'], [0.5, 0.85], 0.5);
      fibers(g, r, 200, [20, 90], [0.4, 1.1], ['#c4baa3', '#b3a88e'], [0.2, 0.4], 0.5);
      break;
    }
  }
  cache.set(type, c);
  return c;
}

/** How big the paper's grain is drawn: true to size on a 1080-ish canvas, scaled up on bigger ones. */
export function paperScale(width: number, height: number): number {
  return Math.max(1, Math.min(width, height) / 1080);
}

/** Where the paper sits for a boil frame: still, or shifted to a new spot each boil frame (like re-shot paper). */
export function paperOffset(boilFrame: number, moves: boolean): [number, number] {
  if (!moves || boilFrame === 0) return [0, 0];
  const r = rng(boilFrame * 104729 + 3);
  return [Math.floor(r() * N), Math.floor(r() * N)];
}
