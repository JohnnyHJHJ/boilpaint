import { describe, expect, test } from 'vitest';
import {
  copyFrame, deleteFrame, frameTag, insertFrame, insertFrameAt, moveFrame, pasteFrame, sanitizeAnim, setFrameTag,
} from '../../src/model/anim';
import { appendItem, createProject } from '../../src/model/project';
import { IDENTITY, type DrawingLayer, type Project, type StrokeItem } from '../../src/model/types';

const stroke = (id: string): StrokeItem => ({
  id, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points: [0, 0, 10, 10], boil: { type: 'boil', strength: 50 }, seed: 1, transform: IDENTITY,
});
/** A 3-frame drawing whose frames hold strokes a, b, c. */
const three = (): Project => {
  let p = createProject({ name: 'a', width: 100, height: 100, background: '#fff' });
  p = appendItem(p, p.activeLayerId, stroke('a'));
  p = insertFrame(p, 0, false, p.activeLayerId);
  p = insertFrame(p, 1, false, p.activeLayerId);
  const l = p.layers[0] as DrawingLayer & { frames: StrokeItem[][] };
  return { ...p, layers: [{ ...l, frames: [[stroke('a')], [stroke('b')], [stroke('c')]] }] };
};
const ids = (p: Project) => (p.layers[0] as DrawingLayer & { frames: StrokeItem[][] }).frames.map((f) => f.map((i) => i.id).join('') || '-');

describe('frame tags', () => {
  test('untagged by default; tag and clear one frame', () => {
    let p = three();
    expect(frameTag(p, 1)).toBeNull();
    p = setFrameTag(p, 1, 'green');
    expect([0, 1, 2].map((f) => frameTag(p, f))).toEqual([null, 'green', null]);
    p = setFrameTag(p, 1, null);
    expect(frameTag(p, 1)).toBeNull();
  });
  test('tags travel with their frame on insert, delete and move', () => {
    let p = setFrameTag(setFrameTag(three(), 0, 'red'), 2, 'blue');
    p = insertFrame(p, 0, false, p.activeLayerId); // new blank frame at 1
    expect([0, 1, 2, 3].map((f) => frameTag(p, f))).toEqual(['red', null, null, 'blue']);
    p = moveFrame(p, 3, 0);
    expect([0, 1, 2, 3].map((f) => frameTag(p, f))).toEqual(['blue', 'red', null, null]);
    p = deleteFrame(p, 1);
    expect([0, 1, 2].map((f) => frameTag(p, f))).toEqual(['blue', null, null]);
  });
  test('sanitize keeps known tags, drops junk, fits the frame count', () => {
    const p = three();
    const bad = { ...p, anim: { ...p.anim!, tags: ['red', 'pink', 7, 'blue', 'green'] } } as unknown as Project;
    expect(sanitizeAnim(bad).anim!.tags).toEqual(['red', null, null]);
  });
  test('old drawings without tags load unchanged', () => {
    const p = three();
    expect(sanitizeAnim(p).anim!.tags).toBeUndefined();
  });
});

describe('insert before, copy and paste', () => {
  test('insert a blank frame before the first one', () => {
    const p = three();
    expect(ids(insertFrameAt(p, 0, null, p.activeLayerId))).toEqual(['-', 'a', 'b', 'c']);
  });
  test('insert a blank frame before a middle one', () => {
    const p = three();
    expect(ids(insertFrameAt(p, 2, null, p.activeLayerId))).toEqual(['a', 'b', '-', 'c']);
  });
  test('copy a frame and paste it over another', () => {
    const p = three();
    const clip = copyFrame(p, 0);
    expect(ids(pasteFrame(p, 2, clip))).toEqual(['a', 'b', 'a']);
  });
  test('paste over leaves layers the copy did not have alone', () => {
    const p = three();
    expect(ids(pasteFrame(p, 1, { layers: {} }))).toEqual(['a', 'b', 'c']);
  });
});

import { frameSig, sameSig } from '../../src/model/anim';
import { updateLayer } from '../../src/model/project';

describe('frame picture signature', () => {
  test('unchanged frame → same signature; another frame or an edit → different', () => {
    const p = three();
    expect(sameSig(frameSig(p, 0), frameSig(p, 0))).toBe(true);
    expect(sameSig(frameSig(p, 0), frameSig(p, 1))).toBe(false);
    const q = pasteFrame(p, 0, copyFrame(p, 2));
    expect(sameSig(frameSig(p, 0), frameSig(q, 0))).toBe(false);
    expect(sameSig(frameSig(p, 1), frameSig(q, 1))).toBe(true);
  });
  test('hiding a layer changes it', () => {
    const p = three();
    const q = updateLayer(p, p.layers[0].id, { visible: false });
    expect(sameSig(frameSig(p, 0), frameSig(q, 0))).toBe(false);
  });
});

describe('copy forward', () => {
  test('copying only one layer: that layer carries over, other animated layers start blank', () => {
    const p = three();
    const l1 = p.layers[0] as DrawingLayer & { frames: StrokeItem[][] };
    const l2 = { ...l1, id: 'L2', frames: [[stroke('x')], [stroke('y')], [stroke('z')]] };
    const q = { ...p, layers: [l1, l2] };
    const r = insertFrame(q, 1, true, l1.id, 'L2');
    const f = (i: number) => (r.layers[i] as typeof l1).frames.map((fr) => fr.map((s) => s.id).join('') || '-');
    expect(f(0)).toEqual(['a', 'b', '-', 'c']);
    expect(f(1)).toEqual(['x', 'y', 'y', 'z']);
  });
});
