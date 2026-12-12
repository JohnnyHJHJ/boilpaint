import { PAPER_TYPES } from '../render/paper';
import type { Inside, InsideBlend, PaperType, StrokeItem } from './types';

export const INSIDE_BLENDS: InsideBlend[] = ['normal', 'multiply', 'screen', 'add', 'overlay'];
export const DEFAULT_INSIDE: Inside = { fill: 'color', opacity: 1, blend: 'normal' };
const HEX = /^#[0-9a-f]{6}$/i;

/** A saved or stored inside setting, repaired: unknown fill / blend fall back, opacity is kept in 0.05..1. Pure. */
export function validInside(x: unknown): Inside {
  const o = (x && typeof x === 'object' ? x : {}) as Partial<Inside>;
  const fill = o.fill === 'color' || PAPER_TYPES.includes(o.fill as PaperType) ? (o.fill as Inside['fill']) : 'color';
  const blend = INSIDE_BLENDS.includes(o.blend as InsideBlend) ? (o.blend as InsideBlend) : 'normal';
  const opacity = typeof o.opacity === 'number' && Number.isFinite(o.opacity) && o.opacity >= 0.05 && o.opacity <= 1 ? o.opacity : 1;
  return { fill, opacity, blend };
}

/** A torn two-tone stroke's middle as drawn: its second color (white if missing) and repaired inside settings. Pure. */
export function insideOf(it: StrokeItem): Inside & { color: string } {
  return { color: typeof it.color2 === 'string' && HEX.test(it.color2) ? it.color2.toLowerCase() : '#ffffff', ...validInside(it.inside) };
}
