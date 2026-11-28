import { expect, test } from 'vitest';
import { THUMB_IDLE_MS, THUMB_MIN_GAP_MS, idleThumbDue, thumbSize } from '../../src/storage/thumb';

test('thumbSize caps the long side at 256 and keeps the aspect', () => {
  expect(thumbSize(4096, 2048)).toMatchObject({ w: 256, h: 128 });
  expect(thumbSize(1080, 1920)).toMatchObject({ w: 144, h: 256 });
});

test('thumbSize never upscales small canvases', () => {
  expect(thumbSize(100, 50)).toEqual({ w: 100, h: 50, k: 1 });
});

test('idle thumbnails need a change, a pause in drawing and a gap since the last one', () => {
  const now = 100000;
  const ok = { dirty: true, now, lastActivity: now - THUMB_IDLE_MS, thumbAt: now - THUMB_MIN_GAP_MS };
  expect(idleThumbDue(ok)).toBe(true);
  expect(idleThumbDue({ ...ok, dirty: false })).toBe(false);
  expect(idleThumbDue({ ...ok, lastActivity: now - 500 })).toBe(false); // still drawing
  expect(idleThumbDue({ ...ok, thumbAt: now - 10000 })).toBe(false); // made one recently
});
