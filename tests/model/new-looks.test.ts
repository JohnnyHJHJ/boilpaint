import { expect, test } from 'vitest';
import { FILL_EFFECTS, LASSO_LABELS, fillSpill } from '../../src/model/mixed-media';
import { BRUSH_LABELS, MIXED_BRUSHES, DEFAULT_SETTINGS } from '../../src/ui/tools';

test('collage scraps are a lasso look with a shadow', () => {
  expect(FILL_EFFECTS).toContain('collage');
  expect(LASSO_LABELS.collage).toBe('Collage scrap');
  const I = [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number];
  expect(fillSpill({ id: 'c', kind: 'fill', color: '#000', opacity: 1, mask: 'm', x: 0, y: 0, w: 4, h: 4, boil: { type: 'none', strength: 0 }, transform: I, effect: 'collage', depth: 8 })).toBeGreaterThan(1);
});

test('masking tape and wet watercolor are mixed media brushes', () => {
  expect(MIXED_BRUSHES).toContain('masking');
  expect(MIXED_BRUSHES).toContain('bloom');
  expect(BRUSH_LABELS.masking).toBe('Masking tape');
  expect(BRUSH_LABELS.bloom).toBe('Wet watercolor');
  expect(DEFAULT_SETTINGS.masking.size).toBeGreaterThan(0);
});
