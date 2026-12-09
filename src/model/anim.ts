import { loopVideoFrames } from './timing';
import { VIDEO_FPS, type Anim, type AnimFps, type DrawingLayer, type Item, type Layer, type Project } from './types';

export const ANIM_FPS: AnimFps[] = [2, 3, 4, 6, 8, 12, 24];
export const MAX_ANIM_FRAMES = 48;
export const DEFAULT_ANIM: Anim = { count: 1, fps: 8, onion: true };

const touch = (p: Project): Project => ({ ...p, updatedAt: Date.now() });

export const animOf = (p: Project): Anim => p.anim ?? DEFAULT_ANIM;
export const frameCount = (p: Project): number => Math.max(1, animOf(p).count);
export const isAnimated = (l: Layer): l is DrawingLayer & { frames: Item[][] } => l.kind === 'drawing' && Array.isArray(l.frames);

/** Video frames (at 24 fps) each drawing is held for. */
export const animHold = (a: Anim): number => Math.max(1, Math.round(VIDEO_FPS / a.fps));

/** Which animation frame shows at a given video frame. */
export function animFrameAt(videoFrame: number, a: Anim): number {
  const n = Math.max(1, a.count);
  return Math.floor(videoFrame / animHold(a)) % n;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Video frames after which both the boil and the animation are back where they started. */
export function projectLoopFrames(p: Project): number {
  const boil = loopVideoFrames(p.timing);
  const a = animOf(p);
  if (a.count <= 1) return boil;
  const anim = a.count * animHold(a);
  return (boil / gcd(boil, anim)) * anim;
}

/**
 * The project as seen at animation frame f: every animated layer's `items` is that frame's drawing.
 * Item arrays are shared, not copied, so renders cached per array stay valid.
 */
export function atFrame(p: Project, f: number): Project {
  if (!p.layers.some(isAnimated)) return p;
  const n = frameCount(p);
  const i = ((f % n) + n) % n;
  return { ...p, layers: p.layers.map((l) => (isAnimated(l) ? { ...l, items: l.frames[i] ?? [] } : l)) };
}

/** Writes a frame view (from atFrame, then edited) back: each animated layer's `items` becomes its frame f. */
export function storeFrame(view: Project, f: number): Project {
  if (!view.layers.some(isAnimated)) return view;
  return {
    ...view,
    layers: view.layers.map((l) => {
      if (!isAnimated(l)) return l;
      const frames = l.frames.slice();
      frames[f] = l.items;
      return { ...l, frames, items: [] };
    }),
  };
}

/** Makes a drawing layer animated (its drawing is copied onto every frame) or still (it keeps frame `keep`). */
export function setAnimated(p: Project, layerId: string, on: boolean, keep = 0): Project {
  const n = frameCount(p);
  return touch({
    ...p,
    layers: p.layers.map((l) => {
      if (l.id !== layerId || l.kind !== 'drawing') return l;
      if (on && !isAnimated(l)) return { ...l, frames: Array.from({ length: n }, () => l.items), items: [] };
      if (!on && isAnimated(l)) { const { frames, ...rest } = l; return { ...rest, items: frames[keep] ?? [] }; }
      return l;
    }),
  });
}

/**
 * Inserts a frame after `after`: blank, or a copy of frame `after`. The layer being drawn on becomes animated if it
 * wasn't (so adding frame 2 "just works"); still layers stay the same on every frame.
 */
export function insertFrame(p: Project, after: number, copy: boolean, activeLayerId: string): Project {
  const n = frameCount(p);
  if (n >= MAX_ANIM_FRAMES) return p;
  let q = p;
  const active = q.layers.find((l) => l.id === activeLayerId);
  if (active && active.kind === 'drawing' && !isAnimated(active)) q = setAnimated(q, active.id, true);
  const at = Math.max(0, Math.min(n - 1, after)) + 1;
  return touch({
    ...q,
    anim: { ...animOf(q), count: n + 1 },
    layers: q.layers.map((l) => {
      if (!isAnimated(l)) return l;
      const frames = l.frames.slice();
      frames.splice(at, 0, copy ? frames[at - 1] ?? [] : []);
      return { ...l, frames };
    }),
  });
}

/** Removes frame f from every animated layer (never the last frame). */
export function deleteFrame(p: Project, f: number): Project {
  const n = frameCount(p);
  if (n <= 1 || f < 0 || f >= n) return p;
  return touch({
    ...p,
    anim: { ...animOf(p), count: n - 1 },
    layers: p.layers.map((l) => (isAnimated(l) ? { ...l, frames: l.frames.filter((_, i) => i !== f) } : l)),
  });
}

/** Moves frame `from` to position `to` in every animated layer. */
export function moveFrame(p: Project, from: number, to: number): Project {
  const n = frameCount(p);
  if (from === to || from < 0 || to < 0 || from >= n || to >= n) return p;
  return touch({
    ...p,
    layers: p.layers.map((l) => {
      if (!isAnimated(l)) return l;
      const frames = l.frames.slice();
      const [x] = frames.splice(from, 1);
      frames.splice(to, 0, x);
      return { ...l, frames };
    }),
  });
}

export function setAnim(p: Project, patch: Partial<Anim>): Project {
  return { ...p, anim: { ...animOf(p), ...patch } };
}

/** True when any frame of any layer has something on it. */
export function layerHasContent(l: Layer): boolean {
  if (l.kind === 'image') return true;
  return l.items.length > 0 || (isAnimated(l) && l.frames.some((f) => f.length > 0));
}

/** Untrusted anim settings → valid ones; animated layers get exactly `count` frames. */
export function sanitizeAnim(p: Project): Project {
  const raw = (p as { anim?: Partial<Anim> }).anim;
  const animated = p.layers.filter(isAnimated);
  if (!raw && !animated.length) return p;
  const count = Number.isInteger(raw?.count) ? Math.max(1, Math.min(MAX_ANIM_FRAMES, raw!.count!)) : 1;
  const fps = ANIM_FPS.includes(raw?.fps as AnimFps) ? (raw!.fps as AnimFps) : DEFAULT_ANIM.fps;
  const onion = typeof raw?.onion === 'boolean' ? raw.onion : DEFAULT_ANIM.onion;
  return {
    ...p,
    anim: { count, fps, onion },
    layers: p.layers.map((l) => {
      if (!isAnimated(l)) return l;
      const frames = l.frames.slice(0, count).map((f) => (Array.isArray(f) ? f : []));
      while (frames.length < count) frames.push([]);
      return { ...l, frames, items: [] };
    }),
  };
}
