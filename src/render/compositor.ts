import { layerBoilFrame, slowestBoil } from '../model/timing';
import { apply, invert, itemBounds } from '../model/geometry';
import { splitRuns, type Run } from '../model/runs';
import type { InsideBlend } from '../model/types';
import type { BoilSetting, BoilType, Layer, PictureLayer, Mat2D, Project } from '../model/types';
import { isPicture, type Item } from '../model/types';
import { bakeCap, planBake } from './bake';
import type { AssetCache } from './brushes';
import { drawOp, itemSpill, opItems } from './torn';
import {
  createCanvasTexture, createImageTexture, createProgram, createTarget, cssColorPremultiplied, deleteTarget, getGL,
  uploadBitmap, uploadRegion, uploadSub, type GL, type Program, type Target,
} from './gl';
import { RunRaster, runCacheKey, type Box } from './raster';
import { BOIL, BOIL_TYPES, FULLSCREEN_VS, LAYER_FS, MAX_STRENGTH, QUAD_FS, QUAD_VS, boilFragment, effectPad } from './shaders';
import type { View } from './view';
import { PAPER_TILE, paperOffset, paperScale, paperTile } from './paper';
import { idSeed, scanGrainOffset, scanOn, sheetPose, sheetSeed } from '../model/scan';
import { dustCanvas, tapeCanvas } from './scanbed';

/** Grain strength Print & scan uses when the drawing's paper is Plain. */
const SCAN_PLAIN_GRAIN = 35;
import type { PaperType } from '../model/types';

const BOIL_UNIFORMS = ['uTex', 'uInv', 'uSrcSize', 'uPost', 'uSeed', 'uStrength', 'uPhase', 'uOpacity'];

/** Flipbook budget: all boil frames' composites are cached while they fit in this many bytes. */
export const FLIPBOOK_BUDGET_BYTES = 256 * 1024 * 1024;
/** Memory for the drawings of animation frames not on screen, kept so playback doesn't redraw them each frame. */
export const CEL_CACHE_BYTES = 192 * 1024 * 1024;
/** Run textures kept for reuse after their run is pruned (each is canvas-sized). */
const SPARE_TEXTURES = 1;

/** Stable hash of a string to 0..1000 (with a fractional part), so different runs boil differently. */
export function runHash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return ((h >>> 0) % 100000) / 100;
}

function clampBox(x0: number, y0: number, x1: number, y1: number, w: number, h: number): Box | null {
  const b: Box = [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(w, Math.ceil(x1)), Math.min(h, Math.ceil(y1))];
  return b[2] > b[0] && b[3] > b[1] ? b : null;
}

/** Bounds a run's pass can touch: union of its draw items' bounds (scaled brush width included) plus how far its effect reaches. */
export function runBounds(run: Run, w: number, h: number): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [op, it] of run.ops.flatMap((o) => opItems(o).map((i) => [o, i] as const))) {
    const b = itemBounds(it);
    if (b.w <= 0 && b.h <= 0) continue; // no geometry
    const extra = itemSpill(op, it); // a scaled brush's extra width, stamp slop, shadows
    x0 = Math.min(x0, b.x - extra); y0 = Math.min(y0, b.y - extra);
    x1 = Math.max(x1, b.x + b.w + extra); y1 = Math.max(y1, b.y + b.h + extra);
  }
  if (x0 === Infinity) return null;
  const pad = effectPad(run.boil);
  return clampBox(x0 - pad, y0 - pad, x1 + pad, y1 + pad, w, h);
}

function imageBounds(l: PictureLayer, w: number, h: number): Box | null {
  const pts = [apply(l.transform, 0, 0), apply(l.transform, l.w, 0), apply(l.transform, 0, l.h), apply(l.transform, l.w, l.h)];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = effectPad(l.boil);
  return clampBox(Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad, w, h);
}

/** A run or image is still (no effect pass needed) when its type is 'none' or its strength is 0. */
function effectiveType(b: BoilSetting): BoilType {
  // An unknown type (a file from a newer version) draws still rather than failing.
  return b.type === 'none' || !(b.strength > 0) || !BOIL_TYPES.includes(b.type) ? 'none' : b.type;
}

/** A live run's GPU copy, keyed by its raster canvas; `key` is the run cache key it was last uploaded at. */
interface RunTex { tex: WebGLTexture; key: string }
interface LayerRun { run: Run; key: string; hash: number; bounds: Box | null }
/**
 * The bottom-most `keys.length` runs of a layer, pre-rendered with their effects once per boil frame
 * (targets[f] holds boil frame f). Their own rasters and textures are freed.
 */
interface Bake { keys: string[]; frames: number; targets: Target[]; bounds: Box | null }
interface LayerState {
  raster: RunRaster;
  /** By the run's canvas (or, once its canvas is dropped, by a token of its own). */
  textures: Map<object, RunTex>;
  /** Every run of the layer, bottom first; the first `bake.keys.length` are drawn from the bake. */
  runs: LayerRun[];
  bake: Bake | null;
  /** The item list and boil frame count it was last built from (an unchanged cel needs no rebuild). */
  items?: Item[];
  frames?: number;
  /** A cached cel not on show keeps only its GPU textures (its CPU rasters are dropped to fit more cels). */
  slim?: boolean;
  /** A fill's picture was still loading when it was built (so it is built again, not skipped, until it is not). */
  missing?: boolean;
}

const unionBox = (a: Box | null, b: Box | null): Box | null =>
  !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
/** One cached composite. `frame` is the boil frame index it holds, -1 = stale. */
interface Slot { target: Target; frame: number; mips: boolean }

const IDENT3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
const NO_BOIL: BoilSetting = { type: 'none', strength: 0 };

function mat3Of(m: Mat2D): Float32Array {
  return new Float32Array([m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1]);
}

/**
 * Renders a Project with its boil effects in WebGL2.
 * Everything depends only on the integer boil frame index, so preview and export loop seamlessly.
 * Composites are cached as a flipbook (one per boil frame index) while they fit FLIPBOOK_BUDGET_BYTES,
 * so steady playback and pan/zoom are a single textured quad; setProject invalidates the flipbook.
 * Beyond the budget only one composite is kept and each boil step recomposes.
 * A drawing layer with more than RUN_BUDGET runs bakes its oldest runs (see planBake), so memory and frame cost
 * stay flat however many boil settings were used.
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
  private shownFrame = new Map<string, string>(); // video layer id -> asset id of the last frame it showed
  private slots: Slot[] = [];
  private flipbook = false;
  private layerTarget: Target | null = null;
  private spareTextures: WebGLTexture[] = [];

  private lastFrame = 0; // boil frame index last rendered
  private paper: { type: PaperType; tex: WebGLTexture } | null = null; // the paper tile on the GPU
  private celUse = new Map<string, number>(); // layer state key -> last use (higher = newer), for animation frames
  private useClock = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = (this.gl = getGL(canvas));
    for (const t of BOIL_TYPES) this.boilProgs.set(t, createProgram(gl, FULLSCREEN_VS, boilFragment(t), BOIL_UNIFORMS));
    this.layerProg = createProgram(gl, FULLSCREEN_VS, LAYER_FS, ['uTex', 'uOpacity']);
    this.quadProg = createProgram(gl, QUAD_VS, QUAD_FS, ['uTex', 'uCanvasSize', 'uToClip', 'uPaper', 'uPaperK', 'uPaperOff', 'uPaperSize', 'uScanK', 'uSheet', 'uSheetOn', 'uEdge', 'uBed', 'uDust', 'uDustOn', 'uTape', 'uTapeOn']);
    this.vao = gl.createVertexArray()!;
  }

  /** Number of composites currently cached (for diagnostics/tests). */
  get cachedFrames(): number {
    return this.slots.filter((s) => s.frame >= 0).length;
  }

  /** True once the GL context is lost (Android drops background contexts): nothing renders until a new Compositor. */
  isLost(): boolean {
    return this.gl.isContextLost();
  }

  setProject(p: Project, assets: AssetCache): void {
    if (this.disposed) return;
    const gl = this.gl;
    if (!this.project || this.project.width !== p.width || this.project.height !== p.height) this.resize(p.width, p.height);
    this.project = p;
    this.configureSlots(p);
    for (const s of this.slots) s.frame = -1; // any change invalidates the flipbook
    const frames = Math.max(1, Math.floor(p.timing.frames));

    const liveLayers = new Set<string>();
    const liveAssets = new Set<string>();
    const animated = new Map<string, number>(); // animated layer id -> frame count
    for (const layer of p.layers) {
      if (!layer.visible) continue; // hidden layers hold no rasters or textures; showing one rebuilds it
      if (layer.kind === 'sticker') continue; // callers expand stickers first (expandStickers)
      if (isPicture(layer)) {
        liveAssets.add(layer.asset);
        if (!this.images.has(layer.asset)) {
          const bmp = assets.get(layer.asset);
          if (bmp) { const tex = createImageTexture(gl); uploadBitmap(gl, tex, bmp); this.images.set(layer.asset, tex); }
        }
        if (layer.kind === 'video') {
          // A video frame still decoding: keep showing the last frame this layer had instead of a blank flash.
          const prev = this.shownFrame.get(layer.id);
          if (this.images.has(layer.asset)) this.shownFrame.set(layer.id, layer.asset);
          else if (prev && this.images.has(prev)) liveAssets.add(prev);
        }
        continue;
      }
      const key = Compositor.stateKey(layer);
      liveLayers.add(key);
      if (layer.frames) { animated.set(layer.id, layer.frames.length); this.celUse.set(key, ++this.useClock); }
      let st = this.layers.get(key);
      if (!st) { st = { raster: new RunRaster(p.width, p.height), textures: new Map(), runs: [], bake: null }; this.layers.set(key, st); }
      if (!Compositor.upToDate(st, layer.items, frames)) this.updateLayer(st, layer.items, frames, assets);
    }
    // Other frames of animated layers stay cached (most recently shown first), as GPU textures only, while they fit
    // CEL_CACHE_BYTES (at least 2).
    const texBytes = p.width * p.height * 4;
    const spare: string[] = [];
    for (const key of this.layers.keys()) {
      if (liveLayers.has(key)) continue;
      const [id, cel] = key.split('#');
      if (cel !== undefined && +cel < (animated.get(id) ?? 0)) spare.push(key);
    }
    spare.sort((a, b) => (this.celUse.get(b) ?? 0) - (this.celUse.get(a) ?? 0));
    const keep = new Set<string>();
    let bytes = 0;
    for (const key of spare) {
      const st = this.layers.get(key)!;
      bytes += Math.max(1, st.textures.size + (st.bake?.targets.length ?? 0)) * texBytes;
      if (keep.size >= 2 && bytes > CEL_CACHE_BYTES) break;
      keep.add(key);
      if (!st.slim) {
        // Drop the canvases (the textures keep the picture): re-key each texture by a token so nothing holds them.
        st.raster.clear();
        st.textures = new Map([...st.textures.values()].map((rt) => [{}, rt]));
        st.slim = true;
      }
    }
    for (const [key, st] of this.layers) {
      if (liveLayers.has(key) || keep.has(key)) continue;
      this.freeLayer(st);
      this.layers.delete(key);
      this.celUse.delete(key);
    }
    for (const [id, tex] of this.images) if (!liveAssets.has(id)) { gl.deleteTexture(tex); this.images.delete(id); }
  }

  /**
   * Builds the animated layers of another frame (the next one, during playback) without showing it: their strokes are
   * drawn and uploaded now, in the spare time between frames, so switching to that frame later is quick. It stays in
   * the frame cache like a frame that was shown.
   */
  prepare(p: Project, assets: AssetCache): void {
    const shown = this.project;
    if (this.disposed || !shown || p.width !== shown.width || p.height !== shown.height) return;
    const frames = Math.max(1, Math.floor(p.timing.frames));
    this.project = p; // updateLayer and bake read the size and paper from here
    try {
      for (const layer of p.layers) {
        if (!layer.visible || layer.kind !== 'drawing' || !layer.frames) continue;
        const key = Compositor.stateKey(layer);
        this.celUse.set(key, ++this.useClock);
        let st = this.layers.get(key);
        if (!st) { st = { raster: new RunRaster(p.width, p.height), textures: new Map(), runs: [], bake: null }; this.layers.set(key, st); }
        if (!Compositor.upToDate(st, layer.items, frames)) this.updateLayer(st, layer.items, frames, assets);
      }
    } finally {
      this.project = shown;
    }
  }

  /**
   * Frees every raster, texture, bake and composite but keeps the programs and the GL context (e.g. while an export
   * needs the memory). The canvas keeps showing its last frame; the next setProject rebuilds everything.
   */
  suspend(): void {
    if (this.disposed) return;
    this.releaseAll();
    this.project = null;
  }

  /**
   * Render boil frame `boilFrame`. view = null draws the full canvas 1:1 (export); otherwise the artboard is drawn
   * through the view. `cel` is the animation frame shown (Print & scan picks each frame's sheet from it); `sheet`
   * shifts and tilts that sheet (playback and export only, so drawing always lines up with the pen).
   */
  render(boilFrame: number, view: View | null, opts: { cel?: number; sheet?: boolean } = {}): void {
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
    // Paper and Print & scan are laid over the artboard here, after compositing: the eyedropper (readPixel) still sees
    // the true colors. Print & scan on Plain paper still gets a light Sketch grain.
    const scan = scanOn(p) ? p.scan! : null;
    const bfi = fi % Math.max(1, Math.floor(p.timing.frames)); // the boil frame (fi is a step of a possibly longer loop)
    const seed = sheetSeed(opts.cel ?? 0, bfi, p.anim?.count ?? 1);
    const paperOn = !!p.paper && p.paper.strength > 0;
    const paper = paperOn ? this.paperTexture(p.paper!.type) : scan ? this.paperTexture('sketch') : null;
    gl.uniform1f(q.u.uPaperK, paper ? (paperOn ? Math.min(100, p.paper!.strength) : SCAN_PLAIN_GRAIN) / 100 : 0);
    gl.uniform1f(q.u.uScanK, scan ? Math.min(100, scan.strength) / 100 : 0);
    const sheetOn = !!scan && !!opts.sheet;
    gl.uniform1f(q.u.uSheetOn, sheetOn ? 1 : 0);
    if (scan) {
      const pose = sheetOn ? sheetPose(seed, scan.strength, p.width, p.height) : { dx: 0, dy: 0, rot: 0 };
      gl.uniform4f(q.u.uSheet, Math.cos(pose.rot), Math.sin(pose.rot), pose.dx, pose.dy);
      gl.uniform1f(q.u.uEdge, scan.edge ? 0.004 * Math.max(p.width, p.height) : 0);
      const bg = cssColorPremultiplied(p.background);
      gl.uniform3f(q.u.uBed, bg[0] * 0.88, bg[1] * 0.88, bg[2] * 0.88);
    }
    // Dust, hairs and tape: pictures made once per drawing and size (they stay put from frame to frame).
    const dust = scan?.dust ? this.bedTexture('dust', p) : null, tape = scan?.tape ? this.bedTexture('tape', p) : null;
    gl.uniform1f(q.u.uDustOn, dust ? 1 : 0);
    gl.uniform1f(q.u.uTapeOn, tape ? 1 : 0);
    const blank = !dust || !tape ? this.blank() : null; // made first: making it binds on the active unit (0, rebound below)
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, dust ?? blank);
    gl.uniform1i(q.u.uDust, 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, tape ?? blank);
    gl.uniform1i(q.u.uTape, 3);
    gl.activeTexture(gl.TEXTURE0);
    if (paper) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, paper);
      gl.uniform1i(q.u.uPaper, 1);
      const [ox, oy] = scan ? scanGrainOffset(seed) : paperOffset(bfi, p.paper!.moves);
      const k = paperScale(p.width, p.height);
      gl.uniform2f(q.u.uPaperOff, ox * k, oy * k);
      gl.uniform1f(q.u.uPaperSize, PAPER_TILE * k);
      gl.activeTexture(gl.TEXTURE0);
    }
    // Making the paper texture (first use of a kind) binds it on unit 0: put the artboard back.
    gl.bindTexture(gl.TEXTURE_2D, slot.target.tex);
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
    this.releaseAll();
    for (const prog of this.boilProgs.values()) gl.deleteProgram(prog.prog);
    this.boilProgs.clear();
    if (this.paper) { gl.deleteTexture(this.paper.tex); this.paper = null; }
    if (this.blankTex) { gl.deleteTexture(this.blankTex); this.blankTex = null; }
    gl.deleteProgram(this.layerProg.prog);
    gl.deleteProgram(this.quadProg.prog);
    gl.deleteVertexArray(this.vao);
    this.project = null;
    this.disposed = true;
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // free the context slot now (Android caps live contexts)
  }

  // ---- internals ----

  private bedTex = new Map<'dust' | 'tape', { key: string; tex: WebGLTexture }>();
  private blankTex: WebGLTexture | null = null;
  /** A 1x1 see-through texture, bound to the dust and tape units when they are off (a sampler should never see none). */
  private blank(): WebGLTexture {
    if (this.blankTex) return this.blankTex;
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.blankTex = tex;
    return tex;
  }
  /** The dust-and-hair or tape picture for this drawing, made on first use. */
  private bedTexture(kind: 'dust' | 'tape', p: Project): WebGLTexture | null {
    const key = `${p.id}|${p.width}x${p.height}`;
    const hit = this.bedTex.get(kind);
    if (hit?.key === key) return hit.tex;
    const gl = this.gl;
    if (hit) { gl.deleteTexture(hit.tex); this.bedTex.delete(kind); }
    let pic: OffscreenCanvas;
    try { pic = (kind === 'dust' ? dustCanvas : tapeCanvas)(idSeed(p.id), p.width, p.height); } catch { return null; }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.bedTex.set(kind, { key, tex });
    return tex;
  }

  /** The paper tile as a repeating, mipmapped texture (one kind kept at a time). */
  private paperTexture(type: PaperType): WebGLTexture | null {
    if (this.paper?.type === type) return this.paper.tex;
    const gl = this.gl;
    if (this.paper) gl.deleteTexture(this.paper.tex);
    this.paper = null;
    let tile: OffscreenCanvas;
    try { tile = paperTile(type); } catch { return null; }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tile);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.paper = { type, tex };
    return tex;
  }

  /** Cache key of a drawing layer's render state: animated layers have one per frame (found by its item list). */
  private static stateKey(layer: Layer): string {
    if (layer.kind !== 'drawing' || !layer.frames) return layer.id;
    const i = layer.frames.indexOf(layer.items);
    return `${layer.id}#${i < 0 ? 'x' : i}`;
  }

  /** Boil steps in one loop: the boil frames, times the slowest layer's factor. */
  private static cycle(p: Project): number {
    return Math.max(1, Math.floor(p.timing.frames)) * slowestBoil(p.layers);
  }

  private frameIndex(frame: number): number {
    const n = Compositor.cycle(this.project!);
    return ((Math.floor(frame) % n) + n) % n;
  }

  /** Bytes of one composite including its mip chain. */
  private static compositeBytes(w: number, h: number): number {
    return Math.ceil((w * h * 4 * 4) / 3);
  }

  /** Decide flipbook vs single composite for this project; allocate slots lazily, free extras. */
  private configureSlots(p: Project): void {
    const steps = Compositor.cycle(p);
    this.flipbook = steps * Compositor.compositeBytes(p.width, p.height) <= FLIPBOOK_BUDGET_BYTES;
    const want = this.flipbook ? steps : 1;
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
    // Composites, rasters, run textures and bakes are canvas-sized: drop them all (image textures are not).
    const images = this.images;
    this.images = new Map();
    this.releaseAll();
    this.images = images;
  }

  /** Deletes all per-project GPU and raster memory (not the programs). */
  private releaseAll(): void {
    const gl = this.gl;
    for (const st of this.layers.values()) this.freeLayer(st, true);
    this.layers.clear();
    this.celUse.clear();
    for (const tex of this.images.values()) gl.deleteTexture(tex);
    this.images.clear();
    for (const b of this.bedTex.values()) gl.deleteTexture(b.tex);
    this.bedTex.clear();
    for (const tex of this.spareTextures) gl.deleteTexture(tex);
    this.spareTextures = [];
    for (const s of this.slots) deleteTarget(gl, s.target);
    this.slots = [];
    deleteTarget(gl, this.layerTarget);
    this.layerTarget = null;
  }

  private freeLayer(st: LayerState, hard = false): void {
    for (const rt of st.textures.values()) { if (hard) this.gl.deleteTexture(rt.tex); else this.freeTexture(rt.tex); }
    st.textures.clear();
    st.raster.clear();
    this.dropBake(st);
    st.runs = [];
  }

  private dropBake(st: LayerState): void {
    if (!st.bake) return;
    for (const t of st.bake.targets) deleteTarget(this.gl, t);
    st.bake = null;
  }

  /** A slimmed cel built from these same items needs nothing: its textures already show them. */
  private static upToDate(st: LayerState, items: Item[], frames: number): boolean {
    return !!st.slim && !st.missing && st.items === items && st.frames === frames;
  }

  /**
   * Rasterizes and uploads a drawing layer's live runs, and bakes its oldest runs when it is over the run budget.
   * A run unchanged since a slimmed build keeps its texture as is (its canvas was dropped; nothing is redrawn).
   */
  private updateLayer(st: LayerState, items: Item[], frames: number, assets: AssetCache): void {
    const gl = this.gl;
    const p = this.project!;
    const prevRuns = new Map(st.runs.map((r) => [r.key, r]));
    const keyed = splitRuns(items).map((run) => ({ run, key: runCacheKey(run, assets) }));
    const firstBlend = keyed.findIndex((r) => r.run.blend);
    const plan = planBake(st.bake, keyed.map((r) => r.key), frames, undefined, bakeCap(keyed.length, firstBlend));

    const liveKeys = new Set<string>();
    const liveCanvases = new Set<object>();
    const kept = new Map<string, [object, RunTex]>(); // textures whose canvas was dropped, by the run they show
    for (const [k, rt] of st.textures) if (!(k instanceof OffscreenCanvas)) kept.set(rt.key, [k, rt]);
    const next: LayerRun[] = [];
    for (let i = 0; i < keyed.length; i++) {
      const { run, key } = keyed[i];
      const prev = prevRuns.get(key);
      const hash = runHash(run.ops[0].id);
      if (i < plan.count) { // baked: no raster or texture of its own
        next.push({ run, key, hash, bounds: prev ? prev.bounds : runBounds(run, p.width, p.height) });
        continue;
      }
      const keep = prev ? kept.get(key) : undefined;
      if (keep) { liveCanvases.add(keep[0]); next.push({ run, key, hash, bounds: prev!.bounds }); continue; }
      // Live run: an append-only change draws and uploads just the new ops.
      const e = st.raster.entryFor(run, assets);
      liveKeys.add(key);
      liveCanvases.add(e.canvas);
      let rt = st.textures.get(e.canvas);
      if (!rt) { rt = { tex: this.allocTexture(), key: '' }; st.textures.set(e.canvas, rt); }
      const extended = e.baseKey !== null && rt.key === e.baseKey; // the texture holds the canvas from before the append
      let bounds: Box | null;
      if (prev) bounds = prev.bounds;
      else if (extended && prevRuns.has(e.baseKey!)) {
        const d = e.dirty, pad = effectPad(run.boil);
        bounds = unionBox(prevRuns.get(e.baseKey!)!.bounds, d ? clampBox(d[0] - pad, d[1] - pad, d[2] + pad, d[3] + pad, p.width, p.height) : null);
      } else bounds = runBounds(run, p.width, p.height);
      if (rt.key !== key) {
        const d = e.dirty;
        if (!extended) uploadSub(gl, rt.tex, e.canvas);
        else if (d && (d[2] - d[0]) * (d[3] - d[1]) < (p.width * p.height) / 2) uploadRegion(gl, rt.tex, e.canvas, d);
        else if (d) uploadSub(gl, rt.tex, e.canvas);
        // else: the new ops are all off the canvas, nothing to upload
        rt.key = key;
      }
      next.push({ run, key, hash, bounds });
    }

    if (plan.count === 0) this.dropBake(st);
    else if (!st.bake || plan.from < plan.count) this.bake(st, next.slice(0, plan.count), plan.from, frames, assets);

    st.runs = next;
    st.items = items;
    st.frames = frames;
    st.slim = false;
    st.missing = keyed.some((r) => r.run.ops.some((o) => o.kind === 'fill' && !assets.get(o.mask)));
    st.raster.prune(liveKeys);
    for (const [canvas, rt] of st.textures) if (!liveCanvases.has(canvas)) { this.freeTexture(rt.tex); st.textures.delete(canvas); }
  }

  /**
   * Draws runs[from..] into the layer's bake with their boil effect, once per boil frame; from = 0 starts it afresh.
   * Baked runs are the bottom-most runs, so drawing them first keeps the drawing order. A run that still has a live
   * texture (it was a live run until now) is drawn from it; others are rasterized one at a time into a scratch canvas.
   */
  private bake(st: LayerState, runs: LayerRun[], from: number, frames: number, assets: AssetCache): void {
    const gl = this.gl;
    const p = this.project!;
    if (from === 0 || !st.bake || st.bake.frames !== frames) {
      this.dropBake(st);
      const targets: Target[] = [];
      for (let f = 0; f < frames; f++) targets.push(createTarget(gl, p.width, p.height));
      st.bake = { keys: [], frames, targets, bounds: null };
      from = 0;
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      for (const t of targets) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.clear(gl.COLOR_BUFFER_BIT); }
    }
    const bk = st.bake;
    const liveTex = new Map<string, WebGLTexture>();
    for (const rt of st.textures.values()) liveTex.set(rt.key, rt.tex);
    let scratch: OffscreenCanvas | null = null;
    let scratchTex: WebGLTexture | null = null;

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, p.width, p.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    for (let i = from; i < runs.length; i++) {
      const r = runs[i];
      bk.keys.push(r.key);
      if (!r.bounds) continue;
      let tex = liveTex.get(r.key);
      if (!tex) {
        scratch ??= new OffscreenCanvas(p.width, p.height);
        const ctx = scratch.getContext('2d')!;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.clearRect(0, 0, p.width, p.height);
        for (const op of r.run.ops) drawOp(ctx, op, assets);
        scratchTex ??= this.allocTexture();
        uploadSub(gl, scratchTex, scratch);
        tex = scratchTex;
      }
      for (let f = 0; f < frames; f++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, bk.targets[f].fbo);
        this.scissor(r.bounds);
        this.boilPass(tex, r.run.boil, f, frames, r.hash, 1, IDENT3, p.width, p.height, 0, r.run.blend);
      }
      bk.bounds = unionBox(bk.bounds, r.bounds);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (scratchTex) this.freeTexture(scratchTex);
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

  private drawLayer(layer: Layer, step: number, frames: number, comp: Target): void {
    const gl = this.gl;
    const p = this.project!;
    let fi = layer.kind === 'drawing' ? layerBoilFrame(step, layer.boilSpeed, frames) : step % frames;
    if (isPicture(layer)) {
      const tex = this.images.get(layer.asset) ?? (layer.kind === 'video' ? this.images.get(this.shownFrame.get(layer.id) ?? '') : undefined);
      const b = imageBounds(layer, p.width, p.height);
      if (!tex || !b) return;
      this.scissor(b);
      this.boilPass(tex, layer.boil, fi, frames, runHash(layer.id), layer.opacity, mat3Of(invert(layer.transform)), layer.w, layer.h, layer.posterize);
      return;
    }
    const st = this.layers.get(Compositor.stateKey(layer));
    if (!st) return;
    // A sticker piece on a path is drawn moved (its textures stay as drawn, so a new step costs no redraw).
    const [dx, dy] = layer.kind === 'drawing' && layer.shift ? layer.shift : [0, 0];
    const moved = dx !== 0 || dy !== 0;
    const at = (b: Box | null): Box | null => (!b || !moved ? b : clampBox(b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy, p.width, p.height));
    const inv = moved ? new Float32Array([1, 0, 0, 0, 1, 0, -dx, -dy, 1]) : IDENT3;
    const baked = st.bake && at(st.bake.bounds) ? st.bake : null;
    const texByKey = new Map<string, WebGLTexture>();
    for (const rt of st.textures.values()) texByKey.set(rt.key, rt.tex);
    const runs = st.runs.slice(st.bake ? st.bake.keys.length : 0).filter((r) => at(r.bounds) && texByKey.has(r.key));
    const passes = runs.length + (baked ? 1 : 0);
    if (passes === 0) return;
    // "Over" is associative, so an opaque layer (or a single pass) can go straight into the composite.
    const direct = layer.opacity >= 1 || passes === 1;
    let union: Box | null = null;
    if (!direct) {
      this.layerTarget ??= createTarget(gl, comp.w, comp.h);
      union = runs.reduce<Box | null>((u, r) => unionBox(u, at(r.bounds)), baked ? at(baked.bounds) : null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.layerTarget.fbo);
      this.scissor(union!);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    const runOpacity = direct ? layer.opacity : 1;
    if (baked) {
      // The baked runs, already boiled for this frame: a straight copy, under the live runs.
      this.scissor(at(baked.bounds)!);
      const bakeTex = baked.targets[fi % baked.targets.length].tex;
      if (moved) this.boilPass(bakeTex, NO_BOIL, fi, frames, 0, runOpacity, inv, p.width, p.height, 0);
      else {
        const lp = this.layerProg;
        gl.useProgram(lp.prog);
        gl.bindTexture(gl.TEXTURE_2D, bakeTex);
        gl.uniform1i(lp.u.uTex, 0);
        gl.uniform1f(lp.u.uOpacity, runOpacity);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
    for (const r of runs) {
      this.scissor(at(r.bounds)!);
      this.boilPass(texByKey.get(r.key)!, r.run.boil, fi, frames, r.hash, runOpacity, inv, p.width, p.height, 0, r.run.blend);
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
    inv: Float32Array, srcW: number, srcH: number, posterize: number, blend?: InsideBlend): void {
    const gl = this.gl;
    if (blend && blend !== 'normal') {
      // A torn two-tone middle over what is under it (premultiplied color; alpha always composites as "over").
      // Overlay can't read the color under it here: it is drawn as half multiply, then half screen.
      const passes: Array<[InsideBlend, number]> = blend === 'overlay' ? [['multiply', 0.5], ['screen', 0.5]] : [[blend, 1]];
      for (const [b, k] of passes) {
        if (b === 'multiply') {
          // premultiplied multiply = Cs*Cd + Cs*(1-Ad) + Cd*(1-As): over a see-through spot it is the color itself
          gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
          this.boilPass(tex, boil, fi, frames, hash, opacity * k, inv, srcW, srcH, posterize);
          gl.blendFuncSeparate(gl.ONE_MINUS_DST_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        } else if (b === 'screen') gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        else gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this.boilPass(tex, boil, fi, frames, hash, opacity * k, inv, srcW, srcH, posterize);
      }
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      return;
    }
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
    gl.uniform1f(u.uStrength, Math.max(0, Math.min(MAX_STRENGTH, boil.strength)) / 100);
    gl.uniform1f(u.uPhase, fi / frames);
    gl.uniform1f(u.uOpacity, opacity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
