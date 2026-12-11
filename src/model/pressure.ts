/**
 * Pen pressure: a curve (shared by all brushes) bends raw pressure, then each brush mixes it into its size and opacity
 * by its own amount (0 = pressure off, 100 = the whole range).
 *
 * The curve is a quadratic Bézier from (0,0) to (1,1) through one control point the user drags: above the diagonal is
 * soft (light touches already go far), below it is firm (you have to press to get there).
 */
export interface PressureCurve { x: number; y: number }

export const LINEAR: PressureCurve = { x: 0.5, y: 0.5 };
export const CURVE_PRESETS: Record<'soft' | 'linear' | 'firm', PressureCurve> = {
  soft: { x: 0.2, y: 0.8 },
  linear: LINEAR,
  firm: { x: 0.8, y: 0.2 },
};
export const PRESSURE_KEY = 'boilpaint.pressure.v1';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Keeps the control point inside the box (a little in from the corners so the curve stays a function). */
export function validCurve(c: unknown): PressureCurve {
  const o = c as Partial<PressureCurve> | null;
  if (!o || typeof o.x !== 'number' || typeof o.y !== 'number' || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return { ...LINEAR };
  return { x: Math.min(0.98, Math.max(0.02, o.x)), y: Math.min(0.98, Math.max(0.02, o.y)) };
}

/** y for x on the curve. x(t) = 2t(1-t)cx + t² is increasing for cx in (0,1), so solve it for t. */
export function applyCurve(c: PressureCurve, x: number): number {
  x = clamp01(x);
  const a = 1 - 2 * c.x, b = 2 * c.x;
  let t: number;
  if (Math.abs(a) < 1e-6) t = x / b;
  else t = (-b + Math.sqrt(b * b + 4 * a * x)) / (2 * a);
  t = clamp01(t);
  return clamp01(2 * t * (1 - t) * c.y + t * t);
}

/** The factor (0..1) a brush applies for raw pressure p with its amount (0..100). */
export function pressureFactor(c: PressureCurve, p: number, amount: number): number {
  const k = Math.min(100, Math.max(0, amount)) / 100;
  return 1 - k + k * applyCurve(c, p);
}

/** Size never fully vanishes, so a feather-light touch still leaves a hairline. */
export const MIN_SIZE_FACTOR = 0.08;
export const MIN_ALPHA_FACTOR = 0.04;

export function sizeFactor(c: PressureCurve, p: number, amount: number): number {
  return Math.round(Math.max(MIN_SIZE_FACTOR, pressureFactor(c, p, amount)) * 1000) / 1000;
}
export function alphaFactor(c: PressureCurve, p: number, amount: number): number {
  return Math.round(Math.max(MIN_ALPHA_FACTOR, pressureFactor(c, p, amount)) * 1000) / 1000;
}

export function loadCurve(storage: Pick<Storage, 'getItem'> | null): PressureCurve {
  try { return validCurve(JSON.parse(storage?.getItem(PRESSURE_KEY) ?? 'null')); } catch { return { ...LINEAR }; }
}
export function saveCurve(c: PressureCurve, storage: Pick<Storage, 'setItem'> | null): void {
  try { storage?.setItem(PRESSURE_KEY, JSON.stringify(c)); } catch { /* settings just don't persist */ }
}
