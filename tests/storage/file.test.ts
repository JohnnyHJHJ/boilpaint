import { zipSync, strToU8 } from 'fflate';
import { expect, test } from 'vitest';
import { createProject } from '../../src/model/project';
import { openBoilFile, saveBoilFile } from '../../src/storage/file';

const png = (n: number) => new Blob([new Uint8Array([137, 80, 78, 71, n])], { type: 'image/png' });

test('saveBoilFile → openBoilFile round-trips project and assets with a new id', async () => {
  const { addImageLayer, imageLayerFor } = await import('../../src/model/project');
  const p0 = createProject({ name: 'Cat', width: 1080, height: 1920, background: '#ffffff' });
  const p1 = addImageLayer(p0, imageLayerFor(p0, 10, 10, 'a1'));
  const p = addImageLayer(p1, imageLayerFor(p1, 10, 10, 'a2'));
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

const wrap = (project: unknown, extra: Record<string, Uint8Array> = {}) =>
  new Blob([zipSync({ 'project.json': strToU8(JSON.stringify({ format: 'boilpaint', version: 1, project })), ...extra }) as BlobPart]);
const base = () => createProject({ name: 'x', width: 100, height: 100, background: '#fff' });

test('openBoilFile rejects absurd sizes and malformed layers', async () => {
  await expect(openBoilFile(wrap({ ...base(), width: 1e9 }))).rejects.toThrow('Not a Boilpaint file');
  await expect(openBoilFile(wrap({ ...base(), width: 10.5 }))).rejects.toThrow('Not a Boilpaint file');
  await expect(openBoilFile(wrap({ ...base(), layers: [{ kind: 'drawing', id: 'a' }] }))).rejects.toThrow('Not a Boilpaint file');
  await expect(openBoilFile(wrap({ ...base(), layers: [{ kind: 'weird', id: 'a' }] }))).rejects.toThrow('Not a Boilpaint file');
  await expect(openBoilFile(wrap({ ...base(), layers: Array.from({ length: 21 }, (_, i) => ({ kind: 'drawing', id: String(i), items: [] })) }))).rejects.toThrow('Not a Boilpaint file');
});

test('openBoilFile defaults bad timing and activeLayerId', async () => {
  const p = { ...base(), timing: { hold: 9, frames: 99 }, activeLayerId: 'nope' };
  const out = await openBoilFile(wrap(p));
  expect(out.project.timing.frames).toBeGreaterThanOrEqual(2);
  expect(out.project.timing.frames).toBeLessThanOrEqual(8);
  expect([1, 2, 3, 4]).toContain(out.project.timing.hold);
  expect(out.project.activeLayerId).toBe(p.layers[0].id);
});

test('openBoilFile ignores unexpected paths and oversized declared entries', async () => {
  const out = await openBoilFile(wrap(base(), { 'evil/../x.png': new Uint8Array(3), 'assets/a/b.png': new Uint8Array(3), 'assets/ok.png': new Uint8Array(3) }));
  expect([...out.assets.keys()]).toEqual(['ok']);
  // a zip whose project.json declares > 50 MB when inflated
  const big = zipSync({ 'project.json': new Uint8Array(51 * 1024 * 1024) });
  await expect(openBoilFile(new Blob([big as BlobPart]))).rejects.toThrow('Not a Boilpaint file');
});

test('sanitizeProject keeps a valid scan and clamps strength', async () => {
  const { sanitizeProject } = await import('../../src/storage/file');
  const p = createProject({ name: 'S', width: 100, height: 100, background: '#fff' });
  expect(sanitizeProject({ ...p, scan: { strength: 150, edge: true } })!.scan).toEqual({ strength: 100, edge: true });
  expect(sanitizeProject({ ...p, scan: 'yes' })!.scan).toBeUndefined();
});

test('a video layer survives sanitizing; a broken one is rejected', async () => {
  const { sanitizeProject } = await import('../../src/storage/file');
  const { addVideoLayer, videoLayerFor } = await import('../../src/model/video');
  const p0 = createProject({ name: 'V', width: 100, height: 100, background: '#fff' });
  const p = addVideoLayer(p0, videoLayerFor(p0, 50, 50, ['v0', 'v1']), 8);
  expect(sanitizeProject(p)!.layers[0].kind).toBe('video');
  const broken = (frames: unknown) => ({ ...p, layers: p.layers.map((l) => (l.kind === 'video' ? { ...l, frames } : l)) });
  expect(sanitizeProject(broken([]))).toBeNull();
  expect(sanitizeProject(broken([1, 2]))).toBeNull();
});

test('saveBoilFile skips unreferenced assets', async () => {
  const { unzipSync } = await import('fflate');
  const { addImageLayer, imageLayerFor } = await import('../../src/model/project');
  const p0 = createProject({ name: 'U', width: 100, height: 100, background: '#fff' });
  const p = addImageLayer(p0, imageLayerFor(p0, 10, 10, 'keep'));
  const zip = unzipSync(new Uint8Array(await (await saveBoilFile(p, new Map([['keep', png(1)], ['old', png(2)]]))).arrayBuffer()));
  expect(Object.keys(zip).filter((k) => k.startsWith('assets/'))).toEqual(['assets/keep.png']);
});
