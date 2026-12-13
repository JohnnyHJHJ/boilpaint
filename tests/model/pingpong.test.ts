import { describe, expect, test } from 'vitest';
import { animFrameAt, animSteps, exportLoopFrames, projectLoopFrames, sanitizeAnim } from '../../src/model/anim';
import { createProject } from '../../src/model/project';
import type { Anim } from '../../src/model/types';

describe('ping pong', () => {
  const a: Anim = { count: 4, fps: 24, onion: false, pingpong: true };
  test('plays forward then back without repeating the ends', () => {
    expect(Array.from({ length: 12 }, (_, v) => animFrameAt(v, a))).toEqual([0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1]);
  });
  test('a pass is 2n-2 drawings', () => {
    expect(animSteps(a)).toBe(6);
    expect(animSteps({ ...a, pingpong: false })).toBe(4);
    expect(animSteps({ ...a, count: 2 })).toBe(2); // two drawings: back and forth is the same as a loop
  });
  test('export and loop lengths cover the way back', () => {
    const base = createProject({ name: 'x', width: 100, height: 100, background: '#fff' });
    const p = { ...base, anim: a, timing: { hold: 2 as const, frames: 2 } };
    expect(projectLoopFrames(p) % 6).toBe(0);
    expect(exportLoopFrames(p) % 6).toBe(0);
  });
  test('saved setting survives a reload; junk is dropped', () => {
    const base = createProject({ name: 'x', width: 100, height: 100, background: '#fff' });
    expect(sanitizeAnim({ ...base, anim: a }).anim!.pingpong).toBe(true);
    expect(sanitizeAnim({ ...base, anim: { ...a, pingpong: 'yes' as unknown as boolean } }).anim!.pingpong).toBeUndefined();
  });
});
