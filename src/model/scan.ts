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

/** Dust specks (canvas px, radius, darkness 0..1) and hairs (curved lines) on the scanner glass. */
export interface DustMarks { specks: { x: number; y: number; r: number; a: number }[]; hairs: number[][] }

/** What lies on the scanner glass for one drawing: it stays put while sheets shift under it. Pure. */
export function dustMarks(seed: number, w: number, h: number): DustMarks {
  const r = rng(seed * 2654435761 + 3);
  const k = Math.max(w, h) / 1080;
  const specks = Array.from({ length: 40 + Math.floor(r() * 40) }, () => {
    const big = r() < 0.12;
    return { x: r() * w, y: r() * h, r: (big ? 1.6 + r() * 2.4 : 0.5 + r() * 1.1) * k, a: 0.25 + r() * 0.55 };
  });
  const hairs = Array.from({ length: 1 + Math.floor(r() * 2) }, () => {
    let x = r() * w, y = r() * h, ang = r() * Math.PI * 2, turn = (r() - 0.5) * 0.08;
    const len = (120 + r() * 260) * k, step = 6 * k, pts = [x, y];
    for (let d = 0; d < len; d += step) {
      ang += turn + (r() - 0.5) * 0.12;
      x += Math.cos(ang) * step; y += Math.sin(ang) * step;
      pts.push(x, y);
    }
    return pts;
  });
  return { specks, hairs };
}

/** Strips of tape across corners of the sheet (canvas px polygons with torn ends), seeded per drawing. Pure. */
export function tapePieces(seed: number, w: number, h: number): { pts: number[] }[] {
  const r = rng(seed * 40503 + 5);
  const k = Math.max(w, h) / 1080;
  const corners: [number, number, number][] = [[0, 0, Math.PI / 4], [w, 0, (3 * Math.PI) / 4], [w, h, -(3 * Math.PI) / 4], [0, h, -Math.PI / 4]];
  // Two opposite corners always; sometimes all four.
  const pick = r() < 0.5 ? [0, 2] : r() < 0.5 ? [1, 3] : [0, 1, 2, 3];
  return pick.map((i) => {
    const [cx, cy, inward] = corners[i];
    const along = inward + Math.PI / 2 + (r() - 0.5) * 0.35; // the strip runs across the corner
    const half = (70 + r() * 30) * k, wide = (22 + r() * 8) * k, inset = (28 + r() * 18) * k;
    const mx = cx + Math.cos(inward) * inset, my = cy + Math.sin(inward) * inset;
    const ux = Math.cos(along), uy = Math.sin(along), nx = -uy, ny = ux;
    const pts: number[] = [];
    const end = (sign: number) => { // a torn end: a zigzag across the strip
      const teeth = 5;
      for (let t = 0; t <= teeth; t++) {
        const s = sign > 0 ? -wide / 2 + (wide * t) / teeth : wide / 2 - (wide * t) / teeth;
        const jag = (r() - 0.5) * 6 * k;
        pts.push(mx + ux * (sign * half + jag) + nx * s, my + uy * (sign * half + jag) + ny * s);
      }
    };
    end(1); end(-1);
    return { pts };
  });
}

/** A whole number from a drawing's id, for seeding what stays the same in it. */
export function idSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}
