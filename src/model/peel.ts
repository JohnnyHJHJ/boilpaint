import { drawingLayer, newId } from './project';
import type { DrawingLayer, EraseItem, Item, Project, ShapeItem, StrokeItem } from './types';

/** Masking tape: a stroke, or a straight line laid with the Shapes tool. */
const isTape = (it: Item): it is StrokeItem | ShapeItem => (it.kind === 'stroke' || (it.kind === 'shape' && it.shape === 'line')) && it.brush === 'masking';
const tapePoints = (t: StrokeItem | ShapeItem): number[] => (t.kind === 'stroke' ? t.points.slice() : [...t.a, ...t.b]);

/** The items a drawing layer shows on frame `cel` (its own list when it isn't animated). */
const itemsOn = (l: DrawingLayer, cel: number): Item[] => (l.frames ? l.frames[cel] ?? [] : l.items);

/** True when the layer has masking tape on frame `cel` that can be peeled. Pure. */
export function hasTape(p: Project, layerId: string, cel: number): boolean {
  const l = p.layers.find((x) => x.id === layerId);
  return l?.kind === 'drawing' && itemsOn(l, cel).some(isTape);
}

/**
 * Peels the masking tape off a layer on frame `cel` (on the whole project, not a frame view): the tape goes, and the
 * paint put down after it is cut away along the tape's outline, while what was under the tape stays. When something
 * was drawn before the tape, the paint from the tape on moves to a new layer just above (so the cut can't reach what
 * was under it). Pure; unchanged when there is no tape.
 */
export function peelTape(p: Project, layerId: string, cel: number): Project {
  const idx = p.layers.findIndex((x) => x.id === layerId);
  const l = p.layers[idx];
  if (!l || l.kind !== 'drawing') return p;
  const items = itemsOn(l, cel);
  const first = items.findIndex(isTape);
  if (first < 0) return p;
  const under = items.slice(0, first);
  const after = items.slice(first);
  const cuts: EraseItem[] = after.filter(isTape).map((t) => ({
    id: newId(), kind: 'erase', size: t.size, points: tapePoints(t), transform: t.transform, tape: t.seed,
  }));
  // Erasers used after the tape still erase what was under it, so they stay below with it.
  const keptErase = after.filter((it) => it.kind === 'erase');
  const peeled = [...after.filter((it) => !isTape(it)), ...cuts];
  const put = (layer: DrawingLayer, list: Item[]): DrawingLayer => layer.frames
    ? { ...layer, frames: layer.frames.map((f, i) => (i === cel ? list : f)) }
    : { ...layer, items: list };
  if (under.length === 0) {
    return { ...p, updatedAt: Date.now(), layers: p.layers.map((x, i) => (i === idx ? put(l, peeled) : x)) };
  }
  const base = drawingLayer(`${l.name} (peeled)`);
  const top: DrawingLayer = l.frames
    ? { ...base, items: [], frames: l.frames.map((_, i) => (i === cel ? peeled : [])), ...(l.boilSpeed ? { boilSpeed: l.boilSpeed } : {}) }
    : { ...base, items: peeled, ...(l.boilSpeed ? { boilSpeed: l.boilSpeed } : {}) };
  const shown = { ...top, opacity: l.opacity, visible: l.visible };
  const layers = [...p.layers.slice(0, idx), put(l, [...under, ...keptErase]), shown, ...p.layers.slice(idx + 1)];
  return { ...p, updatedAt: Date.now(), layers };
}
