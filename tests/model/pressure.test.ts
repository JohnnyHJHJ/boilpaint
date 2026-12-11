import { describe, expect, it } from 'vitest';
import { CURVE_PRESETS, LINEAR, alphaFactor, applyCurve, pressureFactor, sizeFactor, validCurve } from '../../src/model/pressure';

describe('pressure curve', () => {
  it('is the identity when linear', () => {
    for (const x of [0, 0.1, 0.5, 0.9, 1]) expect(applyCurve(LINEAR, x)).toBeCloseTo(x, 5);
  });
  it('runs from 0 to 1 and never goes down', () => {
    for (const c of Object.values(CURVE_PRESETS)) {
      expect(applyCurve(c, 0)).toBeCloseTo(0, 5);
      expect(applyCurve(c, 1)).toBeCloseTo(1, 5);
      let last = -1;
      for (let i = 0; i <= 50; i++) { const y = applyCurve(c, i / 50); expect(y).toBeGreaterThanOrEqual(last - 1e-9); last = y; }
    }
  });
  it('soft is above the diagonal, firm below', () => {
    expect(applyCurve(CURVE_PRESETS.soft, 0.3)).toBeGreaterThan(0.3);
    expect(applyCurve(CURVE_PRESETS.firm, 0.3)).toBeLessThan(0.3);
  });
  it('amount 0 ignores pressure; 100 follows it', () => {
    expect(pressureFactor(LINEAR, 0.2, 0)).toBe(1);
    expect(pressureFactor(LINEAR, 0.2, 100)).toBeCloseTo(0.2, 5);
    expect(pressureFactor(LINEAR, 0.2, 50)).toBeCloseTo(0.6, 5);
  });
  it('keeps a minimum size and opacity', () => {
    expect(sizeFactor(LINEAR, 0, 100)).toBeGreaterThan(0);
    expect(alphaFactor(LINEAR, 0, 100)).toBeGreaterThan(0);
  });
  it('repairs bad curves', () => {
    expect(validCurve(null)).toEqual(LINEAR);
    expect(validCurve({ x: 5, y: -1 })).toEqual({ x: 0.98, y: 0.02 });
  });
});
