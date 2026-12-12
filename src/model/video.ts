import { animOf, atFrame, fitVideoFrames, frameCount, isAnimated, isVideo } from './anim';
import { fitImageSize, placeSize, type PlaceMode } from './presets';
import { newId } from './project';
import type { AnimFps, DrawingLayer, Project, VideoLayer } from './types';

/** A new video layer for a clip of iw x ih whose frames are already stored as assets, fitted and centered. */
export function videoLayerFor(p: Project, iw: number, ih: number, frames: string[], mode: PlaceMode = 'original'): Omit<VideoLayer, 'id' | 'kind'> {
  const [w, h] = mode === 'original' ? fitImageSize(iw, ih, p.width, p.height) : (({ w, h }) => [w, h])(placeSize(iw, ih, p.width, p.height, mode));
  return {
    name: 'Video', visible: true, opacity: 1, asset: frames[0], frames, w, h,
    transform: [1, 0, 0, 1, (p.width - w) / 2, (p.height - h) / 2], boil: { type: 'none', strength: 0 }, posterize: 0,
  };
}

/** Whether a video import fits under `max` layers: it replaces any video, and adds a drawing layer when there is none. */
export function videoImportFits(p: Project, max: number): boolean {
  const need = (p.layers.some(isVideo) ? 0 : 1) + (p.layers.some((l) => l.kind === 'drawing') ? 0 : 1);
  return p.layers.length + need <= max;
}

/**
 * Adds a video at the bottom of the stack (replacing any video already there: one per drawing), with a drawing layer
 * above it to draw on. The animation takes the clip's fps and at least its length; a shorter clip holds its last frame.
 */
export function addVideoLayer(p: Project, layer: Omit<VideoLayer, 'id' | 'kind'>, fps: AnimFps): Project {
  const count = Math.max(frameCount(p), layer.frames.length);
  const frames = fitVideoFrames(layer.frames, count);
  const video: VideoLayer = { ...layer, id: newId(), kind: 'video', frames, asset: frames[0] };
  let layers = p.layers.filter((l) => !isVideo(l)).map((l) => {
    if (!isAnimated(l) || l.frames.length >= count) return l;
    const f = l.frames.slice();
    while (f.length < count) f.push([]);
    return { ...l, frames: f };
  });
  let target = layers.find((l): l is DrawingLayer => l.kind === 'drawing');
  if (!target) {
    target = { kind: 'drawing', id: newId(), name: `Layer ${layers.length + 1}`, visible: true, opacity: 1, items: [] };
    layers = [target, ...layers];
  }
  const active = layers.find((l): l is DrawingLayer => l.id === p.activeLayerId && l.kind === 'drawing') ?? target;
  // Tracing footage is frame-by-frame: the layer drawn on becomes animated. Like setAnimated, a drawing already on it
  // starts on every frame, so nothing disappears.
  if (count > 1 && !isAnimated(active)) {
    const frames = Array.from({ length: count }, () => active.items);
    layers = layers.map((l) => (l.id === active.id ? { ...active, items: [], frames } : l));
  }
  return {
    ...p,
    anim: { ...animOf(p), fps, count },
    layers: [video, ...layers],
    activeLayerId: active.id,
    updatedAt: Date.now(),
  };
}

/** Asset ids of the visible video frames shown at animation frame `cel`. */
export function videoAssetsAt(p: Project, cel: number): string[] {
  return atFrame(p, cel).layers.filter((l): l is VideoLayer => isVideo(l) && l.visible).map((l) => l.asset);
}
