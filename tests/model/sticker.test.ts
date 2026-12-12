import { describe, expect, test } from 'vitest';
import { createProject, addImageLayer } from '../../src/model/project';
import { canPlaceSticker, renderedPieces, makeSticker, placeSticker, stickerFrame, expandStickers, refreshSticker, stickerAssets, STICKER_FIT } from '../../src/model/sticker';
import { referencedAssets } from '../../src/model/assets';
import { sanitizeProject } from '../../src/storage/file';
import type { DrawingLayer, Item, Project, StickerLayer } from '../../src/model/types';

const I = [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number];
const stroke = (id: string): Item => ({ id, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points: [0, 0, 10, 10], boil: { type: 'boil', strength: 50 }, seed: 1, transform: I });
const fill = (id: string, mask: string): Item => ({ id, kind: 'fill', color: '#f00', opacity: 1, mask, x: 0, y: 0, w: 4, h: 4, boil: { type: 'none', strength: 0 }, transform: I });

function source(): Project {
  let p = createProject({ name: 'Cat', width: 200, height: 100, background: '#fff' });
  const d = p.layers[0] as DrawingLayer;
  p = { ...p, layers: [{ ...d, items: [stroke('a'), fill('f', 'mask1')] }] };
  p = addImageLayer(p, { name: 'Pic', visible: true, opacity: 1, asset: 'pic1', w: 50, h: 50, transform: I, boil: { type: 'none', strength: 0 }, posterize: 0 });
  p = { ...p, layers: [...p.layers, { kind: 'video', id: 'v', name: 'V', visible: true, opacity: 1, asset: 'v0', frames: ['v0'], w: 10, h: 10, transform: I, boil: { type: 'none', strength: 0 }, posterize: 0 }] };
  p = { ...p, layers: [...p.layers, { ...d, id: 'hidden', visible: false, items: [stroke('h')] }] };
  return p;
}
function animated(): Project {
  const p = createProject({ name: 'Walk', width: 100, height: 100, background: '#fff' });
  const d = p.layers[0] as DrawingLayer;
  return { ...p, anim: { count: 3, fps: 6, onion: false }, layers: [{ ...d, items: [], frames: [[stroke('f0')], [stroke('f1')], [stroke('f2')]] }] };
}

describe('stickers', () => {
  test('a sticker keeps visible strokes and pictures, leaves out video and hidden layers and the paper', () => {
    const s = makeSticker(source(), 's1', 1)!;
    expect(s.name).toBe('Cat');
    expect([s.width, s.height]).toEqual([200, 100]);
    expect(s.layers.map((l) => l.kind)).toEqual(['drawing', 'image']);
    expect(s.count).toBe(1);
    expect([...stickerAssets(s)].sort()).toEqual(['mask1', 'pic1']);
  });
  test('an animated drawing makes a sticker with its frames and speed', () => {
    const s = makeSticker(animated(), 's2', 1)!;
    expect(s.count).toBe(3);
    expect(s.fps).toBe(6);
  });
  test('placing adds a sticker layer on top, active, fitted and centered on the canvas', () => {
    const target = createProject({ name: 'Scene', width: 1000, height: 500, background: '#fff' });
    const q = placeSticker(target, makeSticker(source(), 's1', 1)!, 'L');
    const l = q.layers[q.layers.length - 1] as StickerLayer;
    expect(l.kind).toBe('sticker');
    expect(l.name).toBe('Sticker: Cat');
    expect(q.activeLayerId).toBe('L');
    const k = Math.min(1000 * STICKER_FIT / 200, 500 * STICKER_FIT / 100);
    expect(l.transform).toEqual([k, 0, 0, k, (1000 - 200 * k) / 2, (500 - 100 * k) / 2]);
  });
  test('an animated sticker loops its own frames at its own speed', () => {
    const l = placeSticker(createProject({ name: 'x', width: 100, height: 100, background: '#fff' }), makeSticker(animated(), 's2', 1)!, 'L').layers[1] as StickerLayer;
    expect([0, 1 / 6, 2 / 6, 3 / 6, 0.99].map((t) => stickerFrame(l, t))).toEqual([0, 1, 2, 0, 2]);
  });
  test('expanding turns a sticker into plain layers, moved by its transform, the same objects every time', () => {
    const q = placeSticker(createProject({ name: 'x', width: 400, height: 200, background: '#fff' }), makeSticker(animated(), 's2', 1)!, 'L');
    const a = expandStickers(q, 0), b = expandStickers(q, 0.01), c = expandStickers(q, 1 / 6);
    expect(a.layers.some((l) => l.kind === 'sticker')).toBe(false);
    const la = a.layers[1] as DrawingLayer, lb = b.layers[1] as DrawingLayer, lc = c.layers[1] as DrawingLayer;
    expect(la.id.startsWith('L:')).toBe(true);
    expect(la.items).toBe(lb.items); // cached: the renderer keeps its raster
    expect(la.items).not.toBe(lc.items);
    const t = (q.layers[1] as StickerLayer).transform;
    expect(la.items[0].transform).toEqual(t);
    expect(la.frames![1]).toBe(lc.items);
  });
  test('a hidden sticker layer hides all of it; its opacity carries over', () => {
    const q = placeSticker(createProject({ name: 'x', width: 400, height: 200, background: '#fff' }), makeSticker(source(), 's1', 1)!, 'L');
    const l = q.layers[1] as StickerLayer;
    const hidden = expandStickers({ ...q, layers: [q.layers[0], { ...l, visible: false, opacity: 0.5 }] }, 0);
    expect(hidden.layers.slice(1).every((x) => !x.visible)).toBe(true);
    const half = expandStickers({ ...q, layers: [q.layers[0], { ...l, opacity: 0.5 }] }, 0);
    expect(half.layers.slice(1).map((x) => x.opacity)).toEqual([0.5, 0.5]);
  });
  test('saving the sticker again updates a placed copy but keeps where it sits', () => {
    const q = placeSticker(createProject({ name: 'x', width: 400, height: 200, background: '#fff' }), makeSticker(source(), 's1', 1)!, 'L');
    const l = { ...(q.layers[1] as StickerLayer), transform: [2, 0, 0, 2, 5, 5] as typeof I, opacity: 0.4 };
    const r = refreshSticker(l, makeSticker(animated(), 's1', 2)!);
    expect(r.rev).toBe(2);
    expect(r.count).toBe(3);
    expect(r.transform).toEqual([2, 0, 0, 2, 5, 5]);
    expect([r.id, r.opacity]).toEqual(['L', 0.4]);
  });
  test('placed stickers count their pictures and masks as used, and survive the file check', () => {
    const q = placeSticker(createProject({ name: 'x', width: 400, height: 200, background: '#fff' }), makeSticker(source(), 's1', 1)!, 'L');
    expect(referencedAssets(q).has('pic1')).toBe(true);
    expect(referencedAssets(q).has('mask1')).toBe(true);
    expect(sanitizeProject(JSON.parse(JSON.stringify(q)))?.layers[1].kind).toBe('sticker');
    const bad = { ...q, layers: [q.layers[0], { ...q.layers[1], layers: 'x' }] };
    expect(sanitizeProject(JSON.parse(JSON.stringify(bad)))).toBeNull();
  });
});

import { exportLoopFrames } from '../../src/model/anim';
import { gifImages } from '../../src/export/gif';
import { stickerKeyAt } from '../../src/model/sticker';

describe('exports with animated stickers', () => {
  const scene = () => {
    const p = { ...createProject({ name: 'x', width: 100, height: 100, background: '#fff' }), timing: { hold: 2 as const, frames: 4 } };
    return placeSticker(p, makeSticker(animated(), 's2', 1)!, 'L'); // sticker: 3 frames at 6 fps = 12 video frames
  };
  test('the export covers whole sticker loops', () => {
    expect(exportLoopFrames(scene())).toBe(24); // boil loop 8, sticker loop 12
  });
  test('a GIF gets a new image whenever the sticker moves on', () => {
    const ims = gifImages(scene());
    expect(new Set(ims.map((i) => i.sk)).size).toBe(3);
    expect(ims.reduce((s, i) => s + i.delay, 0)).toBe(100); // 24 video frames = 1 s
  });
  test('the sticker key names each animated sticker frame', () => {
    expect([0, 4, 8, 12].map((v) => stickerKeyAt(scene(), v / 24))).toEqual(['0,', '1,', '2,', '0,']);
  });
});

import { stickerProject, nextSticker, updatePlaced } from '../../src/model/sticker';

describe('sticker helpers', () => {
  test('a sticker as a see-through drawing, for exporting it', () => {
    const q = stickerProject(makeSticker(animated(), 's2', 1)!);
    expect(q.background).toBe('transparent');
    expect(q.anim?.count).toBe(3);
    expect(q.anim?.fps).toBe(6);
    expect(q.layers.length).toBe(1);
    expect(stickerProject(makeSticker(source(), 's1', 1)!).anim).toBeUndefined();
  });
  test('saving a drawing again keeps its sticker id and counts the version up', () => {
    const first = nextSticker(null, source(), 'new1')!;
    expect([first.id, first.rev]).toEqual(['new1', 1]);
    const again = nextSticker(first, source(), 'new2')!;
    expect([again.id, again.rev]).toEqual(['new1', 2]);
  });
  test('opening a drawing brings placed stickers up to the library version', () => {
    const lib = makeSticker(source(), 's1', 1)!;
    const q = placeSticker(createProject({ name: 'x', width: 400, height: 200, background: '#fff' }), lib, 'L');
    expect(updatePlaced(q, new Map())).toBe(q);
    expect(updatePlaced(q, new Map([['s1', lib]]))).toBe(q); // same version: nothing to do
    const newer = { ...makeSticker(animated(), 's1', 2)! };
    const u = updatePlaced(q, new Map([['s1', newer]]));
    expect((u.layers[1] as StickerLayer).rev).toBe(2);
    expect((u.layers[1] as StickerLayer).transform).toEqual((q.layers[1] as StickerLayer).transform);
  });
});

describe('sticker review fixes', () => {
  const blank = (w = 100) => createProject({ name: 'B', width: w, height: w, background: '#fff' });
  test("a drawing's own sticker placed in it is left out when it is saved again (no nesting in itself)", () => {
    const a = source();
    const s1 = makeSticker(a, 'own', 1)!;
    const withSelf = placeSticker(a, s1, 'self');
    const s2 = makeSticker(withSelf, 'own', 2)!;
    expect(s2.layers.length).toBe(s1.layers.length);
  });
  test('a sticker that would have more than 20 pieces is refused', () => {
    let p = blank();
    const d = p.layers[0] as DrawingLayer;
    p = { ...p, layers: Array.from({ length: 19 }, (_, i) => ({ ...d, id: `d${i}`, items: [stroke(`s${i}`)] })) };
    expect(makeSticker(p, 'ok', 1)!).not.toBeNull();
    const two = makeSticker({ ...blank(), layers: [{ ...d, items: [stroke('x')] }, { ...d, id: 'y', items: [stroke('y')] }] }, 'two', 1)!;
    expect(makeSticker(placeSticker(p, two, 'L'), 'big', 1)!).toBeNull();
  });
  test('a still drawing holding an animated sticker makes an animated sticker that keeps playing', () => {
    const walk = makeSticker(animated(), 'walk', 1)!; // 3 frames at 6 fps
    const s = makeSticker(placeSticker(blank(), walk, 'W'), 'scene', 1)!;
    expect(s.fps).toBe(6);
    expect(s.count).toBe(3);
    const part = s.layers.find((l) => l.kind === 'drawing' && l.frames) as DrawingLayer;
    expect(part.frames!.map((f) => f[0].id)).toEqual(['f0', 'f1', 'f2']);
  });
  test('an animated drawing holding a slower animated sticker loops both (frames = their common loop)', () => {
    const slow = makeSticker({ ...animated(), anim: { count: 2, fps: 3, onion: false }, layers: [{ ...(animated().layers[0] as DrawingLayer), frames: [[stroke('a0')], [stroke('a1')]] }] }, 'slow', 1)!;
    const s = makeSticker(placeSticker(animated(), slow, 'S'), 'both', 1)!; // outer: 3 frames at 6 fps; slow: 2 frames at 3 fps = 4 outer frames
    expect(s.count).toBe(12);
    const own = s.layers[0] as DrawingLayer, nested = s.layers[1] as DrawingLayer;
    expect(own.frames!.map((f) => f[0].id)).toEqual(['f0', 'f1', 'f2', 'f0', 'f1', 'f2', 'f0', 'f1', 'f2', 'f0', 'f1', 'f2']);
    expect(nested.frames!.map((f) => f[0].id)).toEqual(['a0', 'a0', 'a1', 'a1', 'a0', 'a0', 'a1', 'a1', 'a0', 'a0', 'a1', 'a1']);
  });
});

describe('sticker piece budget', () => {
  test('counts a sticker as its pieces and refuses placing past the budget', () => {
    let p = createProject({ name: 'B', width: 100, height: 100, background: '#fff' });
    const d = p.layers[0] as DrawingLayer;
    const big = makeSticker({ ...p, layers: Array.from({ length: 20 }, (_, i) => ({ ...d, id: `d${i}`, items: [stroke(`s${i}`)] })) }, 'big', 1)!;
    expect(renderedPieces(p)).toBe(1);
    expect(canPlaceSticker(p, big)).toBe(true);
    p = placeSticker(placeSticker(p, big, 'A'), big, 'B'); // 1 + 40
    expect(renderedPieces(p)).toBe(41);
    expect(canPlaceSticker(p, big)).toBe(false); // 61 > MAX_PIECES
  });
});
