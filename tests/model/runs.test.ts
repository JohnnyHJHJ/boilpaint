import { describe, expect, test } from 'vitest';
import { boilKey, splitRuns } from '../../src/model/runs';
import { IDENTITY, type BoilSetting, type EraseItem, type Item, type StrokeItem } from '../../src/model/types';

const s = (id: string, boil: BoilSetting): StrokeItem => ({ id, transform: IDENTITY, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points: [0, 0, 1, 1], boil, seed: 1 });
const e = (id: string): EraseItem => ({ id, transform: IDENTITY, kind: 'erase', size: 8, points: [0, 0, 1, 1] });
const b: BoilSetting = { type: 'boil', strength: 50 };
const g: BoilSetting = { type: 'glow', strength: 50 };
const ids = (items: Item[]) => splitRuns(items).map((r) => r.ops.map((o) => o.id));

describe('splitRuns', () => {
  test('A(boil) B(boil) is one run', () => expect(ids([s('A', b), s('B', b)])).toEqual([['A', 'B']]));
  test('order holds across effects', () => expect(ids([s('A', b), s('B', g), s('C', b)])).toEqual([['A'], ['B'], ['C']]));
  test('eraser cuts every run beneath it', () => expect(ids([s('A', b), s('B', g), e('E'), s('C', b)])).toEqual([['A', 'E'], ['B', 'E'], ['C']]));
  test('eraser does not split a run', () => expect(ids([s('A', b), e('E'), s('B', b)])).toEqual([['A', 'E', 'B']]));
  test('different strength = different run', () => expect(splitRuns([s('A', b), s('B', { type: 'boil', strength: 51 })])).toHaveLength(2));
  test('leading eraser belongs to no run', () => expect(ids([e('E'), s('A', b)])).toEqual([['A']]));
  test('run carries key and boil', () => {
    const [r] = splitRuns([s('A', b)]);
    expect(r.key).toBe(boilKey(b));
    expect(r.boil).toEqual(b);
  });
  test('empty and erase-only give no runs', () => {
    expect(splitRuns([])).toEqual([]);
    expect(splitRuns([e('E')])).toEqual([]);
  });
});
