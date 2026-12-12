import 'fake-indexeddb/auto';
import { expect, test } from 'vitest';
import { createProject } from '../../src/model/project';
import { makeSticker } from '../../src/model/sticker';
import { deleteSticker, getSticker, getStickerAssets, listStickers, loadProject, saveProject, saveSticker, stickerFor } from '../../src/storage/db';

const png = (n: number) => new Blob([new Uint8Array([n])]);

test('stickers save with their pictures, replace on saving again, and delete cleanly', async () => {
  const src = createProject({ name: 'Cat', width: 100, height: 100, background: '#fff' });
  await saveProject(src);
  const s1 = makeSticker(src, 'st1', 1)!;
  await saveSticker(s1, new Map([['a', png(1)], ['b', png(2)]]), png(9));
  expect((await listStickers()).map((x) => [x.name, x.rev, !!x.thumb])).toEqual([['Cat', 1, true]]);
  expect((await stickerFor(src.id))?.id).toBe('st1');
  expect([...(await getStickerAssets('st1')).keys()].sort()).toEqual(['a', 'b']);
  await saveSticker({ ...s1, rev: 2 }, new Map([['c', png(3)]]));
  expect((await getSticker('st1'))?.rev).toBe(2);
  expect([...(await getStickerAssets('st1')).keys()]).toEqual(['c']);
  await deleteSticker('st1');
  expect(await listStickers()).toEqual([]);
  expect((await getStickerAssets('st1')).size).toBe(0);
  expect((await loadProject(src.id))?.name).toBe('Cat'); // drawings untouched
});
