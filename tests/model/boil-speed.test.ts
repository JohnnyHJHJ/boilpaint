import { expect, test } from 'vitest';
import { boilFrameAt, layerBoilFrame, loopVideoFrames, slowestBoil } from '../../src/model/timing';
import { createProject } from '../../src/model/project';
import { sanitizeProject } from '../../src/storage/file';
import type { DrawingLayer } from '../../src/model/types';

test('a slower layer holds each boil shape longer over a longer loop; still never moves', () => {
  // 3 boil frames: a half-speed layer shows each shape for 2 steps over a 6-step loop, quarter for 4 over 12.
  expect([0, 1, 2, 3, 4, 5].map((f) => layerBoilFrame(f, undefined, 3))).toEqual([0, 1, 2, 0, 1, 2]);
  expect([0, 1, 2, 3, 4, 5].map((f) => layerBoilFrame(f, 'half', 3))).toEqual([0, 0, 1, 1, 2, 2]);
  expect(Array.from({ length: 12 }, (_, f) => layerBoilFrame(f, 'quarter', 3))).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2]);
  expect([0, 1, 2, 3].map((f) => layerBoilFrame(f, 'still', 3))).toEqual([0, 0, 0, 0]);
});

test('the boil loop stretches to fit the slowest layer', () => {
  const p = createProject({ name: 'x', width: 100, height: 100, background: '#fff' });
  const d = p.layers[0] as DrawingLayer;
  expect(slowestBoil([d])).toBe(1);
  expect(slowestBoil([d, { ...d, id: 'b', boilSpeed: 'half' }])).toBe(2);
  expect(slowestBoil([d, { ...d, id: 'b', boilSpeed: 'quarter' }, { ...d, id: 'c', boilSpeed: 'still' }])).toBe(4);
  expect(slowestBoil([{ ...d, boilSpeed: 'quarter', visible: false }])).toBe(1);
  expect(boilFrameAt(3 * 3, { hold: 3, frames: 3 }, 2)).toBe(3); // step 3 of a 6-step loop
  expect(loopVideoFrames({ hold: 3, frames: 3 }, 4)).toBe(36);
});

test('boil speed is saved; junk is dropped', () => {
  const p = createProject({ name: 'x', width: 100, height: 100, background: '#fff' });
  const d = p.layers[0] as DrawingLayer;
  const keep = sanitizeProject(JSON.parse(JSON.stringify({ ...p, layers: [{ ...d, boilSpeed: 'half' }] })))!;
  expect((keep.layers[0] as DrawingLayer).boilSpeed).toBe('half');
  const junk = sanitizeProject(JSON.parse(JSON.stringify({ ...p, layers: [{ ...d, boilSpeed: 'warp' }] })))!;
  expect((junk.layers[0] as DrawingLayer).boilSpeed).toBeUndefined();
});
