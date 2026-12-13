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

/**
 * The artboard, multiplied by the paper tile (uPaperK = 0: no paper), then Print & scan (uScanK = 0: off):
 * printed tones (lifted blacks, a little less color, a gentle S-curve, ink thin in the paper's pits) and, when
 * uSheetOn, the whole sheet shifted and tilted (uSheet = cos, sin, dx, dy) over a darker scanner bed (uBed), with a
 * soft shadow along the sheet's edge when uEdge > 0 (its width in canvas px).
 */
export const QUAD_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uPaper;
uniform float uPaperK;
uniform vec2 uCanvasSize;
uniform vec2 uPaperOff;
uniform float uPaperSize;
uniform float uScanK;
uniform vec4 uSheet;
uniform float uSheetOn;
uniform float uEdge;
uniform vec3 uBed;
uniform sampler2D uDust; // dust and hairs on the glass (fixed; over everything)
uniform float uDustOn;
uniform sampler2D uTape; // tape on the sheet's corners (moves with the sheet)
uniform float uTapeOn;
in vec2 vUV;
out vec4 outColor;
void main() {
  vec2 px = vUV * uCanvasSize;
  vec2 src = px;
  if (uSheetOn > 0.5) {
    vec2 ctr = uCanvasSize * 0.5;
    vec2 d = px - ctr - uSheet.zw;
    src = ctr + vec2(uSheet.x * d.x + uSheet.y * d.y, -uSheet.y * d.x + uSheet.x * d.y);
  }
  vec2 inside = step(vec2(0.0), src) * step(src, uCanvasSize);
  if (inside.x * inside.y < 0.5) {
    vec3 bed = uBed;
    if (uEdge > 0.0) {
      vec2 out2 = max(-src, src - uCanvasSize);
      float dist = length(max(out2, vec2(0.0)));
      bed *= mix(0.72, 1.0, smoothstep(0.0, uEdge, dist));
    }
    outColor = vec4(bed, 1.0);
    if (uDustOn > 0.5) { vec4 d = texture(uDust, vUV); outColor.rgb = outColor.rgb * (1.0 - d.a) + d.rgb; }
    return;
  }
  vec4 c = texture(uTex, src / uCanvasSize);
  vec3 t = vec3(1.0);
  if (uPaperK > 0.0) {
    t = texture(uPaper, (src + uPaperOff) / uPaperSize).rgb;
    c.rgb *= mix(vec3(1.0), t, uPaperK);
  }
  if (uScanK > 0.0) {
    vec3 col = c.rgb / max(c.a, 1e-4);
    float l = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(l), 0.15 * uScanK);
    col = mix(col, col * col * (3.0 - 2.0 * col), 0.35 * uScanK);
    float g = dot(t, vec3(1.0 / 3.0));
    col += (1.0 - g) * (1.0 - l) * 0.6 * uScanK; // ink doesn't reach the pits
    float lift = 0.08 * uScanK;
    col = lift + col * (1.0 - lift);
    c.rgb = clamp(col, 0.0, 1.0) * c.a;
  }
  if (uTapeOn > 0.5) { vec4 tp = texture(uTape, src / uCanvasSize); c = tp + c * (1.0 - tp.a); }
  if (uDustOn > 0.5) { vec4 d = texture(uDust, vUV); c = d + c * (1.0 - d.a); }
  outColor = c;
}`;

/** Copies a canvas-sized premultiplied texture 1:1, scaled by opacity (layer → composite). */
export const LAYER_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uOpacity;
out vec4 outColor;
void main() { outColor = texelFetch(uTex, ivec2(gl_FragCoord.xy), 0) * uOpacity; }`;

/** Every boil type, in the order the pickers show them. The shader's TYPE number is the index here. */
export const BOIL_TYPES: BoilType[] = ['boil', 'wiggle', 'scratch', 'shake', 'chalk', 'echo', 'shimmer', 'sparkle', 'glow', 'none'];
export const BOIL_LABELS: Record<BoilType, string> = {
  boil: 'Boil', wiggle: 'Wiggle', scratch: 'Scratch', shake: 'Shake', chalk: 'Chalk', echo: 'Echo',
  shimmer: 'Shimmer', sparkle: 'Sparkle', glow: 'Glow', none: 'None',
};
/** Strength runs 0..MAX_STRENGTH; 100 is the classic boil, above that the wobble gets bigger and broader. */
export const MAX_STRENGTH = 300;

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
  wiggleFreq: 0.3, // × noiseScale: broad, slow-looking sway
  wiggleAmp: 2.5, // × displacement
  scratchFreq: 3.5, // × noiseScale: fine, scratchy edges
  scratchAmp: 0.5,
  shakeAmp: 1.2, // whole-stroke jump per frame, × displacement
  shakeBoil: 0.35, // plus a little ordinary boil
  chalkCell: 3, // grain size, canvas px
  chalkHoles: 0.3, // share of grains knocked out each frame
  echoGap: 3, // px between the line and its ghost, plus 0.8 × displacement
  echoAlpha: 0.4,
};

/** How far (canvas px) a boil setting's pass can reach beyond what was drawn. Pure. */
export function effectPad(b: { type: BoilType; strength: number }): number {
  const D = BOIL.maxDisp * (Math.max(0, Math.min(MAX_STRENGTH, b.strength || 0)) / 100) * Math.SQRT2;
  let reach: number;
  switch (b.type) {
    case 'none': return 2;
    case 'wiggle': reach = D * BOIL.wiggleAmp; break;
    case 'scratch': reach = D * BOIL.scratchAmp; break;
    case 'shake': reach = D * (BOIL.shakeAmp + BOIL.shakeBoil); break;
    case 'echo': reach = D * 1.8 + BOIL.echoGap; break;
    case 'sparkle': reach = D + BOIL.sparkleArm[1] + 1; break;
    case 'glow': reach = D + BOIL.glowR2; break;
    default: reach = D;
  }
  return Math.ceil(reach) + 4;
}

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
${BOIL_TYPES.map((t, i) => `#define T_${t.toUpperCase()} ${i}`).join('\n')}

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
#if TYPE == T_WIGGLE
const float FREQ = ${f(BOIL.noiseScale * BOIL.wiggleFreq)}, AMP = ${f(BOIL.wiggleAmp)};
#elif TYPE == T_SCRATCH
const float FREQ = ${f(BOIL.noiseScale * BOIL.scratchFreq)}, AMP = ${f(BOIL.scratchAmp)};
#elif TYPE == T_SHAKE
const float FREQ = ${f(BOIL.noiseScale)}, AMP = ${f(BOIL.shakeBoil)};
#else
const float FREQ = ${f(BOIL.noiseScale)}, AMP = 1.0;
#endif
vec2 displacement(vec2 p, float salt) {
  float disp = uStrength * ${f(BOIL.maxDisp)} * AMP;
  // Past strength 100 the noise also gets broader, so big wobbles bend the line instead of tearing it.
  vec2 q = p * (FREQ / max(1.0, sqrt(uStrength))) + uSeed + salt;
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
  vec2 o = displacement(p, 0.0);
#if TYPE == T_SHAKE
  // The whole stroke jumps to a new spot each frame.
  o += (vec2(hashF(uSeed, 0x31u), hashF(uSeed, 0x32u)) - 0.5) * 2.0 * uStrength * ${f(BOIL.maxDisp * BOIL.shakeAmp)};
#endif
  vec4 c = src(p + o);
#endif
  float s1 = min(uStrength, 1.0); // looks (flicker, glints, halo) top out at strength 100; only the wobble keeps growing

#if TYPE == T_CHALK
  // Grain knocked out of the line, re-rolled every frame.
  if (hashCell(ivec2(floor(p / ${f(BOIL.chalkCell)})), floatBitsToUint(uSeed) ^ 0xc4a1u) < ${f(BOIL.chalkHoles)}) c *= 0.3;
#endif

#if TYPE == T_ECHO
  // A fainter copy of the line, knocked off in a new direction each frame, boiling on its own.
  float ea = hashF(uSeed, 0xe1u) * 6.2831853;
  vec2 eo = displacement(p, 41.7) + (${f(BOIL.echoGap)} + 0.8 * uStrength * ${f(BOIL.maxDisp)}) * vec2(cos(ea), sin(ea));
  vec4 e = src(p + eo) * ${f(BOIL.echoAlpha)};
  c = c + e * (1.0 - c.a);
#endif

#if TYPE == T_SHIMMER
  float k = 1.0 + ${f(BOIL.shimmerGain)} * (hashF(uSeed, 0x51u) - 0.5) * s1;
  float hue = (hashF(uSeed, 0xa3u) - 0.5) * 2.0 * radians(${f(BOIL.shimmerHueDeg)}) * s1;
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
  glint *= min(1.0, s1 * 4.0);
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
  float ha = best * ${f(BOIL.glowAlpha)} * s1 * pulse;
  c = c + vec4(col * ha, ha) * (1.0 - c.a);
#endif

  outColor = c * uOpacity;
}`;
}
