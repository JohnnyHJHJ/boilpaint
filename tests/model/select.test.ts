import { describe, expect, test } from 'vitest';
import { itemBounds } from '../../src/model/geometry';
import { lassoSelect, transformItems } from '../../src/model/select';
import { IDENTITY, type DrawingLayer, type EraseItem, type FillItem, type Item, type StrokeItem } from '../../src/model/types';

const boil = { type: 'none' as const, strength: 0 };
const stroke = (id: string, points: number[]): StrokeItem => ({ id, transform: IDENTITY, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points, boil, seed: 1 });
const erase = (id: string, points: number[]): EraseItem => ({ id, transform: IDENTITY, kind: 'erase', size: 8, points });
const mk = (items: Item[]): DrawingLayer => ({ kind: 'drawing', id: 'L', name: 'L', visible: true, opacity: 1, items });
const box = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

describe('lassoSelect', () => {
  const layer = mk([stroke('a', [10, 10, 30, 30]), stroke('b', [200, 200, 220, 220])]);
  test('lasso around one of two strokes selects it', () => {
    expect(lassoSelect(layer, box(0, 0, 50, 50))).toEqual(['a']);
  });
  test('lasso crossing a stroke with no points inside still selects it', () => {
    const l = mk([stroke('x', [0, 50, 100, 50])]);
    expect(lassoSelect(l, box(40, 0, 60, 100))).toEqual(['x']);
  });
  test('tap (zero-area lasso) selects topmost item under it', () => {
    const l = mk([stroke('bottom', [0, 50, 100, 50]), stroke('top', [50, 0, 50, 100])]);
    expect(lassoSelect(l, [50, 50, 50, 50, 50, 50])).toEqual(['top']);
  });
  test('tap on empty space selects nothing', () => {
    expect(lassoSelect(layer, [500, 500, 500, 500, 500, 500])).toEqual([]);
  });
  test('self-intersecting lasso does not throw', () => {
    const bow = [0, 0, 50, 50, 50, 0, 0, 50];
    expect(() => lassoSelect(layer, bow)).not.toThrow();
  });
  test('degenerate input returns []', () => {
    expect(lassoSelect(layer, [])).toEqual([]);
    expect(lassoSelect(layer, [5, 5])).toEqual([]);
  });
  test('erase items are never selected', () => {
    const l = mk([erase('e', [10, 10, 30, 30]), stroke('a', [10, 10, 30, 30])]);
    expect(lassoSelect(l, box(0, 0, 50, 50))).toEqual(['a']);
    expect(lassoSelect(mk([erase('e', [10, 10, 30, 30])]), [20, 20, 20, 20, 20, 20])).toEqual([]);
  });
  test('fill selected when polygon covers its bounds center', () => {
    const f: FillItem = { id: 'f', transform: IDENTITY, kind: 'fill', color: '#000', opacity: 1, mask: 'm', x: 100, y: 100, w: 20, h: 20, boil };
    expect(lassoSelect(mk([f]), box(90, 90, 130, 130))).toEqual(['f']);
    expect(lassoSelect(mk([f]), box(0, 0, 50, 50))).toEqual([]);
    expect(lassoSelect(mk([f]), [110, 110, 110, 110, 110, 110])).toEqual(['f']);
  });
});

describe('transformItems', () => {
  test('transformItems moves bounds by translation', () => {
    const layer = mk([stroke('a', [10, 10, 30, 30]), stroke('b', [0, 0, 5, 5])]);
    const before = itemBounds(layer.items[0] as StrokeItem);
    const out = transformItems(layer, ['a'], [1, 0, 0, 1, 100, 50]);
    const after = itemBounds(out.items[0] as StrokeItem);
    expect(after.x).toBe(before.x + 100);
    expect(after.y).toBe(before.y + 50);
    expect(out.items[1]).toBe(layer.items[1]);
    expect(layer.items[0].transform).toEqual(IDENTITY);
  });
});

describe('transform scale and hit padding', () => {
  test('itemBounds padding scales with the transform', () => {
    const it: StrokeItem = { ...stroke('s', [0, 0, 10, 0]), size: 10, transform: [3, 0, 0, 3, 0, 0] };
    const b = itemBounds(it);
    expect(b.x).toBeCloseTo(-15);
    expect(b.w).toBeCloseTo(30 + 30);
  });
  test('tap reach grows with a scaled stroke', () => {
    const it: StrokeItem = { ...stroke('s', [0, 0, 100, 0]), size: 20, transform: [3, 0, 0, 3, 0, 0] };
    // rendered half-thickness is 30; tap 35 px away (reach 12 + 30 = 42) still hits
    expect(lassoSelect(mk([it]), [150, 35, 150, 35, 150, 35])).toEqual(['s']);
    expect(lassoSelect(mk([it]), [150, 60, 150, 60, 150, 60])).toEqual([]);
  });
});
