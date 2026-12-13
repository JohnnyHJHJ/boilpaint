import { expandStickers, stickerLoops } from './sticker';
import { loopVideoFrames, slowestBoil } from './timing';
import { VIDEO_FPS, type Anim, type AnimFps, type DrawingLayer, type FrameTag, type Item, type Layer, type Project, type VideoLayer } from './types';

export const ANIM_FPS: AnimFps[] = [2, 3, 4, 6, 8, 12, 24];
export const MAX_ANIM_FRAMES = 240;
export const DEFAULT_ANIM: Anim = { count: 1, fps: 8, onion: true };

const touch = (p: Project): Project => ({ ...p, updatedAt: Date.now() });

export const animOf = (p: Project): Anim => p.anim ?? DEFAULT_ANIM;
export const frameCount = (p: Project): number => Math.max(1, animOf(p).count);
export const isAnimated = (l: Layer): l is DrawingLayer & { frames: Item[][] } => l.kind === 'drawing' && Array.isArray(l.frames);
export const isVideo = (l: Layer): l is VideoLayer => l.kind === 'video';
/** Layers whose content changes per animation frame. */
const perFrame = (l: Layer) => isAnimated(l) || isVideo(l);
/** A video layer's frames padded with the last frame (or trimmed) to n. */
export function fitVideoFrames(frames: string[], n: number): string[] {
  const out = frames.slice(0, n);
  while (out.length < n) out.push(out[out.length - 1]);
  return out;
}

/** Video frames (at 24 fps) each drawing is held for. */
export const animHold = (a: Anim): number => Math.max(1, Math.round(VIDEO_FPS / a.fps));

/** Drawings shown in one pass: n, or 2n-2 in ping pong (there and back, the ends shown once). */
export function animSteps(a: Anim): number {
  const n = Math.max(1, a.count);
  return a.pingpong && n > 2 ? 2 * n - 2 : n;
}

/** Which animation frame shows at a given video frame. */
export function animFrameAt(videoFrame: number, a: Anim): number {
  const n = Math.max(1, a.count);
  const i = Math.floor(videoFrame / animHold(a)) % animSteps(a);
  return i < n ? i : 2 * n - 2 - i;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * The shortest export: whole loops of boil and animation, except when one pass of the animation is longer than the
 * boil loop (long animations, video). Then one pass, with the boil cut wherever it is; repeating the whole least
 * common multiple could mean minutes of video.
 */
export function exportLoopFrames(p: Project): number {
  const a = animOf(p);
  const anim = animSteps(a) * animHold(a);
  let n = a.count > 1 && anim > loopVideoFrames(p.timing, slowestBoil(p.layers)) ? anim : projectLoopFrames(p);
  // Animated stickers loop on their own: cover whole loops of each, unless that runs past STICKER_LOOP_CAP.
  for (const s of stickerLoops(p)) {
    const both = (n / gcd(n, s)) * s;
    if (both <= STICKER_LOOP_CAP) n = both;
    else n = Math.max(n, s);
  }
  return n;
}
/** Longest export loop (video frames) made to fit animated stickers: 30 s. */
export const STICKER_LOOP_CAP = 24 * 30;

/** True when exports repeat passes of the animation rather than whole boil loops. */
export const exportsByPass = (p: Project): boolean => exportLoopFrames(p) !== projectLoopFrames(p);

/**
 * The fps after undo/redo to `target`: fps is a setting and normally stays as it is now, but a video import set it as
 * part of the edit, so when the video layer differs the snapshot's fps comes back with it.
 */
export function undoFps(target: Project, current: Project): AnimFps {
  const vid = (p: Project) => p.layers.find(isVideo)?.id ?? null;
  return vid(target) !== vid(current) ? animOf(target).fps : animOf(current).fps;
}

/** Video frames after which both the boil and the animation are back where they started. */
export function projectLoopFrames(p: Project): number {
  const boil = loopVideoFrames(p.timing, slowestBoil(p.layers));
  const a = animOf(p);
  if (a.count <= 1) return boil;
  const anim = animSteps(a) * animHold(a);
  return (boil / gcd(boil, anim)) * anim;
}

/**
 * The project as seen at animation frame f: every animated layer's `items` is that frame's drawing.
 * Item arrays are shared, not copied, so renders cached per array stay valid.
 */
export function atFrame(p: Project, f: number): Project {
  if (!p.layers.some(perFrame)) return p;
  const n = frameCount(p);
  const i = ((f % n) + n) % n;
  return {
    ...p,
    layers: p.layers.map((l) => {
      if (isAnimated(l)) return { ...l, items: l.frames[i] ?? [] };
      if (isVideo(l)) return { ...l, asset: l.frames[Math.min(i, l.frames.length - 1)] };
      return l;
    }),
  };
}

/** Writes a frame view (from atFrame, then edited) back: each animated layer's `items` becomes its frame f. */
export function storeFrame(view: Project, f: number): Project {
  if (!view.layers.some(perFrame)) return view;
  return {
    ...view,
    layers: view.layers.map((l) => {
      if (isVideo(l)) return l.asset === l.frames[0] ? l : { ...l, asset: l.frames[0] };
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
export function insertFrame(p: Project, after: number, copy: boolean, activeLayerId: string, onlyLayer?: string): Project {
  const n = frameCount(p);
  const a = Math.max(0, Math.min(n - 1, after));
  return insertFrameAt(p, a + 1, copy ? a : null, activeLayerId, onlyLayer);
}

/** Inserts a frame at position `at` (0..count): blank, or a copy of frame `copyOf` (of every layer, or only of layer `onlyLayer`). */
export function insertFrameAt(p: Project, at: number, copyOf: number | null, activeLayerId: string, onlyLayer?: string): Project {
  const n = frameCount(p);
  if (n >= MAX_ANIM_FRAMES) return p;
  let q = p;
  const active = q.layers.find((l) => l.id === activeLayerId);
  if (active && active.kind === 'drawing' && !isAnimated(active)) q = setAnimated(q, active.id, true);
  const i = Math.max(0, Math.min(n, at));
  const a = animOf(q);
  const tags = a.tags ? spliced(a.tags, i, null) : undefined;
  return touch({
    ...q,
    anim: { ...a, count: n + 1, ...(tags ? { tags } : {}) },
    layers: q.layers.map((l) => {
      if (isVideo(l)) { const frames = l.frames.slice(); frames.splice(i, 0, frames[Math.max(0, i - 1)]); return { ...l, frames, asset: frames[0] }; } // footage holds
      if (!isAnimated(l)) return l;
      const frames = l.frames.slice();
      frames.splice(i, 0, copyOf === null || (onlyLayer !== undefined && l.id !== onlyLayer) ? [] : l.frames[copyOf] ?? []);
      return { ...l, frames };
    }),
  });
}

const spliced = <T>(xs: T[], at: number, v: T): T[] => { const c = xs.slice(); c.splice(at, 0, v); return c; };

/** The color tag on frame f, or null. */
export const frameTag = (p: Project, f: number): FrameTag | null => animOf(p).tags?.[f] ?? null;

/** Tags (or untags, with null) frame f. */
export function setFrameTag(p: Project, f: number, tag: FrameTag | null): Project {
  const n = frameCount(p);
  if (f < 0 || f >= n) return p;
  const tags = Array.from({ length: n }, (_, i) => animOf(p).tags?.[i] ?? null);
  tags[f] = tag;
  return touch({ ...p, anim: { ...animOf(p), tags } });
}

/** A copied frame: each animated layer's drawing at that frame, by layer id. */
export interface FrameClip { layers: Record<string, Item[]> }

export function copyFrame(p: Project, f: number): FrameClip {
  const layers: Record<string, Item[]> = {};
  for (const l of p.layers) if (isAnimated(l)) layers[l.id] = l.frames[f] ?? [];
  return { layers };
}

/** Replaces frame f of each animated layer the clip has with the copied drawing (other layers are left alone). */
export function pasteFrame(p: Project, f: number, clip: FrameClip): Project {
  if (f < 0 || f >= frameCount(p)) return p;
  return touch({
    ...p,
    layers: p.layers.map((l) => {
      const items = clip.layers[l.id];
      if (!items || !isAnimated(l)) return l;
      const frames = l.frames.slice();
      frames[f] = items;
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
    anim: { ...animOf(p), count: n - 1, ...(animOf(p).tags ? { tags: animOf(p).tags!.filter((_, i) => i !== f) } : {}) },
    layers: p.layers.map((l) => {
      if (isVideo(l)) { const frames = l.frames.filter((_, i) => i !== f); return { ...l, frames, asset: frames[0] }; }
      return isAnimated(l) ? { ...l, frames: l.frames.filter((_, i) => i !== f) } : l;
    }),
  });
}

/** Moves frame `from` to position `to` in every animated layer. */
export function moveFrame(p: Project, from: number, to: number): Project {
  const n = frameCount(p);
  if (from === to || from < 0 || to < 0 || from >= n || to >= n) return p;
  const a = animOf(p);
  let tags = a.tags;
  if (tags) { tags = Array.from({ length: n }, (_, i) => tags![i] ?? null); const [t] = tags.splice(from, 1); tags.splice(to, 0, t); }
  return touch({
    ...p,
    ...(tags ? { anim: { ...a, tags } } : {}),
    layers: p.layers.map((l) => {
      if (!perFrame(l)) return l;
      const frames: unknown[] = (l as { frames: unknown[] }).frames.slice();
      const [x] = frames.splice(from, 1);
      frames.splice(to, 0, x);
      return isVideo(l) ? { ...l, frames: frames as string[], asset: frames[0] as string } : { ...l, frames: frames as Item[][] };
    }),
  });
}

export function setAnim(p: Project, patch: Partial<Anim>): Project {
  return { ...p, anim: { ...animOf(p), ...patch } };
}

/** True when any frame of any layer has something on it. */
export function layerHasContent(l: Layer): boolean {
  if (l.kind !== 'drawing') return true;
  return l.items.length > 0 || (isAnimated(l) && l.frames.some((f) => f.length > 0));
}

/** Untrusted anim settings → valid ones; animated layers get exactly `count` frames. */
export function sanitizeAnim(p: Project): Project {
  const raw = (p as { anim?: Partial<Anim> }).anim;
  const animated = p.layers.filter(perFrame);
  if (!raw && !animated.length) return p;
  const count = Number.isInteger(raw?.count) ? Math.max(1, Math.min(MAX_ANIM_FRAMES, raw!.count!)) : 1;
  const fps = ANIM_FPS.includes(raw?.fps as AnimFps) ? (raw!.fps as AnimFps) : DEFAULT_ANIM.fps;
  const onion = typeof raw?.onion === 'boolean' ? raw.onion : DEFAULT_ANIM.onion;
  const TAGS: FrameTag[] = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'];
  const rawTags = (raw as { tags?: unknown } | undefined)?.tags;
  const tags = Array.isArray(rawTags)
    ? Array.from({ length: count }, (_, i) => (TAGS.includes(rawTags[i] as FrameTag) ? (rawTags[i] as FrameTag) : null))
    : undefined;
  const pingpong = raw?.pingpong === true;
  return {
    ...p,
    anim: { count, fps, onion, ...(tags ? { tags } : {}), ...(pingpong ? { pingpong } : {}) },
    layers: p.layers.map((l) => {
      if (isVideo(l)) { const frames = fitVideoFrames(l.frames, count); return { ...l, frames, asset: frames[0] }; }
      if (!isAnimated(l)) return l;
      const frames = l.frames.slice(0, count).map((f) => (Array.isArray(f) ? f : []));
      while (frames.length < count) frames.push([]);
      return { ...l, frames, items: [] };
    }),
  };
}

/**
 * What a frame's small picture depends on: each layer's visibility, opacity and what it shows at frame f (item arrays
 * and pictures compared by identity, so an unchanged frame keeps its picture). Pure.
 */
export function frameSig(p: Project, f: number): unknown[] {
  const sig: unknown[] = [p.background, p.width, p.height];
  const v = expandStickers(atFrame(p, f), f / animOf(p).fps);
  for (const l of v.layers) {
    sig.push(l.visible, l.opacity);
    if (l.kind === 'drawing') sig.push(l.items, l.shift?.[0], l.shift?.[1]);
    else if (l.kind === 'sticker') sig.push(l);
    else sig.push(l.asset, l.transform, l.w, l.h);
  }
  return sig;
}
export const sameSig = (a: unknown[] | undefined, b: unknown[]): boolean => !!a && a.length === b.length && a.every((x, i) => x === b[i]);
