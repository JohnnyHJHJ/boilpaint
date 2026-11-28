import { describe, expect, test } from 'vitest';
import {
  addDrawingLayer, addImageLayer, appendItem, createProject, duplicateLayer, getLayer, mergeDown, mergeDownBlocker,
  imageLayerFor, moveLayer, newId, removeItems, removeLayer, updateItems, updateLayer,
} from '../../src/model/project';
import { DEFAULT_TIMING } from '../../src/model/timing';
import { IDENTITY, type DrawingLayer, type StrokeItem } from '../../src/model/types';

const st = (id: string): StrokeItem => ({ id, transform: IDENTITY, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points: [0, 0], boil: { type: 'boil', strength: 50 }, seed: 1 });
const base = () => createProject({ name: 'T', width: 100, height: 80, background: '#fff' });
const dl = (p: ReturnType<typeof base>, id: string) => getLayer(p, id) as DrawingLayer;
const img = { name: 'i', visible: true, opacity: 1, asset: 'a1', w: 5, h: 5, transform: IDENTITY, boil: { type: 'none' as const, strength: 0 }, posterize: 0 };

describe('createProject', () => {
  test('one drawing layer, defaults', () => {
    const p = base();
    expect(p.layers).toHaveLength(1);
    const l = p.layers[0] as DrawingLayer;
    expect(l).toMatchObject({ kind: 'drawing', name: 'Layer 1', visible: true, opacity: 1, items: [] });
    expect(p.activeLayerId).toBe(l.id);
    expect(p.timing).toEqual(DEFAULT_TIMING);
    expect(p).toMatchObject({ name: 'T', width: 100, height: 80, background: '#fff' });
    expect(p.createdAt).toBe(p.updatedAt);
  });
  test('newId is unique', () => expect(newId()).not.toBe(newId()));
});

describe('layers', () => {
  test('addDrawingLayer inserts above active, names it, activates it', () => {
    const p0 = base();
    const p1 = addDrawingLayer(p0);
    const p2 = addDrawingLayer(p1, p0.layers[0].id);
    expect(p2.layers).toHaveLength(3);
    expect(p2.layers[1].id).toBe(p2.activeLayerId);
    expect(p2.layers[1].name).toBe('Layer 3');
    expect(p2.layers[0]).toBe(p0.layers[0]);
    expect(p0.layers).toHaveLength(1);
  });
  test('addImageLayer adds on top and activates', () => {
    const p = addImageLayer(base(), img);
    expect(p.layers[1]).toMatchObject({ kind: 'image', asset: 'a1' });
    expect(p.activeLayerId).toBe(p.layers[1].id);
    expect(p.layers[1].id).toBeTruthy();
  });
  test('removeLayer keeps at least one layer', () => {
    const p = base();
    expect(removeLayer(p, p.layers[0].id)).toBe(p);
  });
  test('removeLayer moves active to the layer that took its place', () => {
    let p = addDrawingLayer(addDrawingLayer(base()));
    const [a, b, c] = p.layers.map((l) => l.id);
    p = { ...p, activeLayerId: b };
    const r = removeLayer(p, b);
    expect(r.layers.map((l) => l.id)).toEqual([a, c]);
    expect(r.activeLayerId).toBe(a);
  });
  test('removeLayer active choice: below, else new top', () => {
    const p = addDrawingLayer(addDrawingLayer(base()));
    const [a, b, c] = p.layers.map((l) => l.id);
    expect(removeLayer({ ...p, activeLayerId: c }, c).activeLayerId).toBe(b);
    expect(removeLayer({ ...p, activeLayerId: a }, a).activeLayerId).toBe(b);
  });
  test('removeLayer keeps active when removing another', () => {
    const p = addDrawingLayer(base());
    const r = removeLayer(p, p.layers[0].id);
    expect(r.activeLayerId).toBe(p.activeLayerId);
  });
  test('moveLayer reorders', () => {
    const p = addDrawingLayer(addDrawingLayer(base()));
    const [a, b, c] = p.layers.map((l) => l.id);
    expect(moveLayer(p, a, 2).layers.map((l) => l.id)).toEqual([b, c, a]);
    expect(moveLayer(p, c, 0).layers.map((l) => l.id)).toEqual([c, a, b]);
  });
  test('duplicateLayer copies above with new id and name', () => {
    let p = base();
    const id = p.layers[0].id;
    p = appendItem(p, id, st('x'));
    const d = duplicateLayer(p, id);
    expect(d.layers).toHaveLength(2);
    expect(d.layers[1].id).not.toBe(id);
    expect(d.layers[1].name).toBe('Layer 1 copy');
    expect((d.layers[1] as DrawingLayer).items).toEqual(dl(p, id).items);
    expect(d.activeLayerId).toBe(d.layers[1].id);
  });
  test('mergeDown concatenates items below-first', () => {
    let p = addDrawingLayer(base());
    const [a, b] = p.layers.map((l) => l.id);
    p = appendItem(appendItem(p, a, st('1')), b, st('2'));
    const m = mergeDown(p, b);
    expect(m.layers).toHaveLength(1);
    expect(m.layers[0].id).toBe(a);
    expect((m.layers[0] as DrawingLayer).items.map((i) => i.id)).toEqual(['1', '2']);
    expect(m.activeLayerId).toBe(a);
  });
  test('mergeDown is a no-op for the bottom layer or image layers', () => {
    const p = addImageLayer(base(), img);
    expect(mergeDown(p, p.layers[0].id)).toBe(p);
    expect(mergeDown(p, p.layers[1].id)).toBe(p);
  });
  describe('mergeDown that would change the picture is a no-op', () => {
    const two = () => {
      let p = addDrawingLayer(base());
      const [a, b] = p.layers.map((l) => l.id);
      p = appendItem(appendItem(p, a, st('1')), b, st('2'));
      return { p, a, b };
    };
    const erase = { id: 'e', kind: 'erase' as const, size: 8, points: [0, 0, 5, 5], transform: IDENTITY };
    test('upper layer hidden', () => {
      const { p, b } = two();
      const q = updateLayer(p, b, { visible: false });
      expect(mergeDownBlocker(q, b)).toMatch(/hidden/);
      expect(mergeDown(q, b)).toBe(q);
    });
    test('upper layer see-through', () => {
      const { p, b } = two();
      const q = updateLayer(p, b, { opacity: 0.5 });
      expect(mergeDownBlocker(q, b)).toMatch(/see-through/);
      expect(mergeDown(q, b)).toBe(q);
    });
    test('upper layer has erase items', () => {
      const { p, b } = two();
      const q = appendItem(p, b, erase);
      expect(mergeDownBlocker(q, b)).toMatch(/erased/);
      expect(mergeDown(q, b)).toBe(q);
    });
    test('lower layer see-through', () => {
      const { p, a, b } = two();
      const q = updateLayer(p, a, { opacity: 0.99 });
      expect(mergeDownBlocker(q, b)).toMatch(/see-through/);
      expect(mergeDown(q, b)).toBe(q);
    });
    test('lower layer hidden', () => {
      const { p, a, b } = two();
      const q = updateLayer(p, a, { visible: false });
      expect(mergeDownBlocker(q, b)).toMatch(/hidden/);
      expect(mergeDown(q, b)).toBe(q);
    });
    test('erase items on the lower layer are fine (they only cut what is below them)', () => {
      const { p, a, b } = two();
      const q = appendItem(p, a, erase);
      expect(mergeDownBlocker(q, b)).toBeNull();
      expect((mergeDown(q, b).layers[0] as DrawingLayer).items.map((i) => i.id)).toEqual(['1', 'e', '2']);
    });
  });
  test('updateLayer patches', () => {
    const p = base();
    const u = updateLayer(p, p.layers[0].id, { name: 'X', visible: false });
    expect(u.layers[0]).toMatchObject({ name: 'X', visible: false, kind: 'drawing' });
  });
});

describe('items', () => {
  test('appendItem leaves other layers referentially equal', () => {
    const p = addDrawingLayer(base());
    const [a, b] = p.layers.map((l) => l.id);
    const q = appendItem(p, b, st('1'));
    expect(q.layers[0]).toBe(p.layers[0]);
    expect(q.layers[1]).not.toBe(p.layers[1]);
    expect(dl(q, b).items).toHaveLength(1);
    expect(dl(p, b).items).toHaveLength(0);
    expect(getLayer(q, a)).toBe(p.layers[0]);
  });
  test('updateItems and removeItems', () => {
    let p = base();
    const id = p.layers[0].id;
    p = appendItem(appendItem(p, id, st('1')), id, st('2'));
    const u = updateItems(p, id, ['2'], (it) => ({ ...it, transform: [2, 0, 0, 2, 0, 0] }));
    const items = dl(u, id).items;
    expect(items[0]).toBe(dl(p, id).items[0]);
    expect(items[1].transform).toEqual([2, 0, 0, 2, 0, 0]);
    expect(dl(p, id).items[1].transform).toEqual(IDENTITY);
    expect(dl(removeItems(p, id, ['1']), id).items.map((i) => i.id)).toEqual(['2']);
  });
  test('item ops on an image layer are no-ops', () => {
    const p = addImageLayer(base(), img);
    expect(appendItem(p, p.layers[1].id, st('1'))).toBe(p);
  });
  test('content ops bump updatedAt', () => {
    const p = { ...base(), updatedAt: 0 };
    expect(appendItem(p, p.layers[0].id, st('1')).updatedAt).toBeGreaterThan(0);
  });

  test('imported 4000x3000 into 1080x1920 project is 1080x810 and centered', () => {
    const p = createProject({ name: 'T', width: 1080, height: 1920, background: '#fff' });
    const l = imageLayerFor(p, 4000, 3000, 'asset1');
    expect([l.w, l.h]).toEqual([1080, 810]);
    expect(l.transform).toEqual([1, 0, 0, 1, 0, (1920 - 810) / 2]);
    expect(l).toMatchObject({ asset: 'asset1', name: 'Image 1', visible: true, opacity: 1, posterize: 0, boil: { type: 'boil', strength: 50 } });
  });
  test('addImageLayer goes above the active layer', () => {
    const p0 = addDrawingLayer(base());
    const lower = { ...p0, activeLayerId: p0.layers[0].id };
    const p = addImageLayer(lower, img);
    expect(p.layers[1].kind).toBe('image');
    expect(p.layers).toHaveLength(3);
    expect(p.activeLayerId).toBe(p.layers[1].id);
  });
});
