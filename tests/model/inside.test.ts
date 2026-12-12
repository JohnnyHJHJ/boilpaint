import { describe, expect, test } from 'vitest';
import { insideOf } from '../../src/model/merge';
import type { StrokeItem } from '../../src/model/types';

const stroke = (extra: Partial<StrokeItem> = {}): StrokeItem => ({
  kind: 'stroke', id: 's', transform: [1, 0, 0, 1, 0, 0], brush: 'torn2', color: '#ff0000', size: 20, opacity: 1,
  points: [0, 0, 10, 0], boil: { type: 'boil', strength: 30 }, seed: 1, ...extra,
});

describe('insideOf', () => {
  test('defaults: second color white, Normal, full opacity', () => {
    expect(insideOf(stroke())).toEqual({ color: '#ffffff', fill: 'color', opacity: 1, blend: 'normal' });
  });
  test('reads valid values and repairs bad ones from old or hand-edited files', () => {
    expect(insideOf(stroke({ color2: '#123456', inside: { fill: 'rice', opacity: 0.4, blend: 'screen' } })))
      .toEqual({ color: '#123456', fill: 'rice', opacity: 0.4, blend: 'screen' });
    expect(insideOf(stroke({ color2: 'red', inside: { fill: 'x', opacity: 9, blend: 'y' } as never })))
      .toEqual({ color: '#ffffff', fill: 'color', opacity: 1, blend: 'normal' });
  });
});
