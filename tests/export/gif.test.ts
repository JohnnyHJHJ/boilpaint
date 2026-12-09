import { describe, expect, test } from 'vitest';
import { GIF_MAX_SIDE, gifImages, gifSize } from '../../src/export/gif';
import { createProject } from '../../src/model/project';

const proj = (anim?: { count: number; fps: 8 | 12 | 6; onion: boolean }) => ({ ...createProject({ name: 'a', width: 100, height: 100, background: '#fff' }), timing: { hold: 3 as const, frames: 4 }, anim });

describe('gif', () => {
  test('a still drawing: one image per boil frame, delays add up to the loop', () => {
    const im = gifImages(proj());
    expect(im.map((i) => i.boil)).toEqual([0, 1, 2, 3]);
    expect(im.reduce((a, b) => a + b.delay, 0)).toBe(50); // 4 × 3/24 s
    for (const x of im) expect([12, 13]).toContain(x.delay);
  });
  test('an animation: images change with either the drawing or the boil, over the joint loop', () => {
    const im = gifImages(proj({ count: 3, fps: 6, onion: false })); // anim holds 4, boil holds 3: loop lcm(12, 12) = 12
    expect(im.reduce((a, b) => a + b.delay, 0)).toBe(50);
    expect(im.map((i) => `${i.cel}${i.boil}`)).toEqual(['00', '01', '11', '12', '22', '23']);
  });
  test('size fits the long side and keeps the shape', () => {
    expect(gifSize(1920, 1080)).toEqual([GIF_MAX_SIDE, 608]);
    expect(gifSize(800, 600)).toEqual([800, 600]);
  });
});
