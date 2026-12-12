import { describe, expect, test } from 'vitest';
import { loadSavedBrushes, nextBrushName, SAVED_BRUSHES_KEY, saveSavedBrushes, type SavedBrush } from '../../src/ui/saved-brushes';
import { DEFAULT_SETTINGS } from '../../src/ui/tools';

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };

describe('saved brushes', () => {
  test('names count up per brush', () => {
    const list: SavedBrush[] = [{ id: 'a', name: 'Pen 2', brush: 'pen', settings: { ...DEFAULT_SETTINGS.pen } }];
    expect(nextBrushName([], 'pen')).toBe('Pen 2');
    expect(nextBrushName(list, 'pen')).toBe('Pen 3');
    expect(nextBrushName(list, 'torn2')).toBe('Torn two-tone 2');
  });
  test('round trip, and broken entries are dropped or repaired', () => {
    const s = mem();
    const good: SavedBrush = { id: 'a', name: 'Fat pen', brush: 'pen', settings: { ...DEFAULT_SETTINGS.pen, size: 60 } };
    saveSavedBrushes([good], s);
    expect(loadSavedBrushes(s)).toEqual([good]);
    s.setItem(SAVED_BRUSHES_KEY, JSON.stringify([good, { id: 'b', name: 'x', brush: 'nope' }, { id: 'c', name: '', brush: 'marker', settings: { size: 9999, boil: 'bad' } }, 7]));
    const got = loadSavedBrushes(s);
    expect(got.map((b) => b.id)).toEqual(['a', 'c']);
    expect(got[1].name).toBe('Marker');
    expect(got[1].settings.size).toBe(200);
    expect(got[1].settings.boil).toEqual(DEFAULT_SETTINGS.marker.boil);
  });
  test('nothing saved, or unreadable, is an empty list', () => {
    const s = mem();
    expect(loadSavedBrushes(s)).toEqual([]);
    s.setItem(SAVED_BRUSHES_KEY, '{oops');
    expect(loadSavedBrushes(s)).toEqual([]);
  });
});
