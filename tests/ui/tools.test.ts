import { describe, expect, test } from 'vitest';
import { hexToRgb, hsvToRgb, pushRecent, rgbToHex, rgbToHsv } from '../../src/ui/palette-panel';
import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings, rememberedBrush, settingsKeyFor, RepaintGate, sampleColor, sizeToSlider, sliderToSize } from '../../src/ui/tools';

const mem = (v: string | null) => ({ getItem: (k: string) => (k === SETTINGS_KEY ? v : null) });

describe('size slider', () => {
  test('ends map to 1 and 200', () => {
    expect(sliderToSize(0)).toBe(1);
    expect(sliderToSize(1000)).toBe(200);
  });
  test('small sizes get most of the travel', () => {
    expect(sliderToSize(250)).toBeLessThanOrEqual(14);
    expect(sliderToSize(500)).toBeLessThanOrEqual(51);
  });
  test('round-trips every size', () => {
    for (let s = 1; s <= 200; s++) expect(sliderToSize(sizeToSlider(s))).toBe(s);
  });
});

describe('brush settings', () => {
  test('defaults per brush', () => {
    const s = loadSettings(mem(null));
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s.marker).toEqual({ size: 24, opacity: 0.6, boil: { type: 'boil', strength: 30 }, pSize: 0, pOpacity: 0, merge: false });
    expect(s.pixel.boil).toEqual({ type: 'boil', strength: 40 });
    expect(s.spray.boil).toEqual({ type: 'sparkle', strength: 50 });
    expect(s.eraser.size).toBe(30);
  });
  test('saved values are clamped and bad ones fall back', () => {
    const s = loadSettings(mem(JSON.stringify({ pen: { size: 999, opacity: 0.5, boil: { type: 'glow', strength: 70 } }, pencil: { boil: { type: 'wobble' } } })));
    expect(s.pen).toEqual({ size: 200, opacity: 0.5, boil: { type: 'glow', strength: 70 }, pSize: 60, pOpacity: 0, merge: false });
    expect(s.pencil.boil).toEqual(DEFAULT_SETTINGS.pencil.boil);
  });
  test('strength goes up to 300 and new boil types load', () => {
    const s = loadSettings(mem(JSON.stringify({ pen: { boil: { type: 'wiggle', strength: 999 } }, pencil: { boil: { type: 'echo', strength: 250 } } })));
    expect(s.pen.boil).toEqual({ type: 'wiggle', strength: 300 });
    expect(s.pencil.boil).toEqual({ type: 'echo', strength: 250 });
  });
  test('pressure amounts load clamped, and default when missing', () => {
    const s = loadSettings(mem(JSON.stringify({ pen: { pSize: 150, pOpacity: -4 }, marker: { pSize: 33.4 } })));
    expect([s.pen.pSize, s.pen.pOpacity]).toEqual([100, 0]);
    expect(s.marker.pSize).toBe(33);
    expect(s.pencil.pSize).toBe(DEFAULT_SETTINGS.pencil.pSize);
  });
  test('corrupt storage gives defaults', () => {
    expect(loadSettings(mem('{nope'))).toEqual(DEFAULT_SETTINGS);
  });
});

describe('colors', () => {
  test('hex/rgb/hsv round-trip', () => {
    for (const hex of ['#ff0000', '#3a86e0', '#000000', '#ffffff', '#7340c0']) {
      const rgb = hexToRgb(hex);
      expect(rgbToHex(...rgb)).toBe(hex);
      expect(rgbToHex(...hsvToRgb(...rgbToHsv(...rgb)))).toBe(hex);
    }
  });
  test('recent list: newest first, unique, capped at 8', () => {
    let list: string[] = [];
    for (const c of ['#111111', '#222222', '#111111']) list = pushRecent(list, c);
    expect(list).toEqual(['#111111', '#222222']);
    for (let i = 0; i < 10; i++) list = pushRecent(list, '#00000' + i);
    expect(list).toHaveLength(8);
    expect(list[0]).toBe('#000009');
  });
});

describe('sampleColor', () => {
  test('keeps a visible color', () => expect(sampleColor('#d85a30', '#f7f3fb', '#3c2e5c')).toBe('#d85a30'));
  test('swaps white for ink on a light tile', () => expect(sampleColor('#ffffff', '#f7f3fb', '#3c2e5c')).toBe('#3c2e5c'));
  test('swaps a near-panel color', () => expect(sampleColor('#f2eef8', '#f7f3fb', '#3c2e5c')).toBe('#3c2e5c'));
  test('keeps yellow', () => expect(sampleColor('#ffd23f', '#f7f3fb', '#3c2e5c')).toBe('#ffd23f'));
});

describe('RepaintGate', () => {
  test('says repaint only when the key changes', () => {
    const g = new RepaintGate();
    expect(g.changed('a')).toBe(true);
    expect(g.changed('a')).toBe(false);
    expect(g.changed('b')).toBe(true);
  });
  test('reset forces the next repaint', () => {
    const g = new RepaintGate();
    g.changed('a');
    g.reset();
    expect(g.changed('a')).toBe(true);
  });
});

describe('piece 6 settings', () => {
  test('torn brushes exist, Merge starts off, torn two-tone has inside settings', () => {
    const s = loadSettings(mem(null));
    expect(s.torn.merge).toBe(false);
    expect(s.pen.merge).toBe(false);
    expect(s.torn2.inside).toEqual({ fill: 'color', opacity: 1, blend: 'normal' });
  });
  test('saved Merge and inside settings load; bad ones are repaired', () => {
    const s = loadSettings(mem(JSON.stringify({
      pen: { merge: true },
      torn2: { merge: 'yes', inside: { fill: 'kraft', opacity: 7, blend: 'multiply' } },
      torn: { inside: { fill: 'bogus', opacity: 0.5, blend: 'nope' } },
    })));
    expect(s.pen.merge).toBe(true);
    expect(s.torn2.merge).toBe(false);
    expect(s.torn2.inside).toEqual({ fill: 'kraft', opacity: 1, blend: 'multiply' });
    expect(s.torn.inside).toBeUndefined();
  });
});

describe('brush groups in the sidebar', () => {
  test('a remembered brush is kept only if it belongs to that group', () => {
    expect(rememberedBrush('crayon', 'drawing')).toBe('crayon');
    expect(rememberedBrush('watercolor', 'drawing')).toBe('pen');
    expect(rememberedBrush('watercolor', 'mixed')).toBe('watercolor');
    expect(rememberedBrush(42, 'mixed')).toBe('halftone');
  });
});

describe('which settings a tool uses', () => {
  test('fills and lassos have their own boil; torn lasso looks use the torn brushes; shapes borrow the brush', () => {
    expect(settingsKeyFor('fill', 'pen', 'fill')).toBe('fill');
    expect(settingsKeyFor('lasso', 'pen', 'raise')).toBe('fill');
    expect(settingsKeyFor('lasso', 'pen', 'tornline')).toBe('torn');
    expect(settingsKeyFor('lasso', 'pen', 'torntwo')).toBe('torn2');
    expect(settingsKeyFor('shape', 'crayon', 'fill')).toBe('crayon');
    expect(settingsKeyFor('marker', 'marker', 'fill')).toBe('marker');
    expect(settingsKeyFor('eraser', 'pen', 'fill')).toBe('eraser');
    expect(settingsKeyFor('select', 'pen', 'fill')).toBeNull();
  });
  test('fills start with a boil strong enough to see on a big shape, and old saves get it too', () => {
    expect(DEFAULT_SETTINGS.fill.boil.strength).toBeGreaterThanOrEqual(120);
    const s = loadSettings({ getItem: () => JSON.stringify({ pen: { size: 9 } }) });
    expect(s.fill.boil).toEqual(DEFAULT_SETTINGS.fill.boil);
  });
});
