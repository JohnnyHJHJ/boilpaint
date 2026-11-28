import { describe, expect, test } from 'vitest';
import { canvasToScreen, fitView, screenToCanvas, zoomAround, type View } from '../../src/render/view';

describe('view', () => {
  test('fitView centers a 1080x1920 canvas in a 1600x1000 screen', () => {
    const v = fitView(1080, 1920, 1600, 1000);
    expect(v.rotation).toBe(0);
    expect(v.scale).toBeCloseTo(920 / 1920, 9);
    const [x0, y0] = canvasToScreen(v, 0, 0);
    const [x1, y1] = canvasToScreen(v, 1080, 1920);
    expect(y0).toBeCloseTo(40, 6);
    expect(y1).toBeCloseTo(960, 6);
    expect((x0 + x1) / 2).toBeCloseTo(800, 6);
    expect(x1 - x0).toBeCloseTo(1080 * (920 / 1920), 6);
  });

  test('fitView respects a custom margin and a wide canvas', () => {
    const v = fitView(2000, 1000, 1000, 1000, 0);
    expect(v.scale).toBeCloseTo(0.5, 9);
    expect(canvasToScreen(v, 0, 0)).toEqual([0, 250]);
  });

  test('screenToCanvas inverts canvasToScreen', () => {
    const v: View = { scale: 1.7, tx: 123.4, ty: -56.7, rotation: 0.6 };
    for (const [x, y] of [[0, 0], [100, 250], [-30, 999.5]]) {
      const [sx, sy] = canvasToScreen(v, x, y);
      const [cx, cy] = screenToCanvas(v, sx, sy);
      expect(cx).toBeCloseTo(x, 9);
      expect(cy).toBeCloseTo(y, 9);
    }
  });

  test('canvasToScreen applies rotation', () => {
    const v: View = { scale: 2, tx: 10, ty: 20, rotation: Math.PI / 2 };
    const [x, y] = canvasToScreen(v, 1, 0);
    expect(x).toBeCloseTo(10, 9);
    expect(y).toBeCloseTo(22, 9);
  });

  test('zoomAround keeps the focus point fixed', () => {
    const v: View = { scale: 0.8, tx: 50, ty: 70, rotation: 0.3 };
    const before = screenToCanvas(v, 400, 300);
    const z = zoomAround(v, 2.5, 400, 300);
    expect(z.scale).toBeCloseTo(2, 9);
    expect(z.rotation).toBe(0.3);
    const after = screenToCanvas(z, 400, 300);
    expect(after[0]).toBeCloseTo(before[0], 9);
    expect(after[1]).toBeCloseTo(before[1], 9);
  });

  test('zoom clamps to 0.1..8', () => {
    const v: View = { scale: 1, tx: 0, ty: 0, rotation: 0 };
    expect(zoomAround(v, 100, 10, 10).scale).toBe(8);
    expect(zoomAround(v, 0.001, 10, 10).scale).toBe(0.1);
    // Clamped zoom still keeps the focus fixed.
    const z = zoomAround(v, 100, 10, 10);
    expect(screenToCanvas(z, 10, 10)[0]).toBeCloseTo(10, 9);
  });
});
