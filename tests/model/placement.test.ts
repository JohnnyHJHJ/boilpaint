import { describe, expect, test } from 'vitest';
import { matchCanvasSize, placeSize } from '../../src/model/presets';
import { dragCrop, fullCrop } from '../../src/model/crop';
import { imageEraseMatrix } from '../../src/model/image-erase';
import { apply } from '../../src/model/geometry';

describe('placeSize', () => {
  test('fit enlarges a small picture to touch the canvas, centered', () => {
    expect(placeSize(100, 50, 1920, 1080, 'fit')).toEqual({ w: 1920, h: 960, x: 0, y: 60 });
  });
  test('fit shrinks a big picture', () => {
    expect(placeSize(4000, 4000, 1080, 1920, 'fit')).toEqual({ w: 1080, h: 1080, x: 0, y: 420 });
  });
  test('fill covers the canvas, edges hang over', () => {
    expect(placeSize(100, 100, 1920, 1080, 'fill')).toEqual({ w: 1920, h: 1920, x: 0, y: -420 });
  });
  test('original never enlarges, only shrinks', () => {
    expect(placeSize(100, 50, 1920, 1080, 'original')).toEqual({ w: 100, h: 50, x: 910, y: 515 });
    expect(placeSize(3840, 2160, 1920, 1080, 'original')).toEqual({ w: 1920, h: 1080, x: 0, y: 0 });
  });
});

describe('matchCanvasSize', () => {
  test('long side 1920, shape kept', () => {
    expect(matchCanvasSize(4032, 3024)).toEqual([1920, 1440]);
    expect(matchCanvasSize(720, 1280)).toEqual([1080, 1920]);
    expect(matchCanvasSize(500, 500)).toEqual([1920, 1920]);
  });
  test('extreme shapes stay at least 16 px', () => {
    expect(matchCanvasSize(10000, 10)).toEqual([1920, 16]);
  });
});

describe('dragCrop', () => {
  const full = fullCrop(400, 300);
  test('full crop covers the picture', () => expect(full).toEqual({ x: 0, y: 0, w: 400, h: 300 }));
  test('dragging the top-left corner in shrinks it', () => {
    expect(dragCrop(full, 'nw', 50, 30, 400, 300)).toEqual({ x: 50, y: 30, w: 350, h: 270 });
  });
  test('an edge stops at the picture border', () => {
    expect(dragCrop(full, 'e', 100, 0, 400, 300)).toEqual(full);
  });
  test('an edge cannot pass the minimum size', () => {
    expect(dragCrop(full, 'w', 1000, 0, 400, 300)).toEqual({ x: 384, y: 0, w: 16, h: 300 });
  });
  test('moving keeps the size and stays inside', () => {
    const r = { x: 100, y: 100, w: 100, h: 100 };
    expect(dragCrop(r, 'move', 500, -500, 400, 300)).toEqual({ x: 300, y: 0, w: 100, h: 100 });
  });
});

describe('imageEraseMatrix', () => {
  test('maps canvas points onto bitmap pixels for a moved, scaled layer', () => {
    // a 200x100 bitmap drawn at 400x200, moved to (50, 60)
    const m = imageEraseMatrix([1, 0, 0, 1, 50, 60], 400, 200, 200, 100);
    expect(apply(m, 50, 60)).toEqual([0, 0]);
    expect(apply(m, 450, 260)).toEqual([200, 100]);
  });
  test('undoes a rotation', () => {
    const m = imageEraseMatrix([0, 1, -1, 0, 100, 0], 100, 50, 100, 50); // rotated 90°
    const [x, y] = apply(m, 100 - 10, 30);
    expect(x).toBeCloseTo(30); expect(y).toBeCloseTo(10);
  });
});

import { sampleSize } from '../../src/model/video-sampling';
import { videoLayerFor } from '../../src/model/video';
import { createProject } from '../../src/model/project';

describe('video placement', () => {
  test('frames are decoded no bigger than the source', () => {
    expect(sampleSize(640, 360, 0, 1920, 1080, 'fit')).toEqual([640, 360]);
    expect(sampleSize(3840, 2160, 0, 1920, 1080, 'fit')).toEqual([1920, 1080]);
  });
  test('fill decodes no bigger than the canvas long side', () => {
    expect(sampleSize(3840, 2160, 0, 1080, 1920, 'fill')).toEqual([1920, 1080]);
    expect(sampleSize(1280, 720, 0, 1080, 1920, 'fill')).toEqual([1280, 720]);
  });
  test('a small clip with fit fills the canvas width', () => {
    const p = createProject({ name: 'v', width: 1920, height: 1080, background: '#fff' });
    const l = videoLayerFor(p, 640, 360, ['a'], 'fit');
    expect([l.w, l.h, l.transform[4], l.transform[5]]).toEqual([1920, 1080, 0, 0]);
  });
  test('without a mode it behaves as before (never enlarged)', () => {
    const p = createProject({ name: 'v', width: 1920, height: 1080, background: '#fff' });
    expect(videoLayerFor(p, 640, 360, ['a']).w).toBe(640);
  });
});
