import { describe, expect, test } from 'vitest';
import { opItems, tornParams } from '../../src/render/torn';
import { mergeLayout, type MergeOp } from '../../src/model/merge';
import { splitRuns, type PartOp } from '../../src/model/runs';
import { strokeSpill } from '../../src/model/mixed-media';
import type { StrokeItem } from '../../src/model/types';

const I = [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number];
const s = (id: string, x: number, extra: Partial<StrokeItem> = {}): StrokeItem => ({
  kind: 'stroke', id, transform: I, brush: 'torn2', color: '#000000', size: 40, opacity: 1, points: [x, 0, x + 30, 0],
  boil: { type: 'boil', strength: 30 }, seed: 1, merge: true, color2: '#ffffff', inside: { fill: 'color', opacity: 1, blend: 'multiply' }, ...extra,
});

describe('torn paper', () => {
  test('the edge band, shadow and roughness grow with size and stay in sane limits', () => {
    const small = tornParams(4, 1), big = tornParams(200, 1);
    expect(small.band).toBeGreaterThanOrEqual(2);
    expect(big.band).toBeLessThanOrEqual(30);
    expect(tornParams(40, 2).band).toBeCloseTo(tornParams(40, 1).band * 2);
    expect(big.depth).toBeGreaterThan(small.depth);
  });
  test('torn strokes reach past their width for the shadow and torn edge', () => {
    expect(strokeSpill('torn', 40, [])).toBeGreaterThan(0);
    expect(strokeSpill('torn2', 40, [])).toBe(strokeSpill('torn', 40, []));
  });
  test('opItems gives the strokes behind any op, so bounds cover a whole merged shape', () => {
    const a = s('a', 0), b = s('b', 10);
    const m = mergeLayout([a, b])[0] as MergeOp;
    expect(opItems(m)).toEqual([a, b]);
    const part = splitRuns([a, b])[0].ops[0] as PartOp;
    expect(opItems(part)).toEqual([a, b]);
    expect(opItems(a)).toEqual([a]);
  });
});
