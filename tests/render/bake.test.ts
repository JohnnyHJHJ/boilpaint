import { describe, expect, test } from 'vitest';
import { RUN_BUDGET, planBake } from '../../src/render/bake';

const keys = (n: number, tag = 'k') => Array.from({ length: n }, (_, i) => `${tag}${i}`);

describe('planBake', () => {
  test('at or under budget nothing bakes', () => {
    expect(RUN_BUDGET).toBe(8);
    expect(planBake(null, keys(8), 3)).toEqual({ count: 0, from: 0 });
  });
  test('over budget the oldest runs bake, leaving budget/2 live', () => {
    expect(planBake(null, keys(9), 3)).toEqual({ count: 5, from: 0 });
    expect(planBake(null, keys(30), 3)).toEqual({ count: 26, from: 0 });
  });
  test('a bake is kept while the runs above it stay under budget', () => {
    const prev = { keys: keys(5), frames: 3 };
    expect(planBake(prev, keys(10), 3)).toEqual({ count: 5, from: 5 }); // 5 live: nothing to do
    expect(planBake(prev, keys(12), 3)).toEqual({ count: 5, from: 5 }); // 7 live
  });
  test('when the live runs reach the budget the bake grows in place', () => {
    const prev = { keys: keys(5), frames: 3 };
    expect(planBake(prev, keys(13), 3)).toEqual({ count: 9, from: 5 });
  });
  test('a change to a baked run rebuilds the bake', () => {
    const prev = { keys: keys(5), frames: 3 };
    const next = keys(10);
    next[2] = 'changed';
    expect(planBake(prev, next, 3)).toEqual({ count: 5, from: 0 });
    // an eraser stroke changes every run's key
    expect(planBake(prev, keys(10, 'e'), 3)).toEqual({ count: 5, from: 0 });
  });
  test('a new boil frame count rebuilds the bake', () => {
    expect(planBake({ keys: keys(5), frames: 3 }, keys(10), 4)).toEqual({ count: 5, from: 0 });
  });
  test('undo below the bake: back to plain runs, or a fresh bake when still over budget', () => {
    expect(planBake({ keys: keys(5), frames: 3 }, keys(4), 3)).toEqual({ count: 0, from: 0 });
    expect(planBake({ keys: keys(12), frames: 3 }, keys(10), 3)).toEqual({ count: 6, from: 0 });
  });
});
