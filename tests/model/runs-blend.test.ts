import { describe, expect, test } from 'vitest';
import { splitRuns, type PartOp } from '../../src/model/runs';
import { bakeCap, planBake } from '../../src/render/bake';
import type { StrokeItem } from '../../src/model/types';

const I = [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number];
const boil = { type: 'boil' as const, strength: 30 };
const s = (id: string, x: number, extra: Partial<StrokeItem> = {}): StrokeItem => ({
  kind: 'stroke', id, transform: I, brush: 'pen', color: '#000000', size: 20, opacity: 1, points: [x, 0, x + 30, 0], boil, seed: 1, ...extra,
});
const two = (id: string, x: number, blend: 'normal' | 'multiply', merge?: true) =>
  s(id, x, { brush: 'torn2', color2: '#ffff00', inside: { fill: 'color', opacity: 1, blend }, merge });

describe('blend runs', () => {
  test('a torn two-tone stroke with Normal inside stays one op in its run', () => {
    const runs = splitRuns([s('a', 0), two('t', 0, 'normal'), s('b', 0)]);
    expect(runs.length).toBe(1);
    expect(runs[0].ops.map((o) => o.id)).toEqual(['a', 't', 'b']);
  });
  test('with Multiply its middle gets a run of its own, under its edge, same boil and id', () => {
    const runs = splitRuns([s('a', 0), two('t', 0, 'multiply'), s('b', 0)]);
    expect(runs.map((r) => r.blend ?? 'normal')).toEqual(['normal', 'multiply', 'normal']);
    expect(runs.map((r) => r.ops.map((o) => (o.kind === 'part' ? `${o.part}:${o.id}` : o.id)))).toEqual([['a'], ['inside:t'], ['edge:t', 'b']]);
    expect(runs[1].boil).toEqual(boil);
  });
  test('part ops are the same objects every time (rasters stay cached)', () => {
    const items = [two('t', 0, 'multiply')];
    const a = splitRuns(items), b = splitRuns([...items]);
    expect(b[0].ops[0]).toBe(a[0].ops[0] as PartOp);
    expect(b[1].ops[0]).toBe(a[1].ops[0]);
  });
  test('merged two-tone strokes split as one shape', () => {
    const runs = splitRuns([two('t', 0, 'multiply', true), two('u', 10, 'multiply', true)]);
    expect(runs.length).toBe(2);
    const inside = runs[0].ops[0] as PartOp;
    expect(inside.of.kind).toBe('merge');
  });
  test('bakes never reach a blend run', () => {
    expect(planBake(null, Array.from({ length: 20 }, (_, i) => `k${i}`), 4, 8, 5).count).toBe(5);
    expect(planBake(null, Array.from({ length: 20 }, (_, i) => `k${i}`), 4, 8, 0).count).toBe(0);
  });
});

describe('bake cap with blend runs', () => {
  test('blend runs stay live while few, and bake (blending within the layer) once too many pile up', () => {
    expect(bakeCap(20, -1)).toBe(Infinity);
    expect(bakeCap(20, 15)).toBe(15); // 5 live runs from the first blend up: under 2 budgets
    expect(bakeCap(40, 15)).toBe(Infinity); // 25 above it: memory wins, bake as usual
  });
});
