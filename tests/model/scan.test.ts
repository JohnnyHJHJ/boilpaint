import { describe, expect, test } from 'vitest';
import { scanGrainOffset, scanOn, sheetPose, sheetSeed } from '../../src/model/scan';
import { createProject } from '../../src/model/project';

describe('print & scan', () => {
  test('sheetPose stays within the limits', () => {
    for (let s = 0; s <= 500; s++) {
      const { dx, dy, rot } = sheetPose(s, 100, 1920, 1080);
      expect(Math.abs(dx)).toBeLessThanOrEqual(19.2);
      expect(Math.abs(dy)).toBeLessThanOrEqual(19.2);
      expect(Math.abs(rot)).toBeLessThanOrEqual(0.0262);
    }
    expect(sheetPose(7, 0, 1920, 1080)).toEqual({ dx: 0, dy: 0, rot: 0 });
  });
  test('sheetPose is the same for the same seed and differs between seeds', () => {
    expect(sheetPose(3, 60, 1000, 1000)).toEqual(sheetPose(3, 60, 1000, 1000));
    expect(sheetPose(3, 60, 1000, 1000)).not.toEqual(sheetPose(4, 60, 1000, 1000));
  });
  test('sheetSeed uses the cel for animations and the boil frame for stills', () => {
    expect(sheetSeed(5, 2, 10)).toBe(5);
    expect(sheetSeed(0, 2, 1)).toBe(2);
  });
  test('grain moves per seed, inside the tile', () => {
    const a = scanGrainOffset(1), b = scanGrainOffset(2);
    expect(a).not.toEqual(b);
    for (const v of [...a, ...b]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(512); }
  });
  test('scanOn needs a strength above 0', () => {
    const p = createProject({ name: 's', width: 100, height: 100, background: '#fff' });
    expect(scanOn(p)).toBe(false);
    expect(scanOn({ ...p, scan: { strength: 0, edge: true } })).toBe(false);
    expect(scanOn({ ...p, scan: { strength: 40, edge: false } })).toBe(true);
  });
});
