import { describe, expect, test } from 'vitest';
import { GIF_MAX_SIDE, gifDelays, gifSize } from '../../src/export/gif';

describe('gif', () => {
  test('delays add up to the loop length in hundredths', () => {
    const d = gifDelays({ hold: 3, frames: 4 });
    expect(d).toHaveLength(4);
    expect(d.reduce((a, b) => a + b, 0)).toBe(50); // 4 × 3/24 s
    for (const x of d) expect([12, 13]).toContain(x);
    expect(gifDelays({ hold: 1, frames: 2 }).every((x) => x >= 2)).toBe(true);
  });
  test('size fits the long side and keeps the shape', () => {
    expect(gifSize(1920, 1080)).toEqual([GIF_MAX_SIDE, 608]);
    expect(gifSize(800, 600)).toEqual([800, 600]);
  });
});
