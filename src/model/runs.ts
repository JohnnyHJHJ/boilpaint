import { insideOf, mergeLayout, type MergeOp, type RenderOp } from './merge';
import type { BoilSetting, InsideBlend, Mat2D, StrokeItem } from './types';

/** Half of a torn two-tone piece, drawn in its own run: its middle (with a blend) or its torn edge. */
export interface PartOp { kind: 'part'; part: 'inside' | 'edge'; id: string; boil: BoilSetting; transform: Mat2D; of: StrokeItem | MergeOp }
export type RunOp = RenderOp | PartOp;
/** `blend`: the run is a torn two-tone middle drawn with this blend over what is under it (absent = normal). */
export interface Run { key: string; boil: BoilSetting; ops: RunOp[]; blend?: InsideBlend }

export function boilKey(b: BoilSetting): string {
  return `${b.type}:${b.strength}`;
}

const IDENT: Mat2D = [1, 0, 0, 1, 0, 0];

/** The blend of a torn two-tone stroke or merged shape whose middle needs a run of its own, else null. */
export function splitBlend(op: RenderOp): InsideBlend | null {
  const s = op.kind === 'merge' ? op.members[op.members.length - 1] : op.kind === 'stroke' ? op : null;
  if (!s || s.brush !== 'torn2') return null;
  const b = insideOf(s).blend;
  return b === 'normal' ? null : b;
}

const parts = new WeakMap<object, [PartOp, PartOp]>();
function partsOf(of: StrokeItem | MergeOp): [PartOp, PartOp] {
  let p = parts.get(of);
  if (!p) {
    const base = { id: of.id, boil: of.boil, transform: IDENT, of };
    p = [{ kind: 'part', part: 'inside', ...base }, { kind: 'part', part: 'edge', ...base }];
    parts.set(of, p);
  }
  return p;
}

/**
 * Split a layer's items into runs of consecutive draw items sharing a boil setting, after Merge groups are joined
 * (model/merge.ts). Erase items never split a run; each run's ops include every erase after its first draw item.
 * A torn two-tone middle with a blend gets a run of its own under its edge (same boil and id, so it boils the same).
 */
export function splitRuns(items: Parameters<typeof mergeLayout>[0]): Run[] {
  const runs: Run[] = [];
  let last: string | null = null; // key of the run the previous draw item belongs to
  for (const it of mergeLayout(items)) {
    if (it.kind === 'erase') {
      for (const r of runs) r.ops.push(it);
      continue;
    }
    const boil = it.boil;
    const key = boilKey(boil);
    const blend = splitBlend(it);
    if (blend) {
      const [inside, edge] = partsOf(it as StrokeItem | MergeOp);
      runs.push({ key: `${key}|${blend}`, boil, ops: [inside], blend });
      runs.push({ key, boil, ops: [edge] });
      last = key;
      continue;
    }
    if (key === last) {
      runs[runs.length - 1].ops.push(it);
    } else {
      runs.push({ key, boil, ops: [it] });
      last = key;
    }
  }
  return runs;
}
