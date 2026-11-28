import { describe, expect, test } from 'vitest';
import { runCacheKey } from '../../src/render/raster';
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
