import { describe, expect, test } from 'vitest';
import { GestureTracker } from '../../src/input/gestures';

type D = { dx: number; dy: number; scale: number; cx: number; cy: number };
function make() {
  const g = new GestureTracker();
  const out: D[] = [];
  g.onTransform = (d) => out.push(d);
  return { g, out };
}

describe('GestureTracker taps', () => {
  test('two-finger quick tap → undo', () => {
    const { g } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 20);
    expect(g.up(1, 100)).toBeNull();
    expect(g.up(2, 120)).toBe('undo');
  });
  test('three-finger tap → redo', () => {
    const { g } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 10); g.down(3, 300, 100, 20);
    expect(g.up(1, 80)).toBeNull();
    expect(g.up(2, 90)).toBeNull();
    expect(g.up(3, 100)).toBe('redo');
  });
  test('two fingers that moved 20px is not a tap', () => {
    const { g } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 0);
    g.move(1, 120, 100, 50);
    expect(g.up(1, 100)).toBeNull();
    expect(g.up(2, 110)).toBeNull();
  });
  test('small jitter (< 10px) still counts as a tap', () => {
    const { g } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 0);
    g.move(1, 104, 103, 30);
    g.up(1, 100);
    expect(g.up(2, 110)).toBe('undo');
  });
  test('slow tap (300ms) is not undo', () => {
    const { g } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 10);
    g.up(1, 150);
    expect(g.up(2, 300)).toBeNull();
  });
  test('single finger tap does nothing', () => {
    const { g } = make();
    g.down(1, 100, 100, 0);
    expect(g.up(1, 50)).toBeNull();
  });
  test('third finger joining after a pinch moved is not a redo', () => {
    const { g } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 0);
    g.move(2, 260, 100, 30);
    g.down(3, 300, 300, 40);
    g.up(1, 60); g.up(2, 70);
    expect(g.up(3, 80)).toBeNull();
  });
  test('cancel() prevents a tap and clears state', () => {
    const { g } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 0);
    g.cancel();
    expect(g.up(1, 50)).toBeNull();
    expect(g.up(2, 60)).toBeNull();
    g.down(3, 0, 0, 1000); g.down(4, 50, 0, 1000);
    g.up(3, 1050);
    expect(g.up(4, 1060)).toBe('undo');
  });
});

describe('GestureTracker transforms', () => {
  test('one finger drag pans with scale 1', () => {
    const { g, out } = make();
    g.down(1, 100, 100, 0);
    g.move(1, 150, 120, 20);
    g.move(1, 170, 130, 40);
    const sum = out.reduce((a, d) => ({ dx: a.dx + d.dx, dy: a.dy + d.dy }), { dx: 0, dy: 0 });
    expect(sum).toEqual({ dx: 70, dy: 30 });
    expect(out.every((d) => d.scale === 1)).toBe(true);
    expect(out[out.length - 1]).toMatchObject({ cx: 170, cy: 130 });
  });
  test('tiny movement emits nothing until it exceeds the tap slop', () => {
    const { g, out } = make();
    g.down(1, 100, 100, 0);
    g.move(1, 105, 100, 10);
    expect(out).toHaveLength(0);
  });
  test('pinch reports scale ≈ 2 when distance doubles', () => {
    const { g, out } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 0);
    g.move(2, 300, 100, 30); // dist 100 -> 200, centroid 150 -> 200
    const total = out.reduce((s, d) => s * d.scale, 1);
    expect(total).toBeCloseTo(2, 6);
    const last = out[out.length - 1];
    expect(last.cx).toBeCloseTo(200, 6);
    expect(last.cy).toBeCloseTo(100, 6);
    expect(out.reduce((s, d) => s + d.dx, 0)).toBeCloseTo(50, 6);
  });
  test('two-finger pan moves the centroid with scale 1', () => {
    const { g, out } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 0);
    g.move(1, 100, 160, 20);
    g.move(2, 200, 160, 20);
    expect(out.reduce((s, d) => s * d.scale, 1)).toBeCloseTo(1, 6);
    expect(out.reduce((s, d) => s + d.dy, 0)).toBeCloseTo(60, 6);
  });
  test('lifting one finger of a pinch does not jump', () => {
    const { g, out } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 0);
    g.move(2, 300, 100, 30);
    g.up(1, 60);
    const n = out.length;
    g.move(2, 310, 100, 80);
    expect(out.length).toBe(n + 1);
    expect(out[n]).toMatchObject({ dx: 10, dy: 0, scale: 1 });
  });
});

describe('GestureTracker taps after pen activity', () => {
  test('a two-finger tap within 1 s of pen activity does not undo', () => {
    const { g } = make();
    g.notePen(1000);
    g.down(1, 100, 100, 1500); g.down(2, 200, 100, 1510);
    g.up(1, 1600);
    expect(g.up(2, 1620)).toBeNull();
  });
  test('a tap 1 s or more after the pen undoes again', () => {
    const { g } = make();
    g.notePen(1000);
    g.down(1, 100, 100, 2000); g.down(2, 200, 100, 2010);
    g.up(1, 2100);
    expect(g.up(2, 2110)).toBe('undo');
  });
  test('pen activity during the tap also suppresses it', () => {
    const { g } = make();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 10); g.down(3, 300, 100, 20);
    g.notePen(50);
    g.up(1, 80); g.up(2, 90);
    expect(g.up(3, 100)).toBeNull();
  });
});

describe('GestureTracker three-finger slide', () => {
  function sized() {
    const { g, out } = make();
    const sizes: number[] = [];
    let ends = 0;
    g.onSize = (dy) => sizes.push(dy);
    g.onSizeEnd = () => { ends++; };
    return { g, out, sizes, ends: () => ends };
  }
  test('three fingers sliding up report negative dy and never pan or zoom', () => {
    const { g, out, sizes, ends } = sized();
    g.down(1, 100, 300, 0); g.down(2, 200, 300, 0); g.down(3, 300, 300, 0);
    for (const id of [1, 2, 3]) g.move(id, id * 100, 270, 50);
    expect(out).toHaveLength(0);
    expect(sizes.reduce((a, b) => a + b, 0)).toBeCloseTo(-30);
    g.up(1, 400); g.up(2, 400);
    expect(g.up(3, 400)).toBeNull(); // not a redo tap
    expect(ends()).toBe(1);
  });
  test('a third finger joining a pan switches to sizing for the rest of the gesture', () => {
    const { g, out, sizes } = sized();
    g.down(1, 100, 300, 0); g.down(2, 200, 300, 0);
    g.move(1, 100, 330, 20); g.move(2, 200, 330, 20);
    const pans = out.length;
    expect(pans).toBeGreaterThan(0);
    g.down(3, 300, 330, 40);
    g.move(3, 300, 360, 60);
    expect(out.length).toBe(pans);
    expect(sizes.reduce((a, b) => a + b, 0)).toBeCloseTo(10); // centroid of three moved 30/3
  });
  test('three-finger tap without moving is still redo, with no size change', () => {
    const { g, sizes } = sized();
    g.down(1, 100, 100, 0); g.down(2, 200, 100, 10); g.down(3, 300, 100, 20);
    g.move(2, 203, 102, 40);
    g.up(1, 80); g.up(2, 90);
    expect(g.up(3, 100)).toBe('redo');
    expect(sizes).toHaveLength(0);
  });
});

describe('GestureTracker four-finger tap', () => {
  test('four-finger tap → focus', () => {
    const { g } = make();
    for (const id of [1, 2, 3, 4]) g.down(id, id * 100, 100, id * 5);
    for (const id of [1, 2, 3]) expect(g.up(id, 90)).toBeNull();
    expect(g.up(4, 100)).toBe('focus');
  });
});
