import { describe, expect, test } from 'vitest';
import { createProject } from '../../src/model/project';
import { hasTape, peelTape } from '../../src/model/peel';
import type { DrawingLayer, EraseItem, Item, Project } from '../../src/model/types';

const I = [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number];
const ink = (id: string): Item => ({ id, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points: [0, 0, 10, 10], boil: { type: 'boil', strength: 50 }, seed: 1, transform: I });
const tape = (id: string): Item => ({ id, kind: 'stroke', brush: 'masking', color: '#000', size: 40, opacity: 1, points: [0, 50, 100, 50], boil: { type: 'none', strength: 0 }, seed: 9, transform: I });
const proj = (items: Item[], frames?: Item[][]): Project => {
  const p = createProject({ name: 'x', width: 100, height: 100, background: '#fff' });
  const d = p.layers[0] as DrawingLayer;
  return { ...p, ...(frames ? { anim: { count: frames.length, fps: 8 as const, onion: false } } : {}), layers: [{ ...d, items, ...(frames ? { frames } : {}) }] };
};

describe('peeling masking tape', () => {
  test('tape on a bare layer: the tape goes, the paint over it is cut where it was', () => {
    const p = proj([tape('t'), ink('a')]);
    expect(hasTape(p, p.layers[0].id, 0)).toBe(true);
    const q = peelTape(p, p.layers[0].id, 0);
    const items = (q.layers[0] as DrawingLayer).items;
    expect(items.map((i) => i.kind)).toEqual(['stroke', 'erase']);
    expect((items[1] as EraseItem).tape).toBe(9); // cut along the tape's own outline
    expect(hasTape(q, q.layers[0].id, 0)).toBe(false);
  });
  test('what was under the tape stays: paint after it moves to a layer above, cut there', () => {
    const p = proj([ink('under'), tape('t'), ink('over')]);
    const q = peelTape(p, p.layers[0].id, 0);
    expect(q.layers.length).toBe(2);
    expect((q.layers[0] as DrawingLayer).items.map((i) => i.id)).toEqual(['under']);
    const top = q.layers[1] as DrawingLayer;
    expect(top.items.map((i) => i.kind)).toEqual(['stroke', 'erase']);
    expect(top.items[0].id).toBe('over');
  });
  test('an animated layer peels the frame you are on; the new layer is empty on the others', () => {
    const p = proj([], [[ink('f0')], [ink('u'), tape('t'), ink('o')]]);
    const q = peelTape(p, p.layers[0].id, 1);
    const base = q.layers[0] as DrawingLayer, top = q.layers[1] as DrawingLayer;
    expect(base.frames![1].map((i) => i.id)).toEqual(['u']);
    expect(base.frames![0].map((i) => i.id)).toEqual(['f0']);
    expect(top.frames!.length).toBe(2);
    expect(top.frames![0]).toEqual([]);
    expect(top.frames![1].map((i) => i.kind)).toEqual(['stroke', 'erase']);
  });
  test('no tape, nothing changes', () => {
    const p = proj([ink('a')]);
    expect(peelTape(p, p.layers[0].id, 0)).toBe(p);
  });
});
