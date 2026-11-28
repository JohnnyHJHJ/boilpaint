import { fitImageSize } from './presets';
import { DEFAULT_TIMING } from './timing';
import type { DrawingLayer, ImageLayer, Item, Layer, Project } from './types';

export function newId(): string {
  return crypto.randomUUID();
}

const touch = (p: Project): Project => ({ ...p, updatedAt: Date.now() });

export function getLayer(p: Project, id: string): Layer | undefined {
  return p.layers.find((l) => l.id === id);
}

function drawingLayer(name: string): DrawingLayer {
  return { kind: 'drawing', id: newId(), name, visible: true, opacity: 1, items: [] };
}

export function createProject(opts: { name: string; width: number; height: number; background: string }): Project {
  const layer = drawingLayer('Layer 1');
  const now = Date.now();
  return {
    id: newId(), name: opts.name, width: opts.width, height: opts.height, background: opts.background,
    timing: { ...DEFAULT_TIMING }, layers: [layer], activeLayerId: layer.id, createdAt: now, updatedAt: now,
  };
}

export function addDrawingLayer(p: Project, aboveId?: string): Project {
  const layer = drawingLayer(`Layer ${p.layers.length + 1}`);
  const at = p.layers.findIndex((l) => l.id === (aboveId ?? p.activeLayerId));
  const index = at < 0 ? p.layers.length : at + 1;
  const layers = [...p.layers.slice(0, index), layer, ...p.layers.slice(index)];
  return touch({ ...p, layers, activeLayerId: layer.id });
}

export function addImageLayer(p: Project, layer: Omit<ImageLayer, 'id' | 'kind'>): Project {
  const l: ImageLayer = { ...layer, id: newId(), kind: 'image' };
  const at = p.layers.findIndex((x) => x.id === p.activeLayerId);
  const index = at < 0 ? p.layers.length : at + 1;
  return touch({ ...p, layers: [...p.layers.slice(0, index), l, ...p.layers.slice(index)], activeLayerId: l.id });
}

/** A new image layer for a picture of iw x ih (already stored as `assetId`), fitted and centered on the canvas. */
export function imageLayerFor(p: Project, iw: number, ih: number, assetId: string): Omit<ImageLayer, 'id' | 'kind'> {
  const [w, h] = fitImageSize(iw, ih, p.width, p.height);
  return {
    name: `Image ${p.layers.filter((l) => l.kind === 'image').length + 1}`, visible: true, opacity: 1, asset: assetId, w, h,
    transform: [1, 0, 0, 1, (p.width - w) / 2, (p.height - h) / 2], boil: { type: 'boil', strength: 50 }, posterize: 0,
  };
}

export function removeLayer(p: Project, id: string): Project {
  const idx = p.layers.findIndex((l) => l.id === id);
  if (idx < 0 || p.layers.length <= 1) return p;
  const layers = p.layers.filter((l) => l.id !== id);
  const activeLayerId = p.activeLayerId === id ? layers[Math.max(0, idx - 1)].id : p.activeLayerId;
  return touch({ ...p, layers, activeLayerId });
}

export function moveLayer(p: Project, id: string, toIndex: number): Project {
  const from = p.layers.findIndex((l) => l.id === id);
  if (from < 0) return p;
  const to = Math.max(0, Math.min(p.layers.length - 1, toIndex));
  if (to === from) return p;
  const layers = p.layers.filter((l) => l.id !== id);
  layers.splice(to, 0, p.layers[from]);
  return touch({ ...p, layers });
}

export function duplicateLayer(p: Project, id: string): Project {
  const idx = p.layers.findIndex((l) => l.id === id);
  if (idx < 0) return p;
  const src = p.layers[idx];
  const copy: Layer = { ...src, id: newId(), name: `${src.name} copy` };
  const layers = [...p.layers.slice(0, idx + 1), copy, ...p.layers.slice(idx + 1)];
  return touch({ ...p, layers, activeLayerId: copy.id });
}

export function mergeDown(p: Project, id: string): Project {
  const idx = p.layers.findIndex((l) => l.id === id);
  if (idx < 1) return p;
  const upper = p.layers[idx], lower = p.layers[idx - 1];
  if (upper.kind !== 'drawing' || lower.kind !== 'drawing') return p;
  const merged: DrawingLayer = { ...lower, items: [...lower.items, ...upper.items] };
  const layers = [...p.layers.slice(0, idx - 1), merged, ...p.layers.slice(idx + 1)];
  return touch({ ...p, layers, activeLayerId: merged.id });
}

export function updateLayer(p: Project, id: string, patch: Partial<Layer>): Project {
  if (!getLayer(p, id)) return p;
  return touch({ ...p, layers: p.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l)) });
}

function editItems(p: Project, layerId: string, fn: (items: Item[]) => Item[]): Project {
  const layer = getLayer(p, layerId);
  if (!layer || layer.kind !== 'drawing') return p;
  const next: DrawingLayer = { ...layer, items: fn(layer.items) };
  return touch({ ...p, layers: p.layers.map((l) => (l === layer ? next : l)) });
}

export function appendItem(p: Project, layerId: string, item: Item): Project {
  return editItems(p, layerId, (items) => [...items, item]);
}

export function updateItems(p: Project, layerId: string, ids: string[], fn: (it: Item) => Item): Project {
  const set = new Set(ids);
  return editItems(p, layerId, (items) => items.map((it) => (set.has(it.id) ? fn(it) : it)));
}

export function removeItems(p: Project, layerId: string, ids: string[]): Project {
  const set = new Set(ids);
  return editItems(p, layerId, (items) => items.filter((it) => !set.has(it.id)));
}
