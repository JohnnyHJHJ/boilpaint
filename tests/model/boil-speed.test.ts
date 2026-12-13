import { expect, test } from 'vitest';
import { layerBoilFrame } from '../../src/model/timing';
import { createProject } from '../../src/model/project';
import { sanitizeProject } from '../../src/storage/file';
import type { DrawingLayer } from '../../src/model/types';

test('a slower layer holds each boil shape longer; still never moves', () => {
  expect([0, 1, 2, 3, 4, 5].map((f) => layerBoilFrame(f, undefined))).toEqual([0, 1, 2, 3, 4, 5]);
  expect([0, 1, 2, 3, 4, 5].map((f) => layerBoilFrame(f, 'half'))).toEqual([0, 0, 2, 2, 4, 4]);
  expect([0, 1, 2, 3, 4, 5].map((f) => layerBoilFrame(f, 'quarter'))).toEqual([0, 0, 0, 0, 4, 4]);
  expect([0, 1, 2, 3].map((f) => layerBoilFrame(f, 'still'))).toEqual([0, 0, 0, 0]);
});

test('boil speed is saved; junk is dropped', () => {
  const p = createProject({ name: 'x', width: 100, height: 100, background: '#fff' });
  const d = p.layers[0] as DrawingLayer;
  const keep = sanitizeProject(JSON.parse(JSON.stringify({ ...p, layers: [{ ...d, boilSpeed: 'half' }] })))!;
  expect((keep.layers[0] as DrawingLayer).boilSpeed).toBe('half');
  const junk = sanitizeProject(JSON.parse(JSON.stringify({ ...p, layers: [{ ...d, boilSpeed: 'warp' }] })))!;
  expect((junk.layers[0] as DrawingLayer).boilSpeed).toBeUndefined();
});
