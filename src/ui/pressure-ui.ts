import { cssVar } from './theme';
import { CURVE_PRESETS, applyCurve, validCurve, type PressureCurve } from '../model/pressure';
import { el } from './tools';

export interface CurveHost {
  curve(): PressureCurve;
  setCurve(c: PressureCurve): void;
}

const PRESET_LABELS = { soft: 'Soft', linear: 'Even', firm: 'Firm' } as const;

/**
 * The pressure curve: drag the dot to bend it (up-left = soft, a light touch goes far; down-right = firm), or tap a
 * preset. Light pressure is on the left, the size/opacity you get is up.
 */
export function curveEditor(host: CurveHost, onChange: () => void): HTMLElement {
  const wrap = el('div', 'bp-curve');
  const box = el('div', 'bp-curve-box');
  const cv = el('canvas', 'bp-curve-canvas');
  const knob = el('div', 'bp-curve-knob');
  box.append(cv, knob);
  const presets = el('div', 'bp-chips bp-curve-presets');
  wrap.append(box, presets);

  const near = (a: PressureCurve, b: PressureCurve) => Math.abs(a.x - b.x) < 0.02 && Math.abs(a.y - b.y) < 0.02;
  const presetBtns = (Object.keys(PRESET_LABELS) as Array<keyof typeof PRESET_LABELS>).map((k) => {
    const b = el('button', 'bp-chip', PRESET_LABELS[k]);
    b.type = 'button';
    b.addEventListener('click', () => set(CURVE_PRESETS[k]));
    presets.appendChild(b);
    return [k, b] as const;
  });

  const draw = () => {
    const c = host.curve();
    const dpr = window.devicePixelRatio || 1;
    const W = box.clientWidth || 200, H = box.clientHeight || 120;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.strokeStyle = 'rgba(43,40,64,0.1)'; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      g.beginPath(); g.moveTo((W * i) / 4, 0); g.lineTo((W * i) / 4, H); g.stroke();
      g.beginPath(); g.moveTo(0, (H * i) / 4); g.lineTo(W, (H * i) / 4); g.stroke();
    }
    g.setLineDash([4, 4]); g.strokeStyle = 'rgba(43,40,64,0.25)';
    g.beginPath(); g.moveTo(0, H); g.lineTo(W, 0); g.stroke();
    g.setLineDash([]);
    g.strokeStyle = cssVar('--bp-accent', '#8a6cc4'); g.lineWidth = 2.5; g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i <= 48; i++) {
      const x = i / 48, y = applyCurve(c, x);
      if (i === 0) g.moveTo(x * W, H - y * H); else g.lineTo(x * W, H - y * H);
    }
    g.stroke();
    knob.style.left = c.x * 100 + '%';
    knob.style.top = (1 - c.y) * 100 + '%';
    for (const [k, b] of presetBtns) b.classList.toggle('on', near(c, CURVE_PRESETS[k]));
  };
  const set = (c: PressureCurve) => { host.setCurve(validCurve(c)); draw(); onChange(); };

  box.style.touchAction = 'none';
  const at = (e: PointerEvent) => {
    const r = box.getBoundingClientRect();
    set({ x: (e.clientX - r.left) / r.width, y: 1 - (e.clientY - r.top) / r.height });
  };
  box.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { box.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    at(e);
  });
  box.addEventListener('pointermove', (e) => { if (box.hasPointerCapture(e.pointerId)) at(e); });
  // Sized by CSS: draw once it's in the page, and again if the panel is resized.
  new ResizeObserver(draw).observe(box);
  requestAnimationFrame(draw);
  return wrap;
}
