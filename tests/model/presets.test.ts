import { expect, test } from 'vitest';
import { evenSize, clampCanvasSize, fitImageSize } from '../../src/model/presets';

test('evenSize pads odd sizes', () => expect(evenSize(1081, 1921)).toEqual([1082, 1922]));
test('clamp', () => expect(clampCanvasSize(5, 9000)).toEqual([16, 4096]));
test('fitImageSize downsizes a 12MP photo into 1080x1920', () => expect(fitImageSize(4000, 3000, 1080, 1920)).toEqual([1080, 810]));
test('fitImageSize never upscales', () => expect(fitImageSize(100, 50, 1080, 1920)).toEqual([100, 50]));

test('closestPreset picks the preset nearest in shape', async () => {
  const { closestPreset } = await import('../../src/model/presets');
  expect(closestPreset(1080, 1920).label).toBe('9:16');
  expect(closestPreset(640, 480).label).toBe('4:3');
  expect(closestPreset(3840, 2160).label).toBe('16:9');
});

test('Instagram post sizes are presets', async () => {
  const { CANVAS_PRESETS } = await import('../../src/model/presets');
  const sizes = CANVAS_PRESETS.map((p) => `${p.w}x${p.h}`);
  expect(sizes).toContain('1080x1350'); // portrait post, 4:5
  expect(sizes).toContain('1080x566'); // landscape post, 1.91:1
  expect(CANVAS_PRESETS.find((p) => p.w === 1080 && p.h === 1350)!.label).toMatch(/Insta/);
});
