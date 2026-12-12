import { describe, expect, test } from 'vitest';
import { SCHEMES, SCHEME_IDS, THEME_KEY, applyScheme, contrast, cssVar, loadScheme, saveScheme, schemeVars } from '../../src/ui/theme';

const get = (v: string | null) => ({ getItem: (k: string) => (k === THEME_KEY ? v : null) });
const VARS = ['--bp-bg', '--bp-dot', '--bp-panel', '--bp-line', '--bp-line2', '--bp-ink', '--bp-soft', '--bp-accent', '--bp-accent-soft', '--bp-on-accent'];

describe('loadScheme', () => {
  test('loads plum when nothing saved', () => expect(loadScheme(get(null))).toBe('plum'));
  test('loads a saved scheme', () => expect(loadScheme(get('sky'))).toBe('sky'));
  test('bad values fall back', () => {
    for (const v of ['green', '', '{"x":1}']) expect(loadScheme(get(v))).toBe('plum');
    expect(loadScheme({ getItem: () => { throw new Error('blocked'); } })).toBe('plum');
    expect(loadScheme(null)).toBe('plum');
  });
});

describe('saveScheme', () => {
  test('writes the key', () => {
    const calls: Array<[string, string]> = [];
    saveScheme('rose', { setItem: (k, v) => { calls.push([k, v]); } });
    expect(calls).toEqual([[THEME_KEY, 'rose']]);
  });
  test('a throwing storage does not throw', () => {
    expect(() => saveScheme('rose', { setItem: () => { throw new Error('quota'); } })).not.toThrow();
  });
});

describe('scheme variables', () => {
  test('schemeVars covers every variable', () => {
    for (const id of SCHEME_IDS) {
      const v = schemeVars(id);
      expect(Object.keys(v).sort()).toEqual([...VARS].sort());
      expect(v['--bp-soft']).toBe(SCHEMES[id].mute);
    }
  });
  test('applyScheme sets each variable', () => {
    const set: Record<string, string> = {};
    applyScheme({ style: { setProperty: (k, v) => { set[k] = v; } } }, 'apricot');
    expect(set).toEqual(schemeVars('apricot'));
  });
});

describe('contrast', () => {
  test('black on white is 21', () => expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 2));
  test('a color on itself is 1', () => expect(contrast('#777777', '#777777')).toBe(1));
  test('every scheme is readable', () => {
    for (const id of SCHEME_IDS) {
      const s = SCHEMES[id];
      expect(contrast(s.ink, s.panel), `${id} ink/panel`).toBeGreaterThanOrEqual(7);
      expect(contrast(s.ink, s.bg), `${id} ink/bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.mute, s.panel), `${id} mute/panel`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.line2, s.panel), `${id} line2/panel`).toBeGreaterThanOrEqual(3);
      expect(contrast('#ffffff', s.accent), `${id} white/accent`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.ink, s.accentSoft), `${id} ink/accentSoft`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.mute, s.bg), `${id} mute/bg`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('cssVar', () => {
  test('returns the fallback without a page', () => expect(cssVar('--bp-accent', '#8a6cc4')).toBe('#8a6cc4'));
});
