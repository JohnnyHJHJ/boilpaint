import { describe, expect, test } from 'vitest';
import { BOIL_LABELS, BOIL_TYPES, boilFragment, effectPad } from '../../src/render/shaders';

describe('boil types', () => {
  test('every type has a label and its own shader define', () => {
    for (const t of BOIL_TYPES) {
      expect(BOIL_LABELS[t]).toBeTruthy();
      expect(boilFragment(t)).toContain(`#define T_${t.toUpperCase()} ${BOIL_TYPES.indexOf(t)}`);
    }
  });
  test('effect pad grows with strength and covers the classic 100', () => {
    expect(effectPad({ type: 'boil', strength: 300 })).toBeGreaterThan(effectPad({ type: 'boil', strength: 100 }));
    expect(effectPad({ type: 'glow', strength: 100 })).toBeGreaterThanOrEqual(18);
    expect(effectPad({ type: 'wiggle', strength: 300 })).toBeGreaterThan(60);
    expect(effectPad({ type: 'none', strength: 300 })).toBe(2);
    expect(effectPad({ type: 'boil', strength: 9999 })).toBe(effectPad({ type: 'boil', strength: 300 }));
  });
});

test('quad shader declares the scan uniforms', async () => {
  const { QUAD_FS } = await import('../../src/render/shaders');
  for (const u of ['uScanK', 'uSheet', 'uEdge', 'uSheetOn', 'uBed']) expect(QUAD_FS).toContain(`uniform`), expect(QUAD_FS).toContain(u);
});
