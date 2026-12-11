import { expect, test } from 'vitest';
import { planExport } from '../../src/export/mp4';
import { createProject } from '../../src/model/project';

const proj = (width: number, height: number) => createProject({ name: 'T', width, height, background: '#ffffff' });

test('planExport rounds 10 s to 10.125 s for default timing', () => {
  const plan = planExport(proj(1080, 1920), 10);
  expect(plan.frames).toBe(243);
  expect(plan.seconds).toBe(10.125);
});

test('planExport pads 1081x1921 to 1082x1922', () => {
  const plan = planExport(proj(1081, 1921), 3);
  expect([plan.width, plan.height]).toEqual([1082, 1922]);
});

test('bitrate is clamped', () => {
  expect(planExport(proj(16, 16), 6).bitrate).toBe(2e6);
  expect(planExport(proj(4096, 4096), 6).bitrate).toBe(12e6);
  expect(planExport(proj(1080, 1920), 6).bitrate).toBe(Math.round(1080 * 1920 * 24 * 0.12));
  expect(Number.isInteger(planExport(proj(1081, 1921), 6).bitrate)).toBe(true); // mediabunny's Quality rejects fractional bitrates
});

test('default 6 s is 16 loops', () => {
  const plan = planExport(proj(1080, 1920), 6);
  expect(plan.frames).toBe(144);
  expect(plan.seconds).toBe(6);
});

test('long exports cap the estimated file size instead of the length', () => {
  const plan = planExport(proj(1080, 1920), 600);
  expect(plan.seconds).toBeCloseTo(600, 0);
  expect(plan.bitrate).toBeLessThanOrEqual((300e6 * 8) / 600);
  expect(plan.bitrate).toBeGreaterThanOrEqual(1e6);
  expect(planExport(proj(1080, 1920), 3600).bitrate).toBe(1e6); // floor
});

test('10 s bitrate is unchanged by the size cap', () => {
  expect(planExport(proj(1080, 1920), 10).bitrate).toBe(Math.round(1080 * 1920 * 24 * 0.12));
  expect(planExport(proj(4096, 4096), 10).bitrate).toBe(12e6);
});

test('frameCacheSize keeps every boil frame while they fit 128 MB, else 2', async () => {
  const { frameCacheSize } = await import('../../src/export/mp4');
  expect(frameCacheSize(8, 1080, 1920)).toBe(8); // 8 x 8.3 MB
  expect(frameCacheSize(8, 4096, 4096)).toBe(2); // 8 x 64 MB
  expect(frameCacheSize(2, 4096, 4096)).toBe(2);
  expect(frameCacheSize(3, 4096, 2048)).toBe(3); // 3 x 32 MB = 96 MB fits
});

test('exportLoopFrames is one pass for a long animation, whole loops for a short one', async () => {
  const { exportLoopFrames, projectLoopFrames } = await import('../../src/model/anim');
  const base = { ...proj(100, 100), timing: { hold: 3 as const, frames: 7 } };
  const long = { ...base, anim: { count: 240, fps: 8 as const, onion: true } };
  expect(exportLoopFrames(long)).toBe(720);
  expect(planExport(long, 1).frames).toBe(720);
  const short = { ...base, anim: { count: 2, fps: 8 as const, onion: true } };
  expect(exportLoopFrames(short)).toBe(projectLoopFrames(short));
});
