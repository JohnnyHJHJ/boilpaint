/** Small WebGL2 helpers shared by the compositor. */

export type GL = WebGL2RenderingContext;

export function getGL(canvas: HTMLCanvasElement | OffscreenCanvas): GL {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
  }) as GL | null;
  if (!gl) throw new Error('WebGL2 is not available');
  return gl;
}

function compile(gl: GL, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('Shader compile failed: ' + log);
  }
  return sh;
}

export interface Program {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

export function createProgram(gl: GL, vs: string, fs: string, uniforms: string[]): Program {
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, v);
  gl.attachShader(prog, f);
  gl.linkProgram(prog);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error('Program link failed: ' + log);
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const name of uniforms) u[name] = gl.getUniformLocation(prog, name);
  return { prog, u };
}

function setSampling(gl: GL, filter: number): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

/** A texture for image sources (canvas / bitmap); content comes from uploadImage. */
export function createImageTexture(gl: GL): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  setSampling(gl, gl.LINEAR);
  return tex;
}

/** An immutable RGBA8 w×h texture, refilled with uploadSub (no reallocation per upload). */
export function createCanvasTexture(gl: GL, w: number, h: number): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
  setSampling(gl, gl.LINEAR);
  return tex;
}

function setUnpack(gl: GL): void {
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
}

/**
 * Upload a canvas (2D canvas / OffscreenCanvas) with premultiplied alpha, rows top-down
 * (texel row 0 = image top row). The unpack flags are honored for canvas sources.
 * Do NOT pass an ImageBitmap here: WebGL ignores the unpack flags for bitmaps (their
 * createImageBitmap options decide) — use uploadBitmap.
 */
export function uploadImage(gl: GL, tex: WebGLTexture, src: OffscreenCanvas | HTMLCanvasElement): void {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  setUnpack(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
}

/** Refill a texture made by createCanvasTexture with a same-size canvas (texSubImage2D, no reallocation). */
export function uploadSub(gl: GL, tex: WebGLTexture, src: OffscreenCanvas | HTMLCanvasElement): void {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  setUnpack(gl);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
}

let regionCanvas: OffscreenCanvas | null = null;

/**
 * Refill only box [x0, y0, x1, y1) of a createCanvasTexture texture from the same box of a same-size canvas.
 * The box is copied into a box-sized canvas first (an exact premultiplied copy), so no sub-rectangle unpack is needed.
 */
export function uploadRegion(gl: GL, tex: WebGLTexture, src: OffscreenCanvas, box: [number, number, number, number]): void {
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return;
  regionCanvas ??= new OffscreenCanvas(w, h);
  if (regionCanvas.width !== w || regionCanvas.height !== h) { regionCanvas.width = w; regionCanvas.height = h; }
  const g = regionCanvas.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'copy';
  g.drawImage(src, x0, y0, w, h, 0, 0, w, h);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  setUnpack(gl);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, gl.RGBA, gl.UNSIGNED_BYTE, regionCanvas);
}

/**
 * Upload an ImageBitmap as premultiplied, top-down texels regardless of how the bitmap was decoded.
 * Contract: assets should come from decodeBitmap (premultiplied, no colorspace conversion, no orientation
 * change), but because WebGL ignores UNPACK_* flags for bitmaps and createImageBitmap's 'default' options are
 * implementation-defined, we don't rely on it: the bitmap is drawn into a 2D canvas (which composites any
 * bitmap correctly) and that canvas is uploaded with UNPACK_PREMULTIPLY_ALPHA = true. One copy per asset,
 * done once per asset id.
 */
export function uploadBitmap(gl: GL, tex: WebGLTexture, bmp: ImageBitmap): void {
  const c = new OffscreenCanvas(Math.max(1, bmp.width), Math.max(1, bmp.height));
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  uploadImage(gl, tex, c);
}

export interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number; levels: number }

/** An RGBA8 render target; with mips = true the texture gets a full mip chain (level 0 is the render target). */
export function createTarget(gl: GL, w: number, h: number, mips = false): Target {
  const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, w, h);
  setSampling(gl, gl.LINEAR);
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Framebuffer incomplete: 0x' + status.toString(16));
  return { tex, fbo, w, h, levels };
}

export function deleteTarget(gl: GL, t: Target | null): void {
  if (!t) return;
  gl.deleteFramebuffer(t.fbo);
  gl.deleteTexture(t.tex);
}

const colorCache = new Map<string, [number, number, number, number]>();
let colorCtx: OffscreenCanvasRenderingContext2D | null = null;

/** Parse any CSS color to premultiplied [r,g,b,a] in 0..1. */
export function cssColorPremultiplied(css: string): [number, number, number, number] {
  const hit = colorCache.get(css);
  if (hit) return hit;
  colorCtx ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
  colorCtx.clearRect(0, 0, 1, 1);
  colorCtx.fillStyle = '#000';
  colorCtx.fillStyle = css;
  colorCtx.fillRect(0, 0, 1, 1);
  const d = colorCtx.getImageData(0, 0, 1, 1).data;
  const a = d[3] / 255;
  const out: [number, number, number, number] = [(d[0] / 255) * a, (d[1] / 255) * a, (d[2] / 255) * a, a];
  colorCache.set(css, out);
  return out;
}
