import { describe, expect, test } from 'vitest';
import { estimateBytes, maxEnd, sampleSize, sampleTimes } from '../../src/model/video-sampling';

describe('video sampling', () => {
  test('sampleTimes at 8 fps over 1 s gives 8 times starting at start', () => {
    const t = sampleTimes(2, 3, 8);
    expect(t).toHaveLength(8);
    expect(t[0]).toBe(2);
    expect(t[7]).toBeCloseTo(2.875);
  });
  test('sampleTimes caps at 240', () => {
    expect(sampleTimes(0, 1000, 24)).toHaveLength(240);
  });
  test('sampleTimes returns [] for a clip shorter than one frame or NaN duration', () => {
    expect(sampleTimes(0, 0.1, 8)).toEqual([]);
    expect(sampleTimes(0, NaN, 8)).toEqual([]);
    expect(sampleTimes(0, Infinity, 8)).toEqual([]);
  });
  test('maxEnd clamps to 240 frames worth', () => {
    expect(maxEnd(0, 2, 300)).toBe(120);
    expect(maxEnd(5, 24, 8)).toBe(8);
  });
  test('sampleSize swaps sides for a rotated portrait clip', () => {
    expect(sampleSize(1920, 1080, 90, 1080, 1920)).toEqual([1080, 1920]);
    expect(sampleSize(1920, 1080, 0, 1280, 720)).toEqual([1280, 720]);
  });
  test('estimateBytes is rough JPEG size', () => {
    expect(estimateBytes(10, 1000, 1000)).toBe(800000);
  });
});

test('clampStart never goes below 0, even for a clip shorter than one frame', async () => {
  const { clampStart } = await import('../../src/model/video-sampling');
  expect(clampStart(0.05, 0.1, 2)).toBe(0);
  expect(clampStart(5, 10, 8)).toBe(5);
  expect(clampStart(10, 10, 8)).toBe(9.875);
});
