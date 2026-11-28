import { describe, expect, test } from 'vitest';
import { floodFill } from '../../src/model/flood';

type Px = [number, number, number, number];
function image(w: number, h: number, paint: (x: number, y: number) => Px) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(paint(x, y), (y * w + x) * 4);
  return px;
}
const W: Px = [255, 255, 255, 255];
const K: Px = [0, 0, 0, 255];

describe('floodFill', () => {
  // 10x10 white with a black square outline from (2,2) to (6,6)
  const px = image(10, 10, (x, y) => {
    const onEdge = x >= 2 && x <= 6 && y >= 2 && y <= 6 && (x === 2 || x === 6 || y === 2 || y === 6);
    return onEdge ? K : W;
  });
  test('flood fills enclosed square and not outside', () => {
    const r = floodFill(px, 10, 10, 4, 4)!;
    expect(r).not.toBeNull();
    expect([r.x, r.y, r.w, r.h]).toEqual([3, 3, 3, 3]);
    expect(r.mask.length).toBe(9);
    expect(Array.from(r.mask).every((v) => v === 255)).toBe(true);
  });
  test('outside fill covers the border and excludes interior', () => {
    const r = floodFill(px, 10, 10, 0, 0)!;
    expect([r.x, r.y, r.w, r.h]).toEqual([0, 0, 10, 10]);
    expect(r.mask[4 * 10 + 4]).toBe(0);
    expect(r.mask[2 * 10 + 2]).toBe(0);
    expect(r.mask[0]).toBe(255);
  });
  test('floors fractional coordinates', () => {
    const r = floodFill(px, 10, 10, 4.9, 4.2)!;
    expect([r.x, r.y, r.w, r.h]).toEqual([3, 3, 3, 3]);
  });
  test('tolerance controls near-colours', () => {
    const g = image(4, 1, (x) => (x < 2 ? [100, 100, 100, 255] : [120, 100, 100, 255]));
    expect(floodFill(g, 4, 1, 0, 0, 10)!.w).toBe(2);
    expect(floodFill(g, 4, 1, 0, 0, 20)!.w).toBe(4);
  });
  test('flood out of bounds returns null', () => {
    expect(floodFill(px, 10, 10, -1, 3)).toBeNull();
    expect(floodFill(px, 10, 10, 10, 3)).toBeNull();
    expect(floodFill(px, 10, 10, 3, 10)).toBeNull();
  });
});
