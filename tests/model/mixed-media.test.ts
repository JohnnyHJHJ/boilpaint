import { describe, expect, test } from 'vitest';
import { FILL_EFFECTS, effectDepth, fillSpill, halftoneThreshold, offsetPolyline, pointAtDistance, polylineLength, roughenLoop, simplifyPolyline, strokeSpill } from '../../src/model/mixed-media';

describe('tape: simplifyPolyline', () => {
  test('a wobbly near-straight stroke becomes one strip', () => {
    const pts = [0, 0, 10, 1, 20, -1, 30, 1, 40, 0];
    expect(simplifyPolyline(pts, 4)).toEqual([0, 0, 40, 0]);
  });
  test('a real corner is kept', () => {
    expect(simplifyPolyline([0, 0, 50, 0, 50, 50], 4)).toEqual([0, 0, 50, 0, 50, 50]);
  });
  test('one point stays one point', () => {
    expect(simplifyPolyline([5, 5], 4)).toEqual([5, 5]);
  });
});

describe('torn paper: roughenLoop', () => {
  const square = [0, 0, 100, 0, 100, 100, 0, 100];
  test('is the same for the same seed and different for another', () => {
    expect(roughenLoop(square, 3, 7)).toEqual(roughenLoop(square, 3, 7));
    expect(roughenLoop(square, 3, 7)).not.toEqual(roughenLoop(square, 3, 8));
  });
  test('adds points along the edge and stays near it', () => {
    const r = roughenLoop(square, 3, 1);
    expect(r.length).toBeGreaterThan(square.length * 10);
    for (let i = 0; i < r.length; i += 2) {
      const d = Math.min(Math.abs(r[i]), Math.abs(r[i] - 100), Math.abs(r[i + 1]), Math.abs(r[i + 1] - 100));
      expect(d).toBeLessThanOrEqual(3 + 1e-9);
    }
  });
});

describe('halftone', () => {
  test('dot centres switch on first, cell corners last', () => {
    const cell = 10;
    // the dot grid is turned 45°: the origin is a dot centre
    expect(halftoneThreshold(0, 0, cell)).toBeCloseTo(0);
    const t = halftoneThreshold(cell / 2 / Math.SQRT2 * 2, 0, cell); // half a cell along the grid's diagonal axis
    expect(t).toBeGreaterThan(0.5);
    expect(t).toBeLessThanOrEqual(1);
  });
});

describe('lasso effects', () => {
  test('the effects in their menu order', () => {
    expect(FILL_EFFECTS.slice(0, 4)).toEqual(['fill', 'raise', 'press', 'torn']);
  });
  test('depth follows the drawing size, within limits', () => {
    expect(effectDepth(1920, 1080)).toBe(8);
    expect(effectDepth(200, 200)).toBe(3);
    expect(effectDepth(8000, 8000)).toBe(16);
  });
  test('only raised and torn pieces spill a shadow past their mask', () => {
    const base = { kind: 'fill' as const, id: 'f', transform: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number], color: '#000', opacity: 1, mask: 'm', x: 0, y: 0, w: 10, h: 10, boil: { type: 'none' as const, strength: 0 } };
    expect(fillSpill(base)).toBe(1);
    expect(fillSpill({ ...base, effect: 'press', depth: 8 })).toBe(1);
    expect(fillSpill({ ...base, effect: 'raise', depth: 8 })).toBe(25);
    expect(fillSpill({ ...base, effect: 'torn', depth: 8, transform: [2, 0, 0, 2, 0, 0] })).toBe(49);
  });
});

describe('more mixed media', () => {
  test('offsetPolyline moves a straight line sideways by the offset', () => {
    expect(offsetPolyline([0, 0, 10, 0], 2)).toEqual([0, 2, 10, 2]);
  });
  test('polylineLength and pointAtDistance walk the line', () => {
    const pts = [0, 0, 10, 0, 10, 10];
    expect(polylineLength(pts)).toBe(20);
    expect(pointAtDistance(pts, 15)).toEqual([10, 5]);
    expect(pointAtDistance(pts, 99)).toEqual([10, 10]);
  });
  test('the lasso has all eight looks', () => {
    expect(FILL_EFFECTS).toEqual(['fill', 'raise', 'press', 'torn', 'cut', 'crumple', 'stamp', 'scribble']);
  });
  test('brushes that paint past their width say how far', () => {
    expect(strokeSpill('pen', 20, [0, 0, 5, 5])).toBe(0);
    expect(strokeSpill('charcoal', 20, [0, 0])).toBe(12);
    expect(strokeSpill('coffee', 20, [0, 0, 30, 40])).toBe(55); // drips reach 1.25 x radius 50, minus the half-size already counted, plus 2
    expect(strokeSpill('staple', 20, [0, 0])).toBe(20);
  });
  test('cut paper casts a shadow too', () => {
    const base = { kind: 'fill' as const, id: 'f', transform: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number], color: '#000', opacity: 1, mask: 'm', x: 0, y: 0, w: 10, h: 10, boil: { type: 'none' as const, strength: 0 } };
    expect(fillSpill({ ...base, effect: 'cut', depth: 8 })).toBe(25);
    expect(fillSpill({ ...base, effect: 'scribble', depth: 8 })).toBe(1);
  });
});
