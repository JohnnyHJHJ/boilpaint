import { describe, expect, test } from 'vitest';
import {
  animFrameAt, atFrame, deleteFrame, insertFrame, isAnimated, layerHasContent, moveFrame, projectLoopFrames, sanitizeAnim, setAnimated, storeFrame,
} from '../../src/model/anim';
import { createProject, appendItem } from '../../src/model/project';
import { IDENTITY, type DrawingLayer, type StrokeItem } from '../../src/model/types';

const stroke = (id: string): StrokeItem => ({
  id, kind: 'stroke', brush: 'pen', color: '#000', size: 4, opacity: 1, points: [0, 0, 10, 10], boil: { type: 'boil', strength: 50 }, seed: 1, transform: IDENTITY,
});
const base = () => {
  const p = createProject({ name: 'a', width: 100, height: 100, background: '#fff' });
  return appendItem(p, p.activeLayerId, stroke('s1'));
};
const layer0 = (p: ReturnType<typeof base>) => p.layers[0] as DrawingLayer;

describe('anim model', () => {
  test('adding frame 2 animates the active layer: frame 1 keeps the drawing, frame 2 is blank', () => {
    const p0 = base();
    const p = insertFrame(p0, 0, false, p0.activeLayerId);
    expect(p.anim?.count).toBe(2);
    const l = layer0(p);
    expect(isAnimated(l)).toBe(true);
    expect(l.frames!.map((f) => f.length)).toEqual([1, 0]);
    expect(layer0(atFrame(p, 0)).items.map((i) => i.id)).toEqual(['s1']);
    expect(layer0(atFrame(p, 1)).items).toEqual([]);
  });
  test('editing a frame view and storing it changes only that frame', () => {
    const p0 = base();
    const p = insertFrame(p0, 0, true, p0.activeLayerId); // copy
    const v = appendItem(atFrame(p, 1), p.activeLayerId, stroke('s2'));
    const back = storeFrame(v, 1);
    expect(layer0(back).frames!.map((f) => f.map((i) => i.id))).toEqual([['s1'], ['s1', 's2']]);
    expect(layer0(back).items).toEqual([]);
    // frame 0 keeps the same array (caches stay valid)
    expect(layer0(back).frames![0]).toBe(layer0(p).frames![0]);
  });
  test('delete and move frames', () => {
    const p0 = base();
    let p = insertFrame(p0, 0, false, p0.activeLayerId);
    p = storeFrame(appendItem(atFrame(p, 1), p.activeLayerId, stroke('s2')), 1);
    const moved = moveFrame(p, 1, 0);
    expect(layer0(moved).frames!.map((f) => f.map((i) => i.id))).toEqual([['s2'], ['s1']]);
    const del = deleteFrame(p, 0);
    expect(del.anim?.count).toBe(1);
    expect(layer0(del).frames!.map((f) => f.map((i) => i.id))).toEqual([['s2']]);
    expect(deleteFrame(del, 0)).toBe(del); // never the last frame
  });
  test('still layers stay still; turning animation off keeps the current frame', () => {
    const p0 = base();
    let p = insertFrame(p0, 0, false, 'other-layer');
    expect(isAnimated(layer0(p))).toBe(false);
    expect(layer0(atFrame(p, 1)).items).toHaveLength(1);
    p = setAnimated(p, p0.activeLayerId, true);
    expect(layer0(p).frames).toHaveLength(2);
    const off = setAnimated(p, p0.activeLayerId, false, 1);
    expect(isAnimated(layer0(off))).toBe(false);
    expect(layer0(off).items).toHaveLength(1);
  });
  test('timing: which frame shows and the joint loop', () => {
    const a = { count: 3, fps: 8 as const, onion: false };
    expect([0, 2, 3, 5, 6, 9].map((v) => animFrameAt(v, a))).toEqual([0, 0, 1, 1, 2, 0]);
    const p = { ...base(), anim: a, timing: { hold: 3 as const, frames: 3 } };
    expect(projectLoopFrames(p)).toBe(9); // boil 9, anim 9
    expect(projectLoopFrames({ ...p, anim: { ...a, count: 4 } })).toBe(36); // lcm(9, 12)
    expect(projectLoopFrames(base())).toBe(9);
  });
  test('content check and sanitize', () => {
    const p0 = base();
    const p = insertFrame(p0, 0, false, p0.activeLayerId);
    expect(layerHasContent(layer0(p))).toBe(true);
    const bad = { ...p, anim: { count: 5, fps: 7, onion: 'x' } } as unknown as typeof p;
    const s = sanitizeAnim(bad);
    expect(s.anim).toEqual({ count: 5, fps: 8, onion: true });
    expect(layer0(s).frames).toHaveLength(5);
  });
});

describe('copy a frame forward', () => {
  test('copying only the layer you are on leaves the other animated layers blank on the new frame', () => {
    const p0 = base();
    let p = insertFrame(p0, 0, false, p0.activeLayerId); // layer 1 animated, 2 frames
    const bg = { ...layer0(p), id: 'L2', name: 'Two', frames: [[stroke('b1')], [stroke('b2')]] } as DrawingLayer;
    p = { ...p, layers: [p.layers[0], bg] };
    const all = insertFrame(p, 0, true, p.activeLayerId);
    expect((all.layers[1] as DrawingLayer).frames!.map((f) => f.map((i) => i.id))).toEqual([['b1'], ['b1'], ['b2']]);
    const one = insertFrame(p, 0, true, p.activeLayerId, p.activeLayerId);
    expect(layer0(one).frames!.map((f) => f.map((i) => i.id))).toEqual([['s1'], ['s1'], []]);
    expect((one.layers[1] as DrawingLayer).frames!.map((f) => f.map((i) => i.id))).toEqual([['b1'], [], ['b2']]);
  });
});
