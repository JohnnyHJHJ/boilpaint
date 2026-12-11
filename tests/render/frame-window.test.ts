import { describe, expect, test, vi } from 'vitest';
import { FrameWindow } from '../../src/render/frame-window';

const fake = () => {
  const made: Record<string, { close: ReturnType<typeof vi.fn> }> = {};
  const load = vi.fn(async (id: string) => { const b = { close: vi.fn() }; made[id] = b; return b as unknown as ImageBitmap; });
  return { made, load };
};

describe('FrameWindow', () => {
  test('ensure loads only missing ids', async () => {
    const { load } = fake();
    const w = new FrameWindow(load, 4);
    await w.ensure(['a', 'b']);
    await w.ensure(['b', 'c']);
    expect(load.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c']);
    expect(w.get('a')).toBeDefined();
  });
  test('capacity evicts and closes the oldest', async () => {
    const { made, load } = fake();
    const w = new FrameWindow(load, 2);
    await w.ensure(['a']);
    await w.ensure(['b']);
    await w.ensure(['c']);
    expect(w.get('a')).toBeUndefined();
    expect(made.a.close).toHaveBeenCalled();
    expect(w.get('b')).toBeDefined();
    expect(w.get('c')).toBeDefined();
  });
  test('a late load for an evicted id is closed and not kept', async () => {
    let release!: () => void;
    const slow = { close: vi.fn() };
    const load = vi.fn((id: string) => (id === 'slow'
      ? new Promise<ImageBitmap>((r) => { release = () => r(slow as unknown as ImageBitmap); })
      : Promise.resolve({ close: vi.fn() } as unknown as ImageBitmap)));
    const w = new FrameWindow(load, 1);
    const pending = w.ensure(['slow']);
    await w.ensure(['x']);
    release();
    await pending;
    expect(w.get('slow')).toBeUndefined();
    expect(slow.close).toHaveBeenCalled();
    expect(w.get('x')).toBeDefined();
  });
  test('close closes everything', async () => {
    const { made, load } = fake();
    const w = new FrameWindow(load, 4);
    await w.ensure(['a', 'b']);
    w.close();
    expect(made.a.close).toHaveBeenCalled();
    expect(made.b.close).toHaveBeenCalled();
    expect(w.get('a')).toBeUndefined();
  });
});

describe('FrameWindow while scrubbing', () => {
  test('at most `parallel` decodes run, and queued ones no longer wanted are skipped', async () => {
    const releases: Array<() => void> = [];
    const load = vi.fn((_id: string) => new Promise<ImageBitmap>((r) => { releases.push(() => r({ close: vi.fn() } as unknown as ImageBitmap)); }));
    const w = new FrameWindow(load, 2, 2);
    const all = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => w.ensure([id]));
    await Promise.resolve();
    expect(load.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
    while (releases.length) { releases.shift()!(); await new Promise((r) => setTimeout(r, 0)); }
    await Promise.all(all);
    expect(load.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'e', 'f']);
    expect(w.get('e')).toBeDefined();
    expect(w.get('f')).toBeDefined();
  });
});
