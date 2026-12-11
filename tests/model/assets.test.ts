import { expect, test } from 'vitest';
import { referencedAssets } from '../../src/model/assets';
import { createProject, imageLayerFor, addImageLayer } from '../../src/model/project';
import { addVideoLayer, videoLayerFor } from '../../src/model/video';
import { IDENTITY, type DrawingLayer, type FillItem } from '../../src/model/types';

const fill = (mask: string): FillItem => ({ id: mask, kind: 'fill', color: '#000', opacity: 1, mask, x: 0, y: 0, w: 1, h: 1, boil: { type: 'none', strength: 0 }, transform: IDENTITY });

test('referencedAssets finds images, video frames and masks in every frame', () => {
  let p = createProject({ name: 'a', width: 100, height: 100, background: '#fff' });
  p = addImageLayer(p, imageLayerFor(p, 50, 50, 'img'));
  p = addVideoLayer(p, videoLayerFor(p, 50, 50, ['v0', 'v1']), 8);
  p = { ...p, layers: p.layers.map((l) => (l.kind === 'drawing' ? { ...l, items: [fill('m0')], frames: [[fill('m1')], [fill('m2')]] } as DrawingLayer : l)) };
  expect([...referencedAssets(p)].sort()).toEqual(['img', 'm0', 'm1', 'm2', 'v0', 'v1']);
});

test('referencedAssets ignores layers no longer in the project', () => {
  let p = createProject({ name: 'a', width: 100, height: 100, background: '#fff' });
  const withVideo = addVideoLayer(p, videoLayerFor(p, 50, 50, ['v0']), 8);
  p = { ...withVideo, layers: withVideo.layers.filter((l) => l.kind !== 'video') };
  expect(referencedAssets(p).size).toBe(0);
});

test('assetsToDecode skips video frames and unused leftovers', async () => {
  const { assetsToDecode } = await import('../../src/model/assets');
  let p = createProject({ name: 'a', width: 100, height: 100, background: '#fff' });
  p = addImageLayer(p, imageLayerFor(p, 50, 50, 'img'));
  p = addVideoLayer(p, videoLayerFor(p, 50, 50, ['v0', 'v1']), 8);
  expect([...assetsToDecode(p, ['img', 'v0', 'v1', 'orphan1', 'orphan2'])]).toEqual(['img']);
});
