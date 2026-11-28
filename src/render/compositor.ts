import { invert } from '../model/geometry';
import { splitRuns, type Run } from '../model/runs';
import type { BoilSetting, BoilType, Layer, Mat2D, Project } from '../model/types';
import type { AssetCache } from './brushes';
import {
  createImageTexture, createProgram, createTarget, cssColorPremultiplied, deleteTarget, getGL, uploadImage,
  type GL, type Program, type Target,
} from './gl';
import { RunRaster, runCacheKey } from './raster';
import { BOIL, BOIL_TYPES, FULLSCREEN_VS, LAYER_FS, QUAD_FS, QUAD_VS, boilFragment } from './shaders';
import type { View } from './view';

const BOIL_UNIFORMS = ['uTex', 'uInv', 'uSrcSize', 'uPost', 'uSeed', 'uStrength', 'uPhase', 'uOpacity'];

/** Stable hash of a string to 0..1000 (with a fractional part), so different runs boil differently. */
export function runHash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return ((h >>> 0) % 100000) / 100;
}

interface RunTex { tex: WebGLTexture; canvas: OffscreenCanvas | null; key: string }
interface LayerRun { run: Run; key: string; hash: number }
interface LayerState { raster: RunRaster; textures: Map<string, RunTex>; runs: LayerRun[] }

const IDENT3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

function mat3Of(m: Mat2D): Float32Array {
  return new Float32Array([m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1]);
}

/**
 * Renders a Project with its boil effects in WebGL2.
 * Everything depends only on the integer boil frame, so preview and export loop seamlessly.
 * The composite for a boil frame is cached, so panning/zooming between boil steps only redraws one quad.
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
  private composite: Target | null = null;
  private layerTarget: Target | null = null;
  private spareTextures: WebGLTexture[] = [];

  private composedFrame = -1;
  private dirty = true;
  private mipsValid = false;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = (this.gl = getGL(canvas));
    for (const t of BOIL_TYPES) this.boilProgs.set(t, createProgram(gl, FULLSCREEN_VS, boilFragment(t), BOIL_UNIFORMS));
    this.layerProg = createProgram(gl, FULLSCREEN_VS, LAYER_FS, ['uTex', 'uOpacity']);
    this.quadProg = createProgram(gl, QUAD_VS, QUAD_FS, ['uTex', 'uCanvasSize', 'uToClip']);
    this.vao = gl.createVertexArray()!;
  }

  setProject(p: Project, assets: AssetCache): void {
    if (this.disposed) return;
    const gl = this.gl;
    if (!this.project || this.project.width !== p.width || this.project.height !== p.height) this.resize(p.width, p.height);
    this.project = p;
    this.dirty = true;

    const liveLayers = new Set<string>();
    const liveAssets = new Set<string>();
    for (const layer of p.layers) {
      if (layer.kind === 'image') {
        liveAssets.add(layer.asset);
        if (!this.images.has(layer.asset)) {
          const bmp = assets.get(layer.asset);
          if (bmp) { const tex = createImageTexture(gl); uploadImage(gl, tex, bmp); this.images.set(layer.asset, tex); }
        }
        continue;
      }
      liveLayers.add(layer.id);
      let st = this.layers.get(layer.id);
      if (!st) { st = { raster: new RunRaster(p.width, p.height), textures: new Map(), runs: [] }; this.layers.set(layer.id, st); }
      const live = new Set<string>();
      st.runs = [];
      for (const run of splitRuns(layer.items)) {
        const key = runCacheKey(run, assets);
        const canvas = st.raster.canvasFor(run, assets);
        live.add(key);
        let rt = st.textures.get(key);
        if (!rt) { rt = { tex: this.allocTexture(), canvas: null, key: '' }; st.textures.set(key, rt); }
        if (rt.canvas !== canvas || rt.key !== key) { uploadImage(gl, rt.tex, canvas); rt.canvas = canvas; rt.key = key; }
        st.runs.push({ run, key, hash: runHash(run.ops[0].id) });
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
    if (this.dirty || boilFrame !== this.composedFrame) this.compose(boilFrame);

    const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, bw, bh);
    gl.disable(gl.BLEND);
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
    gl.bindTexture(gl.TEXTURE_2D, this.composite!.tex);
    let min: number = gl.LINEAR, mag: number = gl.LINEAR;
    if (v.scale < 0.999) {
      if (!this.mipsValid) { gl.generateMipmap(gl.TEXTURE_2D); this.mipsValid = true; }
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
    if (this.dirty || this.composedFrame < 0) this.compose(Math.max(0, this.composedFrame));
    const xi = Math.floor(x), yi = Math.floor(y);
    if (xi < 0 || yi < 0 || xi >= p.width || yi >= p.height) return [0, 0, 0, 0];
    const out = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.composite!.fbo);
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
    deleteTarget(gl, this.composite);
    deleteTarget(gl, this.layerTarget);
    this.composite = this.layerTarget = null;
    for (const prog of this.boilProgs.values()) gl.deleteProgram(prog.prog);
    this.boilProgs.clear();
    gl.deleteProgram(this.layerProg.prog);
    gl.deleteProgram(this.quadProg.prog);
    gl.deleteVertexArray(this.vao);
    this.project = null;
    this.disposed = true;
  }

  // ---- internals ----

  private resize(w: number, h: number): void {
    const gl = this.gl;
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (w > max || h > max) throw new Error(`Canvas ${w}x${h} exceeds this GPU's texture limit (${max})`);
    deleteTarget(gl, this.composite);
    deleteTarget(gl, this.layerTarget);
    this.layerTarget = null;
    this.composite = createTarget(gl, w, h, true);
    // Rasters and run textures are canvas-sized: drop them all.
    for (const st of this.layers.values()) for (const rt of st.textures.values()) gl.deleteTexture(rt.tex);
    this.layers.clear();
    for (const tex of this.spareTextures) gl.deleteTexture(tex);
    this.spareTextures = [];
  }

  private allocTexture(): WebGLTexture {
    return this.spareTextures.pop() ?? createImageTexture(this.gl);
  }

  private freeTexture(tex: WebGLTexture): void {
    if (this.spareTextures.length < 4) this.spareTextures.push(tex);
    else this.gl.deleteTexture(tex);
  }

  private compose(frame: number): void {
    const p = this.project!;
    const gl = this.gl;
    const comp = this.composite!;
    const frames = Math.max(1, Math.floor(p.timing.frames));
    const fi = ((Math.floor(frame) % frames) + frames) % frames;

    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, comp.fbo);
    gl.viewport(0, 0, comp.w, comp.h);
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
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.composedFrame = frame;
    this.dirty = false;
    this.mipsValid = false;
  }

  private drawLayer(layer: Layer, fi: number, frames: number, comp: Target): void {
    const gl = this.gl;
    const p = this.project!;
    if (layer.kind === 'image') {
      const tex = this.images.get(layer.asset);
      if (tex) this.boilPass(tex, layer.boil, fi, frames, runHash(layer.id), layer.opacity, mat3Of(invert(layer.transform)), layer.w, layer.h, layer.posterize);
      return;
    }
    const st = this.layers.get(layer.id);
    if (!st || st.runs.length === 0) return;
    // "Over" is associative, so an opaque layer (or a single run) can go straight into the composite.
    const direct = layer.opacity >= 1 || st.runs.length === 1;
    if (!direct) {
      this.layerTarget ??= createTarget(gl, comp.w, comp.h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.layerTarget.fbo);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    const runOpacity = direct ? layer.opacity : 1;
    for (const r of st.runs) {
      const rt = st.textures.get(r.key);
      if (rt) this.boilPass(rt.tex, r.run.boil, fi, frames, r.hash, runOpacity, IDENT3, p.width, p.height, 0);
    }
    if (!direct) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, comp.fbo);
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
    const prog = this.boilProgs.get(boil.type) ?? this.boilProgs.get('none')!;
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
