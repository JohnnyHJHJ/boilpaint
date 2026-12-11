import 'fake-indexeddb/auto';
import { expect, test } from 'vitest';
import { createProject } from '../../src/model/project';
import { deleteProject, getAssets, listProjects, loadProject, putAsset, saveProject } from '../../src/storage/db';

const png = (n: number) => new Blob([new Uint8Array([n])]);

test('save, list, keep thumb on later saves, assets per project, delete removes all', async () => {
  const a = createProject({ name: 'A', width: 100, height: 100, background: '#fff' });
  const b = createProject({ name: 'B', width: 100, height: 100, background: '#fff' });
  await saveProject(a, png(9));
  await saveProject({ ...a, name: 'A2' });
  await saveProject(b);
  await putAsset(a.id, 'm1', png(1));
  await putAsset(b.id, 'm2', png(2));
  const list = await listProjects();
  expect(list.map((m) => m.name).sort()).toEqual(['A2', 'B']);
  expect(list.find((m) => m.id === a.id)!.thumb).toBeDefined();
  expect((await loadProject(a.id))!.name).toBe('A2');
  expect([...(await getAssets(a.id)).keys()]).toEqual(['m1']);
  await deleteProject(a.id);
  expect(await loadProject(a.id)).toBeNull();
  expect((await getAssets(a.id)).size).toBe(0);
  expect((await getAssets(b.id)).size).toBe(1);
  expect((await listProjects()).length).toBe(1);
});

test('deleteAssetsExcept removes only unkept assets of that project', async () => {
  const { deleteAssetsExcept } = await import('../../src/storage/db');
  const a = createProject({ name: 'A', width: 100, height: 100, background: '#fff' });
  const b = createProject({ name: 'B', width: 100, height: 100, background: '#fff' });
  await putAsset(a.id, 'k', png(1));
  await putAsset(a.id, 'x', png(2));
  await putAsset(b.id, 'x', png(3));
  expect(await deleteAssetsExcept(a.id, new Set(['k']))).toBe(1);
  expect([...(await getAssets(a.id)).keys()]).toEqual(['k']);
  expect([...(await getAssets(b.id)).keys()]).toEqual(['x']);
});
