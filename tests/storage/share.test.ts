import { afterEach, expect, test, vi } from 'vitest';
import { saveOrShare } from '../../src/ui/share';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const nav = (share: () => Promise<void>) => vi.stubGlobal('navigator', { canShare: () => true, share });
const stubUrl = () => {
  vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
};
/** Tests run in node: a minimal document whose anchors record their clicks. */
const stubDocument = () => {
  const anchors: { href: string; download: string; click: ReturnType<typeof vi.fn>; remove: () => void }[] = [];
  vi.stubGlobal('document', {
    createElement: () => { const a = { href: '', download: '', click: vi.fn(), remove: vi.fn() }; anchors.push(a); return a; },
    body: { appendChild: vi.fn() },
  });
  return anchors;
};

test('saveOrShare resolves true when the share succeeds', async () => {
  nav(async () => {});
  await expect(saveOrShare(new Blob(['x']), 'a.boil')).resolves.toBe(true);
});

test('saveOrShare resolves false when the share sheet is cancelled', async () => {
  nav(async () => { throw new DOMException('cancelled', 'AbortError'); });
  await expect(saveOrShare(new Blob(['x']), 'a.boil')).resolves.toBe(false);
});

test('saveOrShare falls back to a download on other share errors', async () => {
  nav(async () => { throw new DOMException('nope', 'NotAllowedError'); });
  vi.useFakeTimers(); // keep the revokeObjectURL timer from outliving the test
  stubUrl();
  const anchors = stubDocument();
  await expect(saveOrShare(new Blob(['x']), 'a.boil')).resolves.toBe(true);
  expect(anchors).toHaveLength(1);
  expect(anchors[0].download).toBe('a.boil');
  expect(anchors[0].href).toBe('blob:x');
  expect(anchors[0].click).toHaveBeenCalledTimes(1);
});

test('saveOrShare rejects when the download fallback fails', async () => {
  nav(async () => { throw new DOMException('nope', 'NotAllowedError'); });
  stubDocument();
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => { throw new Error('no blob urls'); } });
  await expect(saveOrShare(new Blob(['x']), 'a.boil')).rejects.toThrow('no blob urls');
});

test('canShareFile asks navigator.canShare with the file', async () => {
  const { canShareFile } = await import('../../src/ui/share');
  const canShare = vi.fn(() => true);
  vi.stubGlobal('navigator', { canShare });
  expect(canShareFile(new Blob(['x'], { type: 'video/mp4' }), 'a.mp4')).toBe(true);
  expect((canShare.mock.calls[0] as unknown as [{ files: File[] }])[0].files[0].name).toBe('a.mp4');
  vi.stubGlobal('navigator', {});
  expect(canShareFile(new Blob(['x']), 'a.mp4')).toBe(false);
});

test('downloadBlob starts a download without touching the share sheet', async () => {
  const { downloadBlob } = await import('../../src/ui/share');
  const share = vi.fn();
  vi.stubGlobal('navigator', { canShare: () => true, share });
  vi.useFakeTimers();
  stubUrl();
  const anchors = stubDocument();
  downloadBlob(new Blob(['x']), 'a.mp4');
  expect(share).not.toHaveBeenCalled();
  expect(anchors[0].download).toBe('a.mp4');
  expect(anchors[0].click).toHaveBeenCalledTimes(1);
});
