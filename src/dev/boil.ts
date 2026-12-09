import { boilFrameAt } from '../model/timing';
import { IDENTITY, type BoilType, type DrawingLayer, type ImageLayer, type Mat2D, type Project, type StrokeItem, type Timing } from '../model/types';
import type { AssetCache } from '../render/brushes';
import { decodeBitmap } from '../render/assets';
import { Compositor } from '../render/compositor';
import { BOIL_TYPES } from '../render/shaders';
import { canvasToScreen, fitView, type View } from '../render/view';

const W = 1080, H = 1350;
const TYPES: BoilType[] = BOIL_TYPES;
const COLORS = ['#1b3a8a', '#b4237a', '#0f766e', '#ea580c', '#222222'];
const ROW_H = 78, TOP = 60;

function wavyPoints(y: number, seed: number): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= 80; i++) {
    const x = 90 + (i / 80) * 900;
    pts.push(x, y + Math.sin(i * 0.19 + seed) * 18 + Math.sin(i * 0.53 + seed * 2) * 8);
  }
  return pts;
}

async function makeImage(): Promise<ImageBitmap> {
  const c = new OffscreenCanvas(600, 380);
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 600, 380);
  grad.addColorStop(0, '#ffd166'); grad.addColorStop(0.5, '#ef476f'); grad.addColorStop(1, '#118ab2');
  g.fillStyle = grad;
  g.beginPath(); g.roundRect(0, 0, 600, 380, 40); g.fill();
  const rg = g.createRadialGradient(180, 160, 10, 180, 160, 140);
  rg.addColorStop(0, '#ffffffee'); rg.addColorStop(1, '#ffffff00');
  g.fillStyle = rg; g.fillRect(0, 0, 600, 380);
  g.fillStyle = '#073b4c'; g.beginPath(); g.arc(430, 220, 90, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 10; g.strokeRect(60, 260, 180, 80);
  return decodeBitmap(await c.convertToBlob());
}

/** A 200x200 image: transparent, with a 50%-alpha red square (40..160) in the middle. */
async function makeHalfAlpha(): Promise<ImageBitmap> {
  const c = new OffscreenCanvas(200, 200);
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(255, 0, 0, 0.5)';
  g.fillRect(40, 40, 120, 120);
  return decodeBitmap(await c.convertToBlob());
}

/** Where the half-alpha layer sits on the canvas (identity scale). */
const HALF_AT: [number, number] = [860, 1130];

function buildProject(strength: number, timing: Timing): Project {
  const items: StrokeItem[] = TYPES.map((type, i) => ({
    id: 'stroke-' + type, transform: IDENTITY, kind: 'stroke', brush: 'pen', color: COLORS[i % COLORS.length], size: 10, opacity: 1,
    points: wavyPoints(TOP + i * ROW_H, i * 1.7), boil: { type, strength }, seed: 100 + i,
  }));
  const strokes: DrawingLayer = { kind: 'drawing', id: 'strokes', name: 'Strokes', visible: true, opacity: 1, items };
  const ang = -0.12;
  const tf: Mat2D = [Math.cos(ang), Math.sin(ang), -Math.sin(ang), Math.cos(ang), 240, 880];
  const image: ImageLayer = {
    kind: 'image', id: 'img', name: 'Image', visible: true, opacity: 1, asset: 'img', w: 600, h: 380, transform: tf,
    boil: { type: 'boil', strength }, posterize: 6,
  };
  const half: ImageLayer = {
    kind: 'image', id: 'half', name: 'Half alpha', visible: true, opacity: 1, asset: 'half', w: 200, h: 200,
    transform: [1, 0, 0, 1, HALF_AT[0], HALF_AT[1]], boil: { type: 'boil', strength }, posterize: 0,
  };
  return {
    id: 'dev', name: 'Boil dev', width: W, height: H, background: '#fbf7ee', timing,
    layers: [image, half, strokes], activeLayerId: 'strokes', createdAt: 0, updatedAt: 0,
  };
}

async function main() {
  const bmp = await makeImage();
  const halfBmp = await makeHalfAlpha();
  const assets: AssetCache = { get: (id) => (id === 'img' ? bmp : id === 'half' ? halfBmp : undefined) };
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const wrap = document.getElementById('wrap')!;
  const comp = new Compositor(canvas);
  const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
  const out = (id: string) => document.getElementById(id) as HTMLOutputElement;

  let project: Project;
  const tags = TYPES.map((t) => { const d = document.createElement('div'); d.className = 'tag'; d.textContent = t; wrap.appendChild(d); return d; });
  const imgTag = document.createElement('div'); imgTag.className = 'tag'; imgTag.textContent = 'image: boil, posterize 6'; wrap.appendChild(imgTag);

  const rebuild = () => {
    const strength = +$('strength').value;
    const timing: Timing = { hold: +$('hold').value as Timing['hold'], frames: +$('frames').value };
    out('strengthOut').value = String(strength);
    out('holdOut').value = String(timing.hold);
    out('framesOut').value = String(timing.frames);
    project = buildProject(strength, timing);
    comp.setProject(project, assets);
  };
  for (const id of ['strength', 'hold', 'frames']) $(id).addEventListener('input', rebuild);
  rebuild();

  let view: View = fitView(W, H, 1, 1);
  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(wrap.clientWidth * dpr);
    canvas.height = Math.round(wrap.clientHeight * dpr);
    view = fitView(W, H, canvas.width, canvas.height, 20 * dpr);
    const place = (el: HTMLElement, x: number, y: number) => {
      const [sx, sy] = canvasToScreen(view, x, y);
      el.style.left = sx / dpr + 'px'; el.style.top = sy / dpr + 'px';
    };
    tags.forEach((t, i) => place(t, 540, TOP + i * ROW_H - 45));
    place(imgTag, 540, 860);
  };
  new ResizeObserver(resize).observe(wrap);
  resize();

  const start = performance.now();
  let shown = -1;
  const tick = () => {
    const vf = Math.floor(((performance.now() - start) * 24) / 1000);
    const bf = boilFrameAt(vf, project.timing);
    if (bf !== shown) out('frameOut').value = String(bf);
    shown = bf;
    if (!paused) comp.render(bf, override ?? view);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  // For automated checks: pause, override the view (e.g. zoom into one stroke), render a given boil frame, read pixels.
  let paused = false;
  let override: View | null = null;
  (window as unknown as { __boil: unknown }).__boil = {
    comp,
    pause: (p: boolean) => { paused = p; },
    setView: (v: View | null) => { override = v; },
    show: (bf: number) => { paused = true; comp.render(bf, override ?? view); },
    readAt: (bf: number, x: number, y: number) => { comp.render(bf, override ?? view); return comp.readPixel(x, y); },
    /** 50%-alpha red over the background: expect about (253,124,119,255) at the square's center on every frame. */
    checkHalfAlpha: () => {
      const bg = [251, 247, 238];
      const expected = [Math.round((255 + bg[0]) / 2), Math.round(bg[1] / 2), Math.round(bg[2] / 2), 255];
      const got = [0, 1, 2].map((bf) => { comp.render(bf, override ?? view); return comp.readPixel(HALF_AT[0] + 100, HALF_AT[1] + 100); });
      const ok = got.every((px) => px.every((v, i) => Math.abs(v - expected[i]) <= 2));
      return { ok, expected, got };
    },
  };
}

void main();
