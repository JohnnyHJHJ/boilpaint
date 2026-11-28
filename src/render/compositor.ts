import { apply, invert, itemBounds } from '../model/geometry';
import { splitRuns, type Run } from '../model/runs';
import type { BoilSetting, BoilType, ImageLayer, Layer, Mat2D, Project } from '../model/types';
import type { AssetCache } from './brushes';
import {
  createCanvasTexture, createImageTexture, createProgram, createTarget, cssColorPremultiplied, deleteTarget, getGL,
  uploadBitmap, uploadSub, type GL, type Program, type Target,
} from './gl';
import { RunRaster, runCacheKey } from './raster';
import { BOIL, BOIL_TYPES, FULLSCREEN_VS, LAYER_FS, QUAD_FS, QUAD_VS, boilFragment } from './shaders';
import type { View } from './view';

const BOIL_UNIFORMS = ['uTex', 'uInv', 'uSrcSize', 'uPost', 'uSeed', 'uStrength', 'uPhase', 'uOpacity'];

/** Flipbook budget: all boil frames' composites are cached while they fit in this many bytes. */
export const FLIPBOOK_BUDGET_BYTES = 256 * 1024 * 1024;
/** Extra pixels around a run's drawn bounds that its effect can reach (displacement + glow radius + sparkle arm). */
export const EFFECT_PAD = 20;
/** Run textures kept for reuse after their run is pruned (each is canvas-sized). */
const SPARE_TEXTURES = 1;

/** Stable hash of a string to 0..1000 (with a fractional part), so different runs boil differently. */
export function runHash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return ((h >>> 0) % 100000) / 100;
}

type Box = [number, number, number, number]; // x0 y0 x1 y1, integer canvas px, x1/y1 exclusive

function clampBox(x0: number, y0: number, x1: number, y1: number, w: number, h: number): Box | null {
  const b: Box = [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(w, Math.ceil(x1)), Math.min(h, Math.ceil(y1))];
  return b[2] > b[0] && b[3] > b[1] ? b : null;
}

/** Bounds a run's pass can touch: union of its draw items' bounds (scaled brush width included) plus EFFECT_PAD. */
export function runBounds(run: Run, w: number, h: number): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of run.ops) {
    if (it.kind === 'erase') continue;
    const b = itemBounds(it);
    if (b.w <= 0 && b.h <= 0) continue; // no geometry
    // itemBounds pads by size/2 in item space; a scaling transform widens the brush too.
    const t = it.transform;
    const sc = Math.max(Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3]));
    const extra = it.kind === 'fill' ? 0 : Math.max(0, sc - 1) * (it.size / 2) + 2; // +2: brush stamp slop
    x0 = Math.min(x0, b.x - extra); y0 = Math.min(y0, b.y - extra);
    x1 = Math.max(x1, b.x + b.w + extra); y1 = Math.max(y1, b.y + b.h + extra);
  }
  if (x0 === Infinity) return null;
  return clampBox(x0 - EFFECT_PAD, y0 - EFFECT_PAD, x1 + EFFECT_PAD, y1 + EFFECT_PAD, w, h);
}

function imageBounds(l: ImageLayer, w: number, h: number): Box | null {
  const pts = [apply(l.transform, 0, 0), apply(l.transform, l.w, 0), apply(l.transform, 0, l.h), apply(l.transform, l.w, l.h)];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return clampBox(Math.min(...xs) - EFFECT_PAD, Math.min(...ys) - EFFECT_PAD, Math.max(...xs) + EFFECT_PAD, Math.max(...ys) + EFFECT_PAD, w, h);
}

/** A run or image is still (no effect pass needed) when its type is 'none' or its strength is 0. */
function effectiveType(b: BoilSetting): BoilType {
  return b.type === 'none' || !(b.strength > 0) ? 'none' : b.type;
}

interface RunTex { tex: WebGLTexture; canvas: OffscreenCanvas | null; key: string }
interface LayerRun { run: Run; key: string; hash: number; bounds: Box | null }
interface LayerState { raster: RunRaster; textures: Map<string, RunTex>; runs: LayerRun[] }
/** One cached composite. `frame` is the boil frame index it holds, -1 = stale. */
interface Slot { target: Target; frame: number; mips: boolean }

const IDENT3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

function mat3Of(m: Mat2D): Float32Array {
  return new Float32Array([m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1]);
}

/**
 * Renders a Project with its boil effects in WebGL2.
 * Everything depends only on the integer boil frame index, so preview and export loop seamlessly.
 * Composites are cached as a flipbook (one per boil frame index) while they fit FLIPBOOK_BUDGET_BYTES,
 * so steady playback and pan/zoom are a single textured quad; setProject invalidates the flipbook.
 * Beyond the budget only one composite is kept and each boil step recomposes.
 */
export class Compositor {
  private gl: GL;
  private boilProgs = new Map<BoilType, Program>();
  private layerProg: Program;
  private quadProg: Program;
  private vao: WebGLVertexArrayObject;

  private project: Project | null = null;
  private layers = new Map<string, LayerState>();
  private images = new Map<string, WebGLTexture>(); // asset id -> texture
  private slots: Slot[] = [];
  private flipbook = false;
  private layerTarget: Target | null = null;
  private spareTextures: WebGLTexture[] = [];

  private lastFrame = 0; // boil frame index last rendered
  private disposed = false;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = (this.gl = getGL(canvas));
    for (const t of BOIL_TYPES) this.boilProgs.set(t, createProgram(gl, FULLSCREEN_VS, boilFragment(t), BOIL_UNIFORMS));
    this.layerProg = createProgram(gl, FULLSCREEN_VS, LAYER_FS, ['uTex', 'uOpacity']);
    this.quadProg = createProgram(gl, QUAD_VS, QUAD_FS, ['uTex', 'uCanvasSize', 'uToClip']);
    this.vao = gl.createVertexArray()!;
  }

  /** Number of composites currently cached (for diagnostics/tests). */
  get cachedFrames(): number {
    return this.slots.filter((s) => s.frame >= 0).length;
  }

  setProject(p: Project, assets: AssetCache): void {
    if (this.disposed) return;
    const gl = this.gl;
    if (!this.project || this.project.width !== p.width || this.project.height !== p.height) this.resize(p.width, p.height);
    this.project = p;
    this.configureSlots(p);
    for (const s of this.slots) s.frame = -1; // any change invalidates the flipbook

    const liveLayers = new Set<string>();
    const liveAssets = new Set<string>();
    for (const layer of p.layers) {
      if (layer.kind === 'image') {
        liveAssets.add(layer.asset);
        if (!this.images.has(layer.asset)) {
          const bmp = assets.get(layer.asset);
          if (bmp) { const tex = createImageTexture(gl); uploadBitmap(gl, tex, bmp); this.images.set(layer.asset, tex); }
        }
        continue;
      }
      liveLayers.add(layer.id);
      let st = this.layers.get(layer.id);
      if (!st) { st = { raster: new RunRaster(p.width, p.height), textures: new Map(), runs: [] }; this.layers.set(layer.id, st); }
      const live = new Set<string>();
      const prevRuns = new Map(st.runs.map((r) => [r.key, r]));
      st.runs = [];
      for (const run of splitRuns(layer.items)) {
        const key = runCacheKey(run, assets);
        const canvas = st.raster.canvasFor(run, assets);
        live.add(key);
        let rt = st.textures.get(key);
        if (!rt) { rt = { tex: this.allocTexture(), canvas: null, key: '' }; st.textures.set(key, rt); }
        if (rt.canvas !== canvas || rt.key !== key) { uploadSub(gl, rt.tex, canvas); rt.canvas = canvas; rt.key = key; }
        const prev = prevRuns.get(key);
        const bounds = prev ? prev.bounds : runBounds(run, p.width, p.height);
        st.runs.push({ run, key, hash: runHash(run.ops[0].id), bounds });
      }
      st.raster.prune(live);
      for (const [key, rt] of st.textures) if (!live.has(key)) { this.freeTexture(rt.tex); st.textures.delete(key); }
    }
    for (const [id, st] of this.layers) {
      if (liveLayers.has(id)) continue;
      for (const rt of st.textures.values()) this.freeTexture(rt.tex);
      st.raster.prune(new Set());
      this.layers.delete(id);
    }
    for (const [id, tex] of this.images) if (!liveAssets.has(id)) { gl.deleteTexture(tex); this.images.delete(id); }
  }

  /** Render boil frame `boilFrame`. view = null draws the full canvas 1:1 (export); otherwise the artboard is drawn through the view. */
  render(boilFrame: number, view: View | null): void {
    const p = this.project;
    if (!p || this.disposed) return;
    const gl = this.gl;
    const fi = this.frameIndex(boilFrame);
    const slot = this.ensureComposed(fi);
    this.lastFrame = fi;

    const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, bw, bh);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const v: View = view ?? { scale: 1, tx: 0, ty: 0, rotation: 0 };
    const c = Math.cos(v.rotation) * v.scale, s = Math.sin(v.rotation) * v.scale;
    // canvas px -> screen px -> clip (y flipped: screen top = clip +1). Column-major mat3.
    const kx = 2 / bw, ky = -2 / bh;
    const toClip = new Float32Array([
      c * kx, s * ky, 0,
      -s * kx, c * ky, 0,
      v.tx * kx - 1, v.ty * ky + 1, 1,
    ]);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, slot.target.tex);
    let min: number = gl.LINEAR, mag: number = gl.LINEAR;
    if (v.scale < 0.999) {
      if (!slot.mips) { gl.generateMipmap(gl.TEXTURE_2D); slot.mips = true; }
      min = gl.LINEAR_MIPMAP_LINEAR;
    } else if (v.scale >= 2) {
      min = mag = gl.NEAREST; // crisp pixels when zoomed in
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);

    const q = this.quadProg;
    gl.useProgram(q.prog);
    gl.uniform1i(q.u.uTex, 0);
    gl.uniform2f(q.u.uCanvasSize, p.width, p.height);
    gl.uniformMatrix3fv(q.u.uToClip, false, toClip);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Composited artboard pixel at canvas (x, y) for the last rendered boil frame, unpremultiplied 0..255. */
  readPixel(x: number, y: number): [number, number, number, number] {
    const p = this.project;
    if (!p || this.disposed) return [0, 0, 0, 0];
    const gl = this.gl;
    const xi = Math.floor(x), yi = Math.floor(y);
    if (xi < 0 || yi < 0 || xi >= p.width || yi >= p.height) return [0, 0, 0, 0];
    const slot = this.ensureComposed(this.frameIndex(this.lastFrame)); // timing may have changed since
    const out = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, slot.target.fbo);
    gl.readPixels(xi, yi, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out); // texel row = canvas row (top-down)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const a = out[3];
    if (a === 0) return [0, 0, 0, 0];
    const un = (n: number) => Math.min(255, Math.round((n * 255) / a));
    return [un(out[0]), un(out[1]), un(out[2]), a];
  }

  dispose(): void {
    if (this.disposed) return;
    const gl = this.gl;
    for (const st of this.layers.values()) {
      for (const rt of st.textures.values()) gl.deleteTexture(rt.tex);
      st.raster.prune(new Set());
    }
    this.layers.clear();
    for (const tex of this.images.values()) gl.deleteTexture(tex);
    this.images.clear();
    for (const tex of this.spareTextures) gl.deleteTexture(tex);
    this.spareTextures = [];
    for (const s of this.slots) deleteTarget(gl, s.target);
    this.slots = [];
    deleteTarget(gl, this.layerTarget);
    this.layerTarget = null;
    for (const prog of this.boilProgs.values()) gl.deleteProgram(prog.prog);
    this.boilProgs.clear();
    gl.deleteProgram(this.layerProg.prog);
    gl.deleteProgram(this.quadProg.prog);
    gl.deleteVertexArray(this.vao);
    this.project = null;
    this.disposed = true;
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // free the context slot now (Android caps live contexts)
  }

  // ---- internals ----

  private frameIndex(frame: number): number {
    const frames = Math.max(1, Math.floor(this.project!.timing.frames));
    return ((Math.floor(frame) % frames) + frames) % frames;
  }

  /** Bytes of one composite including its mip chain. */
  private static compositeBytes(w: number, h: number): number {
    return Math.ceil((w * h * 4 * 4) / 3);
  }

  /** Decide flipbook vs single composite for this project; allocate slots lazily, free extras. */
  private configureSlots(p: Project): void {
    const frames = Math.max(1, Math.floor(p.timing.frames));
    this.flipbook = frames * Compositor.compositeBytes(p.width, p.height) <= FLIPBOOK_BUDGET_BYTES;
    const want = this.flipbook ? frames : 1;
    while (this.slots.length > want) deleteTarget(this.gl, this.slots.pop()!.target);
  }

  private slotFor(fi: number): Slot {
    const idx = this.flipbook ? fi : 0;
    let s = this.slots[idx];
    if (!s) {
      const p = this.project!;
      while (this.slots.length <= idx) this.slots.push({ target: createTarget(this.gl, p.width, p.height, true), frame: -1, mips: false });
      s = this.slots[idx];
    }
    return s;
  }

  private ensureComposed(fi: number): Slot {
    const slot = this.slotFor(fi);
    if (slot.frame !== fi) this.compose(fi, slot);
    return slot;
  }

  private resize(w: number, h: number): void {
    const gl = this.gl;
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (w > max || h > max) throw new Error(`Canvas ${w}x${h} exceeds this GPU's texture limit (${max})`);
    for (const s of this.slots) deleteTarget(gl, s.target);
    this.slots = [];
    deleteTarget(gl, this.layerTarget);
    this.layerTarget = null;
    // Rasters and run textures are canvas-sized: drop them all.
    for (const st of this.layers.values()) for (const rt of st.textures.values()) gl.deleteTexture(rt.tex);
    this.layers.clear();
    for (const tex of this.spareTextures) gl.deleteTexture(tex);
    this.spareTextures = [];
  }

  private allocTexture(): WebGLTexture {
    const p = this.project!;
    return this.spareTextures.pop() ?? createCanvasTexture(this.gl, p.width, p.height);
  }

  private freeTexture(tex: WebGLTexture): void {
    if (this.spareTextures.length < SPARE_TEXTURES) this.spareTextures.push(tex);
    else this.gl.deleteTexture(tex);
  }

  private compose(fi: number, slot: Slot): void {
    const p = this.project!;
    const gl = this.gl;
    const comp = slot.target;
    const frames = Math.max(1, Math.floor(p.timing.frames));

    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, comp.fbo);
    gl.viewport(0, 0, comp.w, comp.h);
    gl.disable(gl.SCISSOR_TEST);
    const bg = cssColorPremultiplied(p.background);
    gl.clearColor(bg[0], bg[1], bg[2], bg[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);

    for (const layer of p.layers) { // bottom to top
      if (!layer.visible || layer.opacity <= 0) continue;
      this.drawLayer(layer, fi, frames, comp);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    slot.frame = fi;
    slot.mips = false;
  }

  private scissor(b: Box): void {
    this.gl.enable(this.gl.SCISSOR_TEST);
    // Render targets store canvas row y at texel row y, so canvas y is the window y here.
    this.gl.scissor(b[0], b[1], b[2] - b[0], b[3] - b[1]);
  }

  private drawLayer(layer: Layer, fi: number, frames: number, comp: Target): void {
    const gl = this.gl;
    const p = this.project!;
    if (layer.kind === 'image') {
      const tex = this.images.get(layer.asset);
      const b = imageBounds(layer, p.width, p.height);
      if (!tex || !b) return;
      this.scissor(b);
      this.boilPass(tex, layer.boil, fi, frames, runHash(layer.id), layer.opacity, mat3Of(invert(layer.transform)), layer.w, layer.h, layer.posterize);
      return;
    }
    const st = this.layers.get(layer.id);
    if (!st) return;
    const runs = st.runs.filter((r) => r.bounds);
    if (runs.length === 0) return;
    // "Over" is associative, so an opaque layer (or a single run) can go straight into the composite.
    const direct = layer.opacity >= 1 || runs.length === 1;
    let union: Box | null = null;
    if (!direct) {
      this.layerTarget ??= createTarget(gl, comp.w, comp.h);
      union = runs.reduce<Box>((u, r) => [Math.min(u[0], r.bounds![0]), Math.min(u[1], r.bounds![1]), Math.max(u[2], r.bounds![2]), Math.max(u[3], r.bounds![3])], [...runs[0].bounds!]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.layerTarget.fbo);
      this.scissor(union);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    const runOpacity = direct ? layer.opacity : 1;
    for (const r of runs) {
      const rt = st.textures.get(r.key);
      if (!rt) continue;
      this.scissor(r.bounds!);
      this.boilPass(rt.tex, r.run.boil, fi, frames, r.hash, runOpacity, IDENT3, p.width, p.height, 0);
    }
    if (!direct) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, comp.fbo);
      this.scissor(union!);
      const lp = this.layerProg;
      gl.useProgram(lp.prog);
      gl.bindTexture(gl.TEXTURE_2D, this.layerTarget!.tex);
      gl.uniform1i(lp.u.uTex, 0);
      gl.uniform1f(lp.u.uOpacity, layer.opacity);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  private boilPass(tex: WebGLTexture, boil: BoilSetting, fi: number, frames: number, hash: number, opacity: number,
    inv: Float32Array, srcW: number, srcH: number, posterize: number): void {
    const gl = this.gl;
    // Still runs skip the effect: the 'none' program is a straight (transformed, posterized) copy.
    const prog = this.boilProgs.get(effectiveType(boil))!;
    gl.useProgram(prog.prog);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const u = prog.u;
    gl.uniform1i(u.uTex, 0);
    gl.uniformMatrix3fv(u.uInv, false, inv);
    gl.uniform2f(u.uSrcSize, srcW, srcH);
    gl.uniform1f(u.uPost, posterize > 1 ? posterize : 0);
    gl.uniform1f(u.uSeed, fi * BOIL.seedStep + hash);
    gl.uniform1f(u.uStrength, Math.max(0, Math.min(100, boil.strength)) / 100);
    gl.uniform1f(u.uPhase, fi / frames);
    gl.uniform1f(u.uOpacity, opacity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
