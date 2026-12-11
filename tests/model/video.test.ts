import { describe, expect, test } from 'vitest';
import { atFrame, deleteFrame, insertFrame, MAX_ANIM_FRAMES, moveFrame, sanitizeAnim } from '../../src/model/anim';
import { createProject } from '../../src/model/project';
import { addVideoLayer, videoAssetsAt, videoImportFits, videoLayerFor } from '../../src/model/video';
import type { Project, VideoLayer } from '../../src/model/types';

const proj = (count = 1): Project => {
  const p = createProject({ name: 'v', width: 160, height: 90, background: '#fff' });
  return count > 1 ? { ...p, anim: { count, fps: 8, onion: true } } : p;
};
const ids = (n: number, tag = 'f') => Array.from({ length: n }, (_, i) => `${tag}${i}`);
const withVideo = (p: Project, n: number, fps: 8 | 12 = 8) => addVideoLayer(p, videoLayerFor(p, 320, 180, ids(n)), fps);
const video = (p: Project) => p.layers.find((l) => l.kind === 'video') as VideoLayer;

describe('video layers', () => {
  test('addVideoLayer puts the video at the bottom with a drawing layer above', () => {
    const p = withVideo(proj(), 4);
    expect(p.layers[0].kind).toBe('video');
    const ai = p.layers.findIndex((l) => l.id === p.activeLayerId);
    expect(ai).toBeGreaterThanOrEqual(1);
    expect(p.layers[ai].kind).toBe('drawing');
  });
  test('addVideoLayer sets fps and count and pads short clips', () => {
    const p = withVideo(proj(10), 4);
    expect(p.anim!.count).toBe(10);
    expect(video(p).frames).toHaveLength(10);
    expect(video(p).frames[9]).toBe(video(p).frames[3]);
    const q = withVideo(proj(), 8, 12);
    expect(q.anim!.count).toBe(8);
    expect(q.anim!.fps).toBe(12);
  });
  test('addVideoLayer replaces an existing video layer', () => {
    const p = withVideo(withVideo(proj(), 4), 6);
    expect(p.layers.filter((l) => l.kind === 'video')).toHaveLength(1);
    expect(video(p).frames[0]).toBe('f0');
    expect(p.anim!.count).toBe(6);
  });
  test('atFrame shows each cel\'s frame and wraps', () => {
    const p = withVideo(proj(), 4);
    expect((atFrame(p, 2).layers[0] as VideoLayer).asset).toBe('f2');
    expect((atFrame(p, 6).layers[0] as VideoLayer).asset).toBe('f2');
    expect(video(p).asset).toBe('f0');
  });
  test('videoAssetsAt lists visible video frames', () => {
    const p = withVideo(proj(), 4);
    expect(videoAssetsAt(p, 1)).toEqual(['f1']);
    const hidden = { ...p, layers: p.layers.map((l) => (l.kind === 'video' ? { ...l, visible: false } : l)) };
    expect(videoAssetsAt(hidden, 1)).toEqual([]);
  });
});

describe('frame operations with video', () => {
  test('insertFrame holds the video frame', () => {
    const p = withVideo(proj(), 4);
    const q = insertFrame(p, 1, false, p.activeLayerId);
    expect(video(q).frames).toEqual(['f0', 'f1', 'f1', 'f2', 'f3']);
    expect(q.anim!.count).toBe(5);
  });
  test('deleteFrame and moveFrame keep video frames in step', () => {
    const p = withVideo(proj(), 4);
    expect(video(deleteFrame(p, 1)).frames).toEqual(['f0', 'f2', 'f3']);
    expect(video(moveFrame(p, 0, 2)).frames).toEqual(['f1', 'f2', 'f0', 'f3']);
  });
  test('sanitizeAnim pads or trims video frames to count', () => {
    const p = withVideo(proj(), 4);
    const longer = sanitizeAnim({ ...p, anim: { ...p.anim!, count: 6 } });
    expect(video(longer).frames).toEqual(['f0', 'f1', 'f2', 'f3', 'f3', 'f3']);
    const shorter = sanitizeAnim({ ...p, anim: { ...p.anim!, count: 2 } });
    expect(video(shorter).frames).toEqual(['f0', 'f1']);
    expect(video(shorter).asset).toBe('f0');
  });
  test('MAX_ANIM_FRAMES is 240', () => {
    expect(MAX_ANIM_FRAMES).toBe(240);
  });
});

describe('review fixes', () => {
  test('the drawing layer above a video is animated, one drawing per frame', async () => {
    const { isAnimated } = await import('../../src/model/anim');
    const p = withVideo(proj(), 5);
    const d = p.layers.find((l) => l.id === p.activeLayerId)!;
    expect(isAnimated(d)).toBe(true);
    expect((d as { frames: unknown[] }).frames).toHaveLength(5);
  });
  test('undo after an import brings back the earlier fps', async () => {
    const { undoFps } = await import('../../src/model/anim');
    const before = { ...proj(4), anim: { count: 4, fps: 12 as const, onion: true } };
    const after = withVideo(before, 6, 8);
    expect(undoFps(before, after)).toBe(12); // the video changed: take the snapshot's fps
    const later = { ...after, anim: { ...after.anim!, fps: 4 as const } };
    expect(undoFps(after, later)).toBe(4); // same video: fps stays a setting
  });
  test('isVideoFile falls back to the extension when the type is empty', async () => {
    const { isVideoFile } = await import('../../src/model/video-sampling');
    expect(isVideoFile({ type: 'video/mp4', name: 'a' })).toBe(true);
    expect(isVideoFile({ type: '', name: 'clip.MOV' })).toBe(true);
    expect(isVideoFile({ type: '', name: 'pic.png' })).toBe(false);
    expect(isVideoFile({ type: 'image/png', name: 'x.mp4' })).toBe(false);
  });
});

describe('room for a video import', () => {
  const base = (layers: Project['layers']): Project => ({ ...createProject({ name: 't', width: 100, height: 100, background: '#fff' }), layers });
  const draw = (id: string): Project['layers'][number] => ({ kind: 'drawing', id, name: id, visible: true, opacity: 1, items: [] });
  const vid: Project['layers'][number] = { kind: 'video', id: 'v', name: 'Video', visible: true, opacity: 1, asset: 'f0', frames: ['f0'], w: 10, h: 10, transform: [1, 0, 0, 1, 0, 0], boil: { type: 'none', strength: 0 }, posterize: 0 };
  test('a full stack with a video can still swap the video', () => {
    expect(videoImportFits(base([vid, ...Array.from({ length: 19 }, (_, i) => draw('d' + i))]), 20)).toBe(true);
  });
  test('a full stack without a video has no room', () => {
    expect(videoImportFits(base(Array.from({ length: 20 }, (_, i) => draw('d' + i))), 20)).toBe(false);
  });
  test('a new video without any drawing layer needs two places', () => {
    const imgs = Array.from({ length: 19 }, (_, i) => ({ ...vid, kind: 'image' as const, id: 'i' + i }));
    expect(videoImportFits(base(imgs.map(({ frames: _f, ...l }) => l)), 20)).toBe(false);
    expect(videoImportFits(base(imgs.slice(1).map(({ frames: _f, ...l }) => l)), 20)).toBe(true);
  });
});
