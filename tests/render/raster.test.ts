import { describe, expect, test } from 'vitest';
import { runCacheKey } from '../../src/render/raster';
import { splitRuns } from '../../src/model/runs';
import { IDENTITY, type BoilSetting, type Mat2D, type StrokeItem } from '../../src/model/types';

const b: BoilSetting = { type: 'boil', strength: 50 };
const s = (id: string, transform: Mat2D = IDENTITY): StrokeItem => ({ id, transform, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points: [0, 0, 1, 1], boil: b, seed: 1 });
const key = (items: StrokeItem[]) => runCacheKey(splitRuns(items)[0]);

describe('runCacheKey', () => {
  test('same ops give the same key', () => expect(key([s('A'), s('B')])).toBe(key([s('A'), s('B')])));
  test('moved item gives a different key', () => expect(key([s('A')])).not.toBe(key([s('A', [1, 0, 0, 1, 5, 0])])));
  test('added item gives a different key', () => expect(key([s('A')])).not.toBe(key([s('A'), s('B')])));
  test('key starts with the run key', () => expect(key([s('A')]).startsWith('boil:50:')).toBe(true));
});
