import { PAPER_TILE, rng } from '../render/paper';
import type { Project, Scan } from './types';

/** Largest sheet shift, as a share of the canvas's longer side, and largest tilt (radians), at strength 100. */
const MAX_SHIFT = 0.01;
const MAX_TILT = (1.5 * Math.PI) / 180;

export const scanOn = (p: Project): boolean => !!p.scan && p.scan.strength > 0;

export function setScan(p: Project, scan: Scan | undefined): Project {
  return { ...p, scan, updatedAt: Date.now() };
}

/** Which "sheet" a frame is: one per animation frame; a still drawing gets a new sheet each boil frame instead. */
export const sheetSeed = (cel: number, boilFrame: number, count: number): number => (count > 1 ? cel : boilFrame);

/** How a sheet landed on the scanner: shift in canvas px and tilt in radians, seeded so it never changes. */
export function sheetPose(seed: number, strength: number, w: number, h: number): { dx: number; dy: number; rot: number } {
  const k = Math.max(0, Math.min(100, strength)) / 100;
  if (k === 0) return { dx: 0, dy: 0, rot: 0 };
  const r = rng(seed * 7919 + 11);
  const m = MAX_SHIFT * Math.max(w, h) * k;
  return { dx: (r() * 2 - 1) * m, dy: (r() * 2 - 1) * m, rot: (r() * 2 - 1) * MAX_TILT * k };
}

/** Where each sheet's paper grain sits in the tile: a new spot per sheet. */
export function scanGrainOffset(seed: number): [number, number] {
  const r = rng(seed * 104729 + 17);
  return [Math.floor(r() * PAPER_TILE), Math.floor(r() * PAPER_TILE)];
}
