import { describe, expect, test } from 'vitest';
import { appendedFrom, opTokens, opsBounds, runCacheKey } from '../../src/render/raster';
import { splitRuns } from '../../src/model/runs';
import { IDENTITY, type BoilSetting, type FillItem, type Item, type Mat2D, type StrokeItem } from '../../src/model/types';

const b: BoilSetting = { type: 'boil', strength: 50 };
const s = (id: string, transform: Mat2D = IDENTITY): StrokeItem => ({ id, transform, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points: [0, 0, 1, 1], boil: b, seed: 1 });
const none = { get: () => undefined };
const key = (items: Item[], assets: { get(id: string): ImageBitmap | undefined } = none) => runCacheKey(splitRuns(items)[0], assets);

describe('runCacheKey', () => {
  test('same item objects give the same key', () => {
    const items = [s('A'), s('B')];
    expect(key(items)).toBe(key(items));
    expect(key(items)).toBe(key([...items]));
  });
  test('moved item gives a different key', () => expect(key([s('A')])).not.toBe(key([s('A', [1, 0, 0, 1, 5, 0])])));
  test('added item gives a different key', () => expect(key([s('A')])).not.toBe(key([s('A'), s('B')])));
  test('recolored item with same id and transform gives a different key', () => {
    const a = s('A');
    expect(key([a])).not.toBe(key([{ ...a, color: '#f00' }]));
  });
  test('undo to the previous object returns the earlier key', () => {
    const a = s('A');
    const k1 = key([a]);
    key([{ ...a, size: 9 }]);
    expect(key([a])).toBe(k1);
  });
  test('key starts with the run key', () => expect(key([s('A')]).startsWith('boil:50:')).toBe(true));
  test('fill key changes when its mask asset loads', () => {
    const f: FillItem = { id: 'F', transform: IDENTITY, kind: 'fill', color: '#000', opacity: 1, mask: 'm', x: 0, y: 0, w: 1, h: 1, boil: b };
    const loaded = { get: () => ({}) as ImageBitmap };
    expect(key([f])).not.toBe(key([f], loaded));
  });
});

describe('appendedFrom (append-only update detection)', () => {
  test('a strict prefix gives the index of the first new op', () => {
    expect(appendedFrom(['1', '2'], ['1', '2', '3', '4'])).toBe(2);
  });
  test('same ops (nothing appended) is not an append', () => expect(appendedFrom(['1', '2'], ['1', '2'])).toBe(-1));
  test('a changed or reordered op is not an append', () => {
    expect(appendedFrom(['1', '2'], ['1', '9', '3'])).toBe(-1);
    expect(appendedFrom(['1', '2'], ['2', '1', '3'])).toBe(-1);
  });
  test('removed ops (undo) are not an append', () => expect(appendedFrom(['1', '2', '3'], ['1', '2'])).toBe(-1));
  test('an empty previous raster is not reused', () => expect(appendedFrom([], ['1'])).toBe(-1));
  test('tokens follow object identity: a stroke appended to a run extends its tokens', () => {
    const a = s('A'), bb = s('B');
    const t1 = opTokens(splitRuns([a])[0], none), t2 = opTokens(splitRuns([a, bb])[0], none);
    expect(appendedFrom(t1, t2)).toBe(1);
    // an eraser after the run is appended to it too
    const er: Item = { id: 'E', kind: 'erase', size: 10, points: [5, 5], transform: IDENTITY };
    expect(appendedFrom(t2, opTokens(splitRuns([a, bb, er])[0], none))).toBe(2);
    // an edited (new object) first stroke is not an append
    expect(appendedFrom(t2, opTokens(splitRuns([{ ...a }, bb, s('C')])[0], none))).toBe(-1);
  });
});

describe('opsBounds', () => {
  test('stroke bounds include half the brush plus slop, clamped to the canvas', () => {
    const st: StrokeItem = { ...s('A'), size: 10, points: [20, 30, 40, 30] };
    expect(opsBounds([st], 100, 100)).toEqual([13, 23, 47, 37]);
    expect(opsBounds([{ ...st, points: [0, 0] }], 100, 100)).toEqual([0, 0, 7, 7]);
  });
  test('erase ops count (they change pixels too)', () => {
    const er: Item = { id: 'E', kind: 'erase', size: 6, points: [50, 50], transform: IDENTITY };
    expect(opsBounds([er], 100, 100)).toEqual([45, 45, 55, 55]);
  });
  test('nothing on the canvas gives null', () => {
    expect(opsBounds([], 100, 100)).toBeNull();
    expect(opsBounds([{ ...s('A'), points: [500, 500] }], 100, 100)).toBeNull();
  });
});

describe('merged torn bounds', () => {
  test('a small old member of a merged piece gets the big piece\'s shadow room', () => {
    const t = (id: string, size: number, points: number[]): StrokeItem => ({ ...s(id), brush: 'torn', size, points, merge: true });
    const ops = splitRuns([t('small', 4, [200, 300, 200, 400]), t('big', 120, [200, 440, 600, 440])])[0].ops;
    expect(ops).toHaveLength(1);
    const box = opsBounds(ops, 2000, 2000)!;
    // the thin old stroke's top end (y 300) must get the newest member's shadow room (~58 px)
    expect(box[1]).toBeLessThanOrEqual(300 - 58);
  });
});
