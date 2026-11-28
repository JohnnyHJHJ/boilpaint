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

/** Upload with premultiplied alpha, rows top-down (texel row 0 = image top row). */
export function uploadImage(gl: GL, tex: WebGLTexture, src: TexImageSource): void {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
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
