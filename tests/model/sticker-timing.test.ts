import { describe, expect, test } from 'vitest';
import { createProject } from '../../src/model/project';
import { expandStickers, makeSticker, placeSticker, stickerKeyAt, pathOffset } from '../../src/model/sticker';
import { sanitizeProject } from '../../src/storage/file';
import type { DrawingLayer, Item, Project, StickerLayer } from '../../src/model/types';

const I = [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number];
const stroke = (id: string): Item => ({ id, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points: [0, 0, 10, 10], boil: { type: 'boil', strength: 50 }, seed: 1, transform: I });

/** A 6-frame drawing at 6 fps (each drawing held 4 video frames) with one still sticker placed on it. */
function scene(patch: Partial<StickerLayer>): Project {
  const src = createProject({ name: 'Dot', width: 100, height: 100, background: '#fff' });
  const s = makeSticker({ ...src, layers: [{ ...(src.layers[0] as DrawingLayer), items: [stroke('a')] }] }, 's', 1)!;
  const base = createProject({ name: 'x', width: 400, height: 400, background: '#fff' });
  const anim = { ...base, anim: { count: 6, fps: 6 as const, onion: false }, layers: [{ ...(base.layers[0] as DrawingLayer), items: [], frames: Array.from({ length: 6 }, () => []) }] };
  const p = placeSticker(anim, s, 'S');
  return { ...p, layers: p.layers.map((l) => (l.id === 'S' ? { ...l, ...patch } as StickerLayer : l)) };
}
const at = (p: Project, frame: number) => expandStickers(p, frame / 6).layers.filter((l) => l.id.startsWith('S:'));
const x0 = (p: Project, frame: number) => { const l = at(p, frame)[0] as DrawingLayer; return l.items[0].transform[4] + (l.shift?.[0] ?? 0); };

describe('sticker start frame', () => {
  test('hidden before its frame, shown from it', () => {
    const p = scene({ start: 3 });
    expect(at(p, 2)).toEqual([]);
    expect(at(p, 3).length).toBe(1);
    expect(at(p, 5).length).toBe(1);
  });
  test('its key changes when it appears, so playback redraws', () => {
    const p = scene({ start: 3 });
    expect(stickerKeyAt(p, 2 / 6)).not.toBe(stickerKeyAt(p, 3 / 6));
  });
});

describe('sticker along a path', () => {
  test('pathOffset walks the line evenly by length', () => {
    const path = { pts: [0, 0, 100, 0, 100, 100], frames: 3 };
    expect(pathOffset(path, 0)).toEqual([0, 0]);
    expect(pathOffset(path, 1)).toEqual([100, 0]);
    expect(pathOffset(path, 2)).toEqual([100, 100]);
    expect(pathOffset(path, 9)).toEqual([100, 100]); // stays at the end
  });
  test('the sticker moves from where it was placed, one step per drawing, starting at its start frame', () => {
    const p = scene({ start: 1, path: { pts: [0, 0, 50, 0], frames: 2 } });
    const placed = (p.layers.find((l) => l.id === 'S') as StickerLayer).transform[4];
    expect(x0(p, 1)).toBeCloseTo(placed);
    expect(x0(p, 2)).toBeCloseTo(placed + 50);
    expect(x0(p, 4)).toBeCloseTo(placed + 50);
  });
  test('the same step gives the same layer objects (caches stay warm)', () => {
    const p = scene({ path: { pts: [0, 0, 50, 0], frames: 2 } });
    expect(at(p, 1)[0]).toBe(at(p, 1)[0]);
  });
  test('a saved path and start come back; broken ones are dropped', () => {
    const good = scene({ start: 2, path: { pts: [0, 0, 5, 5], frames: 4 } });
    const back = sanitizeProject(JSON.parse(JSON.stringify(good)))!.layers.find((l) => l.id === 'S') as StickerLayer;
    expect(back.start).toBe(2);
    expect(back.path).toEqual({ pts: [0, 0, 5, 5], frames: 4 });
    const bad = sanitizeProject(JSON.parse(JSON.stringify(scene({ start: -1, path: { pts: [1, 'x'], frames: 0 } as never }))))!.layers.find((l) => l.id === 'S') as StickerLayer;
    expect(bad.start).toBeUndefined();
    expect(bad.path).toBeUndefined();
  });
});

import { thinPath } from '../../src/model/sticker';
test('thinPath keeps the ends and drops points closer than 4 px', () => {
  expect(thinPath([0, 0, 1, 0, 2, 0, 10, 0, 11, 0])).toEqual([0, 0, 10, 0, 11, 0]);
});

test('thinPath keeps a long line under 1000 points', () => {
  const pts: number[] = [];
  for (let i = 0; i < 5000; i++) pts.push(i * 3, Math.sin(i / 50) * 100);
  expect(thinPath(pts).length / 2).toBeLessThanOrEqual(1000);
});

import { stickerLoops } from '../../src/model/sticker';
test('a delayed or pathed sticker restarts each pass, so it does not lengthen exports', () => {
  const p = scene({ start: 2 });
  const s = p.layers.find((l) => l.id === 'S') as StickerLayer;
  const anim = { ...p, layers: p.layers.map((l) => (l.id === 'S' ? { ...s, count: 7, fps: 12 as const } : l)) };
  expect(stickerLoops(anim)).toEqual([]);
});

test('in ping pong a sticker goes back along its path as the drawings play backwards', () => {
  const p0 = scene({ path: { pts: [0, 0, 50, 0], frames: 6 } });
  const p = { ...p0, anim: { ...p0.anim!, pingpong: true } };
  const placed = (p.layers.find((l) => l.id === 'S') as StickerLayer).transform[4];
  // 6 drawings in ping pong: 0 1 2 3 4 5 4 3 2 1 — the 8th step shows drawing 3 again
  expect(x0(p, 3) - placed).toBeCloseTo(30);
  expect(x0(p, 7) - placed).toBeCloseTo(30);
  expect(x0(p, 9) - placed).toBeCloseTo(10);
});

import { bakeShift } from '../../src/model/sticker';
test('a moved sticker piece keeps its strokes (moved on the graphics chip); bakeShift moves them for CPU painting', () => {
  const p = scene({ transform: [1, 0, 0, 1, 150, 150], path: { pts: [0, 0, 50, 0], frames: 2 } });
  const still = at(p, 0)[0] as DrawingLayer, moved = at(p, 1)[0] as DrawingLayer;
  expect(moved.items).toBe(still.items); // same strokes: no redraw
  expect(moved.shift).toEqual([50, 0]);
  const baked = bakeShift(moved);
  expect(baked.shift).toBeUndefined();
  expect(baked.items[0].transform[4]).toBeCloseTo(still.items[0].transform[4] + 50);
});

test('a sticker that starts off the canvas moves its strokes themselves (a moved texture would lose the part outside)', () => {
  const p = scene({ transform: [1, 0, 0, 1, -80, 150], path: { pts: [0, 0, 300, 0], frames: 2 } });
  const moved = at(p, 1)[0] as DrawingLayer, still = at(p, 0)[0] as DrawingLayer;
  expect(moved.shift).toBeUndefined();
  expect(moved.items[0].transform[4]).toBeCloseTo(still.items[0].transform[4] + 300);
  expect(at(p, 1)[0]).toBe(moved); // the same step gives the same objects (nothing is rebuilt)
});

test('bakeShift gives the same moved copy every time', () => {
  const moved = at(scene({ transform: [1, 0, 0, 1, 150, 150], path: { pts: [0, 0, 50, 0], frames: 2 } }), 1)[0] as DrawingLayer;
  expect(bakeShift(moved)).toBe(bakeShift(moved));
});

test('path steps are whole pixels', () => {
  const l = at(scene({ transform: [1, 0, 0, 1, 150, 150], path: { pts: [0, 0, 33.3, 10.7], frames: 4 } }), 1)[0] as DrawingLayer;
  expect(l.shift!.every((v) => Number.isInteger(v))).toBe(true);
});
