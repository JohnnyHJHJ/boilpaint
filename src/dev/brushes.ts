import { splitRuns } from '../model/runs';
import { IDENTITY, type BrushId, type Item, type Mat2D } from '../model/types';
import { RunRaster, runCacheKey } from '../render/raster';
import type { AssetCache } from '../render/brushes';

const BRUSHES: BrushId[] = ['pencil', 'pen', 'marker', 'crayon', 'spray', 'pixel'];
const SIZES = [1, 4, 16, 64];
const LABEL_W = 70, CELL_W = 240, CELL_H = 110, SPECIAL_H = 220;
const W = LABEL_W + CELL_W * SIZES.length;
const H = CELL_H * BRUSHES.length + SPECIAL_H + 20;
const BOIL = { type: 'none', strength: 0 } as const;
const at = (x: number, y: number): Mat2D => [1, 0, 0, 1, x, y];

async function main() {
  // Fill mask: an alpha circle.
  const mc = new OffscreenCanvas(120, 120);
  const mg = mc.getContext('2d')!;
  mg.fillStyle = '#000';
  mg.beginPath(); mg.arc(60, 60, 50, 0, Math.PI * 2); mg.fill();
  const maskBmp = await createImageBitmap(mc);
  const assets: AssetCache = { get: (id) => (id === 'mask' ? maskBmp : undefined) };

  const items: Item[] = [];
  let n = 0;
  const id = () => 'i' + n++;
  const zig = (w: number, h: number) => {
    const p: number[] = [];
    for (let i = 0; i <= 6; i++) p.push(10 + (i * (w - 20)) / 6, i % 2 ? h - 10 : 10);
    return p;
  };

  BRUSHES.forEach((brush, r) => SIZES.forEach((size, c) => {
    items.push({
      id: id(), transform: at(LABEL_W + c * CELL_W, r * CELL_H), kind: 'stroke', brush,
      color: '#1b3a8a', size, opacity: 1, points: zig(CELL_W, CELL_H), boil: BOIL, seed: 1000 + r * 10 + c,
    });
  }));

  const sy = CELL_H * BRUSHES.length + 10;
  // Marker self-overlap loop (should not darken where it crosses itself).
  const loop: number[] = [];
  for (let i = 0; i <= 60; i++) { const t = (i / 60) * Math.PI * 2; loop.push(110 + Math.sin(t) * 80, 100 + Math.sin(2 * t) * 45); }
  items.push({ id: id(), transform: at(LABEL_W, sy), kind: 'stroke', brush: 'marker', color: '#d4351c', size: 24, opacity: 0.5, points: loop, boil: BOIL, seed: 1 });
  // Marker band cut by an eraser stroke.
  items.push({ id: id(), transform: at(LABEL_W + CELL_W, sy), kind: 'stroke', brush: 'marker', color: '#15803d', size: 50, opacity: 0.8, points: [10, 100, 220, 100], boil: BOIL, seed: 1 });
  items.push({ id: id(), transform: at(LABEL_W + CELL_W, sy), kind: 'erase', size: 14, points: [60, 20, 90, 100, 130, 190] });
  // Fill example.
  items.push({ id: id(), transform: IDENTITY, kind: 'fill', color: '#7c3aed', opacity: 0.8, mask: 'mask', x: LABEL_W + CELL_W * 2 + 20, y: sy + 30, w: 120, h: 120, boil: BOIL });
  // Shapes with the pencil brush.
  items.push({ id: id(), transform: at(LABEL_W + CELL_W * 3, sy), kind: 'shape', shape: 'rect', brush: 'pencil', color: '#222', size: 6, opacity: 1, a: [10, 20], b: [100, 90], boil: BOIL, seed: 5 });
  items.push({ id: id(), transform: at(LABEL_W + CELL_W * 3, sy), kind: 'shape', shape: 'ellipse', brush: 'crayon', color: '#c2410c', size: 10, opacity: 1, a: [110, 20], b: [220, 90], boil: BOIL, seed: 6 });
  items.push({ id: id(), transform: at(LABEL_W + CELL_W * 3, sy), kind: 'shape', shape: 'line', brush: 'pen', color: '#000', size: 2, opacity: 1, a: [10, 130], b: [220, 190], boil: BOIL, seed: 7 });
  // Single-point strokes must still render a dot.
  for (const [i, brush] of BRUSHES.entries()) {
    items.push({ id: id(), transform: at(LABEL_W + CELL_W * 3 + 20 + i * 36, sy + 200), kind: 'stroke', brush, color: '#000', size: 16, opacity: 1, points: [0, 0], boil: BOIL, seed: i });
  }

  const raster = new RunRaster(W, H);
  const runs = splitRuns(items);
  const live = new Set(runs.map((r) => runCacheKey(r, assets)));

  const canvas = document.getElementById('c') as HTMLCanvasElement;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f2ead3';
  ctx.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 20) for (let x = 0; x < W; x += 20) {
    if (((x + y) / 20) % 2 === 0) { ctx.fillStyle = 'rgba(0,0,0,0.04)'; ctx.fillRect(x, y, 20, 20); }
  }
  for (const run of runs) ctx.drawImage(raster.canvasFor(run, assets), 0, 0);
  raster.prune(live);

  ctx.fillStyle = '#000';
  ctx.font = '12px sans-serif';
  BRUSHES.forEach((b, r) => ctx.fillText(b, 8, r * CELL_H + 20));
  SIZES.forEach((s, c) => ctx.fillText('size ' + s, LABEL_W + c * CELL_W + 4, 12));
  ctx.fillText('marker overlap', LABEL_W + 4, sy + 12);
  ctx.fillText('eraser cut through marker', LABEL_W + CELL_W + 4, sy + 12);
  ctx.fillText('fill', LABEL_W + CELL_W * 2 + 4, sy + 12);
  ctx.fillText('shapes + single-point dots', LABEL_W + CELL_W * 3 + 4, sy + 12);
}

void main();
