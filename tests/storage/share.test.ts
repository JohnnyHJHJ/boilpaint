import { afterEach, expect, test, vi } from 'vitest';
import { saveOrShare } from '../../src/ui/share';

afterEach(() => vi.unstubAllGlobals());
const nav = (share: () => Promise<void>) => vi.stubGlobal('navigator', { canShare: () => true, share });

test('saveOrShare resolves true when the share succeeds', async () => {
  nav(async () => {});
  await expect(saveOrShare(new Blob(['x']), 'a.boil')).resolves.toBe(true);
});

test('saveOrShare resolves false when the share sheet is cancelled', async () => {
  nav(async () => { throw new DOMException('cancelled', 'AbortError'); });
  await expect(saveOrShare(new Blob(['x']), 'a.boil')).resolves.toBe(false);
});

test('saveOrShare rejects on real share errors', async () => {
  nav(async () => { throw new DOMException('nope', 'NotAllowedError'); });
  await expect(saveOrShare(new Blob(['x']), 'a.boil')).rejects.toThrow();
});
