import type { BoilType } from '../model/types';

/**
 * Coordinates: every canvas-sized render target stores canvas row y at texel row y (top-down),
 * matching textures uploaded without FLIP_Y. So in passes drawn into a canvas-sized target,
 * gl_FragCoord.xy is the canvas pixel position (pixel centers at +0.5).
 */

/** Full-target triangle driven by gl_VertexID (no buffers). */
export const FULLSCREEN_VS = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Artboard quad: corner (0..1)² → canvas px → clip via uToClip. Draw as a 4-vertex TRIANGLE_STRIP. */
export const QUAD_VS = /* glsl */ `#version 300 es
uniform vec2 uCanvasSize;
uniform mat3 uToClip;
out vec2 vUV;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vUV = c;
  vec3 p = uToClip * vec3(c * uCanvasSize, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
}`;

export const QUAD_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
in vec2 vUV;
out vec4 outColor;
void main() { outColor = texture(uTex, vUV); }`;

/** Copies a canvas-sized premultiplied texture 1:1, scaled by opacity (layer → composite). */
export const LAYER_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uOpacity;
out vec4 outColor;
void main() { outColor = texelFetch(uTex, ivec2(gl_FragCoord.xy), 0) * uOpacity; }`;

export const BOIL_TYPES: BoilType[] = ['boil', 'shimmer', 'sparkle', 'glow', 'none'];

/** Tunables (canvas px unless noted). */
export const BOIL = {
  noiseScale: 1 / 24, // fBm base frequency
  maxDisp: 6, // displacement at strength 100
  seedStep: 7.31, // seed advance per boil frame
  fbmGain: 0.42, // amplitude per octave (brief: 0.5); lower keeps edges inky instead of furry
  shimmerGain: 0.12, // brightness flicker range
  shimmerHueDeg: 6, // ± hue shift
  sparkleCell: 10,
  sparkleThreshold: 0.93,
  sparkleArm: [3, 5], // plus-arm length range (brief: 2-3 px; too small to see at fit-to-screen zoom)
  sparkleHalfWidth: 1.0, // arm half-width (2 px wide arms)
  glowR1: 4,
  glowR2: 9,
  glowAlpha: 0.5,
};

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/**
 * The run / image-layer effect pass. One program per boil type (TYPE define).
 * Uniforms:
 *   uTex      source texture (premultiplied)
 *   uInv      canvas px → source px (identity for drawing runs; inverse image transform for image layers)
 *   uSrcSize  source size in px
 *   uPost     posterize levels (0 = off)
 *   uSeed     frameIndex * 7.31 + runHash
 *   uStrength 0..1
 *   uPhase    frameIndex / frames (0..1), for smooth parts that must loop
 *   uOpacity  output multiplier (layer opacity when drawn straight into the composite)
 */
export function boilFragment(type: BoilType): string {
  const T = BOIL_TYPES.indexOf(type);
  return /* glsl */ `#version 300 es
precision highp float;
precision highp int;
#define TYPE ${T}
#define T_BOIL 0
#define T_SHIMMER 1
#define T_SPARKLE 2
#define T_GLOW 3
#define T_NONE 4

uniform sampler2D uTex;
uniform mat3 uInv;
uniform vec2 uSrcSize;
uniform float uPost;
uniform float uSeed;
uniform float uStrength;
uniform float uPhase;
uniform float uOpacity;
out vec4 outColor;

// --- hashing (integer, precise on mobile GPUs) ---
uint hashU(uint x) {
  x ^= x >> 16; x *= 0x7feb352du;
  x ^= x >> 15; x *= 0x846ca68bu;
  x ^= x >> 16;
  return x;
}
// Cells are offset so slightly negative coordinates stay positive before the uint cast.
float hashCell(ivec2 c, uint s) {
  uint h = hashU(uint(c.x + 65536) ^ hashU(uint(c.y + 65536) ^ hashU(s)));
  return float(h >> 8) * (1.0 / 16777216.0);
}
float hashF(float v, uint salt) { return float(hashU(floatBitsToUint(v) ^ salt) >> 8) * (1.0 / 16777216.0); }

// --- value noise fBm, 4 octaves, result in 0..1 ---
float vnoise(vec2 q) {
  vec2 i = floor(q);
  vec2 t = q - i;
  t = t * t * (3.0 - 2.0 * t);
  ivec2 c = ivec2(i);
  float a = hashCell(c, 0u), b = hashCell(c + ivec2(1, 0), 0u);
  float d = hashCell(c + ivec2(0, 1), 0u), e = hashCell(c + ivec2(1, 1), 0u);
  return mix(mix(a, b, t.x), mix(d, e, t.x), t.y);
}
float fbm(vec2 q) {
  float s = 0.0, amp = 1.0, norm = 0.0;
  // Each octave doubles frequency and rotates ~37° so the lattice never lines up (no grid look).
  for (int k = 0; k < 4; k++) {
    s += amp * vnoise(q);
    norm += amp;
    q = mat2(1.6, 1.2, -1.2, 1.6) * q + vec2(3.7, 1.3);
    amp *= ${f(BOIL.fbmGain)};
  }
  return s / norm;
}
vec2 displacement(vec2 p) {
  float disp = uStrength * ${f(BOIL.maxDisp)};
  vec2 q = p * ${f(BOIL.noiseScale)} + uSeed;
  return (vec2(fbm(q), fbm(q + 19.1)) - 0.5) * 2.0 * disp;
}

// --- source sampling: transform, bounds check (outside = transparent), posterize ---
vec4 src(vec2 p) {
  vec2 q = (uInv * vec3(p, 1.0)).xy;
  if (q.x < 0.0 || q.y < 0.0 || q.x > uSrcSize.x || q.y > uSrcSize.y) return vec4(0.0);
  vec4 c = texture(uTex, q / uSrcSize);
  if (uPost > 1.0 && c.a > 0.0) {
    float l = uPost - 1.0;
    vec3 u = clamp(c.rgb / c.a, 0.0, 1.0);
    c.rgb = (floor(u * l + 0.5) / l) * c.a;
  }
  return c;
}

vec3 hueRotate(vec3 c, float a) {
  float co = cos(a), si = sin(a), k = (1.0 - co) / 3.0, r = sqrt(1.0 / 3.0) * si;
  mat3 m = mat3(co + k, k + r, k - r,
                k - r, co + k, k + r,
                k + r, k - r, co + k);
  return m * c;
}

void main() {
  vec2 p = gl_FragCoord.xy;
#if TYPE == T_NONE
  vec4 c = src(p);
#else
  vec2 o = displacement(p);
  vec4 c = src(p + o);
#endif

#if TYPE == T_SHIMMER
  float k = 1.0 + ${f(BOIL.shimmerGain)} * (hashF(uSeed, 0x51u) - 0.5) * uStrength;
  float hue = (hashF(uSeed, 0xa3u) - 0.5) * 2.0 * radians(${f(BOIL.shimmerHueDeg)}) * uStrength;
  c.rgb = clamp(hueRotate(c.rgb * k, hue), 0.0, c.a);
#endif

#if TYPE == T_SPARKLE
  float cell = ${f(BOIL.sparkleCell)};
  uint s = floatBitsToUint(uSeed);
  ivec2 base = ivec2(floor(p / cell));
  float glint = 0.0;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      ivec2 cc = base + ivec2(dx, dy);
      if (hashCell(cc, s) <= ${f(BOIL.sparkleThreshold)}) continue;
      vec2 ctr = floor((vec2(cc) + vec2(hashCell(cc, s ^ 0x1234u), hashCell(cc, s ^ 0x5678u))) * cell) + 0.5;
      if (src(ctr).a <= 0.0) continue;
      float arm = ${f(BOIL.sparkleArm[0])} + ${f(BOIL.sparkleArm[1] - BOIL.sparkleArm[0])} * hashCell(cc, s ^ 0x9abcu) + 0.5;
      vec2 d = abs(p - ctr);
      float g = 0.0;
      if (d.y < ${f(BOIL.sparkleHalfWidth)}) g = max(g, 1.0 - d.x / arm);
      if (d.x < ${f(BOIL.sparkleHalfWidth)}) g = max(g, 1.0 - d.y / arm);
      glint = max(glint, g);
    }
  }
  glint *= min(1.0, uStrength * 4.0);
  c = mix(c, vec4(1.0), clamp(glint, 0.0, 1.0));
#endif

#if TYPE == T_GLOW
  // 12 taps: 6 at r1, 6 at r2 (offset half a step), rotated per frame; the halo boils with the line.
  float rot = hashF(uSeed, 0x77u) * 6.2831853;
  float best = 0.0;
  vec4 bestC = vec4(0.0);
  for (int k = 0; k < 12; k++) {
    bool inner = k < 6;
    float r = inner ? ${f(BOIL.glowR1)} : ${f(BOIL.glowR2)};
    float ang = rot + float(k) * 1.0471976 + (inner ? 0.0 : 0.5235988);
    vec4 sc = src(p + o + r * vec2(cos(ang), sin(ang)));
    float w = sc.a * (inner ? 1.0 : 0.6);
    if (w > best) { best = w; bestC = sc; }
  }
  vec3 col = bestC.a > 0.0 ? bestC.rgb / bestC.a : vec3(0.0);
  float pulse = 0.85 + 0.15 * cos(6.2831853 * uPhase); // one cycle per loop
  float ha = best * ${f(BOIL.glowAlpha)} * uStrength * pulse;
  c = c + vec4(col * ha, ha) * (1.0 - c.a);
#endif

  outColor = c * uOpacity;
}`;
}
