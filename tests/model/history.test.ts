import { describe, expect, test } from 'vitest';
import { History } from '../../src/model/history';
import { createProject } from '../../src/model/project';

const mk = (name: string) => createProject({ name, width: 10, height: 10, background: '#fff' });

describe('History', () => {
  test('undo/redo round-trip', () => {
    const a = mk('a'), b = mk('b');
    const h = new History(a);
    expect(h.canUndo).toBe(false);
    h.push(b);
    expect(h.current).toBe(b);
    expect(h.canUndo).toBe(true);
    expect(h.undo()).toBe(a);
    expect(h.current).toBe(a);
    expect(h.canRedo).toBe(true);
    expect(h.redo()).toBe(b);
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBeNull();
  });
  test('undo with nothing to undo returns null', () => {
    const h = new History(mk('a'));
    expect(h.undo()).toBeNull();
  });
  test('push after undo clears redo', () => {
    const a = mk('a'), b = mk('b'), c = mk('c');
    const h = new History(a);
    h.push(b);
    h.undo();
    h.push(c);
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBeNull();
    expect(h.undo()).toBe(a);
  });
  test('limit drops oldest', () => {
    const ps = [0, 1, 2, 3, 4].map((i) => mk('p' + i));
    const h = new History(ps[0], 2);
    ps.slice(1).forEach((p) => h.push(p));
    expect(h.current).toBe(ps[4]);
    expect(h.undo()).toBe(ps[3]);
    expect(h.undo()).toBe(ps[2]);
    expect(h.undo()).toBeNull();
    expect(h.canUndo).toBe(false);
  });
});
