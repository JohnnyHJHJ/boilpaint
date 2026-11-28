import { zipSync, strToU8 } from 'fflate';
import { expect, test } from 'vitest';
import { createProject } from '../../src/model/project';
import { openBoilFile, saveBoilFile } from '../../src/storage/file';

const png = (n: number) => new Blob([new Uint8Array([137, 80, 78, 71, n])], { type: 'image/png' });

test('saveBoilFile → openBoilFile round-trips project and assets with a new id', async () => {
  const p = createProject({ name: 'Cat', width: 1080, height: 1920, background: '#ffffff' });
  const assets = new Map([['a1', png(1)], ['a2', png(2)]]);
  const out = await openBoilFile(await saveBoilFile(p, assets));
  expect(out.project.id).not.toBe(p.id);
  expect({ ...out.project, id: '' }).toEqual({ ...p, id: '' });
  expect([...out.assets.keys()].sort()).toEqual(['a1', 'a2']);
  expect(new Uint8Array(await out.assets.get('a2')!.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71, 2]));
});

test('openBoilFile rejects a random zip', async () => {
  const zip = new Blob([zipSync({ 'hello.txt': strToU8('hi') }) as BlobPart]);
  await expect(openBoilFile(zip)).rejects.toThrow('Not a Boilpaint file');
});

test('openBoilFile rejects non-zip bytes and wrong shapes', async () => {
  await expect(openBoilFile(new Blob(['nope']))).rejects.toThrow('Not a Boilpaint file');
  const bad = zipSync({ 'project.json': strToU8(JSON.stringify({ format: 'boilpaint', version: 1, project: { width: 'x' } })) });
  await expect(openBoilFile(new Blob([bad as BlobPart]))).rejects.toThrow('Not a Boilpaint file');
});
