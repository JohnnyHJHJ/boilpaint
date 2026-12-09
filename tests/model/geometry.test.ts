import { describe, expect, test } from 'vitest';
import { apply, aroundPoint, invert, itemBounds, mul, pointInPolygon, pointsBox, segmentsIntersect } from '../../src/model/geometry';
import { IDENTITY, type FillItem, type Mat2D, type ShapeItem, type StrokeItem } from '../../src/model/types';

const boil = { type: 'none' as const, strength: 0 };
const stroke = (points: number[], transform: Mat2D = IDENTITY): StrokeItem => ({ id: 's', transform, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points, boil, seed: 1 });

describe('geometry', () => {
  test('invert(mul(a,b)) round-trips a point', () => {
    const a: Mat2D = [2, 0.5, -0.5, 1.5, 10, -4];
    const b: Mat2D = [0, 1, -1, 0, 3, 7];
    const m = mul(a, b);
    const [x, y] = apply(m, 5, 9);
    const [rx, ry] = apply(invert(m), x, y);
    expect(rx).toBeCloseTo(5);
    expect(ry).toBeCloseTo(9);
  });
  test('mul applies b first, then a', () => {
    const t: Mat2D = [1, 0, 0, 1, 10, 0];
    const s2: Mat2D = [2, 0, 0, 2, 0, 0];
    expect(apply(mul(t, s2), 1, 1)).toEqual([12, 2]);
    expect(apply(mul(s2, t), 1, 1)).toEqual([22, 2]);
  });
  test('aroundPoint scales about a center', () => {
    const m = aroundPoint([2, 0, 0, 2, 0, 0], 10, 10);
    expect(apply(m, 10, 10)).toEqual([10, 10]);
    expect(apply(m, 11, 10)).toEqual([12, 10]);
  });
  test('itemBounds of stroke includes half brush size and transform', () => {
    expect(itemBounds(stroke([0, 0, 10, 20]))).toEqual({ x: -2, y: -2, w: 14, h: 24 });
    expect(itemBounds(stroke([0, 0, 10, 20], [1, 0, 0, 1, 100, 50]))).toEqual({ x: 98, y: 48, w: 14, h: 24 });
  });
  test('itemBounds of shape and fill', () => {
    const sh: ShapeItem = { id: 'h', transform: IDENTITY, kind: 'shape', shape: 'rect', brush: 'pen', color: '#000', size: 4, opacity: 1, a: [10, 10], b: [0, 30], boil, seed: 1 };
    expect(itemBounds(sh)).toEqual({ x: -2, y: 8, w: 14, h: 24 });
    const f: FillItem = { id: 'f', transform: [1, 0, 0, 1, 5, 5], kind: 'fill', color: '#000', opacity: 1, mask: 'm', x: 10, y: 20, w: 30, h: 40, boil };
    expect(itemBounds(f)).toEqual({ x: 15, y: 25, w: 30, h: 40 });
  });
  test('pointInPolygon square and even-odd bowtie', () => {
    const sq = [0, 0, 10, 0, 10, 10, 0, 10];
    expect(pointInPolygon(5, 5, sq)).toBe(true);
    expect(pointInPolygon(15, 5, sq)).toBe(false);
    const bow = [0, 0, 10, 10, 10, 0, 0, 10];
    expect(pointInPolygon(5, 1, bow)).toBe(false);
    expect(pointInPolygon(1, 5, bow)).toBe(true);
  });
  test('segmentsIntersect', () => {
    expect(segmentsIntersect(0, 0, 10, 10, 0, 10, 10, 0)).toBe(true);
    expect(segmentsIntersect(0, 0, 1, 1, 5, 5, 6, 6)).toBe(false);
    expect(segmentsIntersect(0, 0, 10, 0, 0, 1, 10, 1)).toBe(false);
  });
});

describe('pointsBox', () => {
  test('pads, rounds out, and clips to the canvas', () => {
    expect(pointsBox([10.5, 20.2, 30, 5], 100, 100)).toEqual({ x: 9, y: 4, w: 22, h: 18 });
    expect(pointsBox([-50, -50, 5, 5], 100, 100, 0)).toEqual({ x: 0, y: 0, w: 5, h: 5 });
  });
  test('off-canvas or empty gives null', () => {
    expect(pointsBox([-50, -50, -10, -10], 100, 100)).toBeNull();
    expect(pointsBox([], 100, 100)).toBeNull();
  });
});
