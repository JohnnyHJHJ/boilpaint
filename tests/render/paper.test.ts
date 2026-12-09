import { describe, expect, it } from 'vitest';
import { PAPER_TILE, paperOffset, paperScale } from '../../src/render/paper';
import { sanitizeProject } from '../../src/storage/file';
import { createProject } from '../../src/model/project';

describe('paper', () => {
  it('stays still unless it moves with the boil', () => {
    expect(paperOffset(3, false)).toEqual([0, 0]);
    expect(paperOffset(0, true)).toEqual([0, 0]);
    const a = paperOffset(1, true), b = paperOffset(2, true);
    expect(a).not.toEqual(b);
    for (const v of [...a, ...b]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(PAPER_TILE); }
    expect(paperOffset(2, true)).toEqual(b); // the same spot every loop
  });
  it('scales the grain up only on big canvases', () => {
    expect(paperScale(1080, 1920)).toBe(1);
    expect(paperScale(800, 600)).toBe(1);
    expect(paperScale(2160, 3840)).toBe(2);
  });
  it('keeps valid paper settings from files and drops bad ones', () => {
    const p = createProject({ name: 'x', width: 1080, height: 1920, background: '#ffffff' });
    const ok = sanitizeProject({ ...p, paper: { type: 'kraft', strength: 140, moves: true } });
    expect(ok?.paper).toEqual({ type: 'kraft', strength: 100, moves: true });
    expect(sanitizeProject({ ...p, paper: { type: 'velvet', strength: 50 } })?.paper).toBeUndefined();
  });
});
