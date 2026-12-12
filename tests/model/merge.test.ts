import { describe, expect, test } from 'vitest';
import { mergeLayout, strokesOverlap, type MergeOp } from '../../src/model/merge';
import type { EraseItem, Item, StrokeItem } from '../../src/model/types';

const I = [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number];
const s = (id: string, x: number, extra: Partial<StrokeItem> = {}): StrokeItem => ({
  kind: 'stroke', id, transform: I, brush: 'torn', color: '#ff0000', size: 20, opacity: 1,
  points: [x, 0, x + 30, 0], boil: { type: 'boil', strength: 30 }, seed: 1, merge: true, ...extra,
});
const e = (id: string): EraseItem => ({ kind: 'erase', id, transform: I, size: 10, points: [0, 0, 5, 5] });
const ids = (ops: readonly (Item | MergeOp)[]) => ops.map((o) => (o.kind === 'merge' ? `[${o.members.map((m) => m.id).join('+')}]` : o.id));

describe('strokesOverlap', () => {
  test('touching swept areas overlap, far ones do not, transforms count', () => {
    expect(strokesOverlap(s('a', 0), s('b', 40))).toBe(true); // ends 30 and 40 apart by 10 < 20
    expect(strokesOverlap(s('a', 0), s('b', 60))).toBe(false);
    expect(strokesOverlap(s('a', 0), s('b', 60, { transform: [1, 0, 0, 1, -25, 0] }))).toBe(true);
  });
});

describe('mergeLayout', () => {
  test('a layer without Merge strokes comes back as the same array', () => {
    const items = [s('a', 0, { merge: undefined }), s('b', 10, { merge: undefined })];
    expect(mergeLayout(items)).toBe(items);
  });
  test('overlapping Merge strokes become one shape at the newest one\'s place', () => {
    const pen = s('p', 500, { brush: 'pen', merge: undefined });
    expect(ids(mergeLayout([s('a', 0), pen, s('b', 10)]))).toEqual(['p', '[a+b]']);
  });
  test('ones that do not overlap, or differ in color, brush or boil, stay apart', () => {
    expect(ids(mergeLayout([s('a', 0), s('b', 200)]))).toEqual(['a', 'b']);
    expect(ids(mergeLayout([s('a', 0), s('b', 10, { color: '#00ff00' })]))).toEqual(['a', 'b']);
    expect(ids(mergeLayout([s('a', 0), s('b', 10, { brush: 'marker' })]))).toEqual(['a', 'b']);
    expect(ids(mergeLayout([s('a', 0), s('b', 10, { boil: { type: 'boil', strength: 31 } })]))).toEqual(['a', 'b']);
    expect(ids(mergeLayout([s('a', 0), s('b', 10, { merge: undefined })]))).toEqual(['a', 'b']);
  });
  test('torn two-tone strokes join only with the same inside', () => {
    const t = (id: string, x: number, fill: 'color' | 'kraft') => s(id, x, { brush: 'torn2', color2: '#ffffff', inside: { fill, opacity: 1, blend: 'normal' } });
    expect(ids(mergeLayout([t('a', 0, 'color'), t('b', 10, 'color')]))).toEqual(['[a+b]']);
    expect(ids(mergeLayout([t('a', 0, 'color'), t('b', 10, 'kraft')]))).toEqual(['a', 'b']);
  });
  test('joining carries through a chain', () => {
    expect(ids(mergeLayout([s('a', 0), s('c', 80), s('b', 40)]))).toEqual(['[a+c+b]']);
  });
  test('erases between members cut the older ones; erases after the newest stay in the layer', () => {
    const ops = mergeLayout([s('a', 0), e('x'), s('b', 10), e('y')]);
    expect(ids(ops)).toEqual(['x', '[a+b]', 'y']);
    expect((ops[1] as MergeOp).cuts.map((c) => c.map((i) => i.id))).toEqual([['x']]);
  });
  test('undoing the newest stroke takes it back out', () => {
    const a = s('a', 0), b = s('b', 10), c = s('c', 20);
    expect(ids(mergeLayout([a, b, c]))).toEqual(['[a+b+c]']);
    expect(ids(mergeLayout([a, b]))).toEqual(['[a+b]']);
    expect(ids(mergeLayout([a]))).toEqual(['a']);
  });
  test('the merged shape is the same object while its strokes are', () => {
    const a = s('a', 0), b = s('b', 10), p = s('p', 900, { merge: undefined });
    const one = mergeLayout([a, b]), two = mergeLayout([a, b, p]);
    expect(two[0]).toBe(one[0]);
    expect(mergeLayout([a, s('b', 10)])[0]).not.toBe(one[0]);
  });
  test('a merged shape uses the newest stroke\'s id and boil', () => {
    const op = mergeLayout([s('a', 0), s('b', 10)])[0] as MergeOp;
    expect(op.id).toBe('b');
    expect(op.boil).toEqual({ type: 'boil', strength: 30 });
  });
});

describe('closed (lasso) torn pieces', () => {
  const loop = (id: string, extra: Partial<StrokeItem> = {}): StrokeItem => s(id, 0, { points: [0, 0, 200, 0, 200, 200, 0, 200], closed: true, size: 10, ...extra });
  test('a stroke inside a lasso piece overlaps it, even far from its edge', () => {
    const inner = s('in', 90, { points: [90, 100, 110, 100] });
    expect(strokesOverlap(loop('L'), inner)).toBe(true);
    expect(strokesOverlap(inner, loop('L'))).toBe(true);
  });
  test('the closing edge counts', () => {
    // near the left side (0,200)-(0,0), which only exists once the loop closes
    expect(strokesOverlap(loop('L'), s('n', 0, { points: [-8, 100, -30, 100] }))).toBe(true);
  });
  test('outside stays apart', () => {
    expect(strokesOverlap(loop('L'), s('o', 0, { points: [300, 100, 340, 100] }))).toBe(false);
  });
});
