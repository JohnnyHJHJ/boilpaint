/** Runs a layer may hold before its oldest runs bake (spec: "about 8"). A baked layer counts its bake as one. */
export const RUN_BUDGET = 8;

export interface BakePlan {
  /** How many of the bottom-most runs are baked (0 = none). */
  count: number;
  /** First run to draw into the bake: 0 = rebuild it from scratch, `count` = it is already up to date. */
  from: number;
}

/**
 * Which runs bake. Baked runs are always the bottom-most contiguous runs, so drawing order holds.
 * Over budget, all but the newest budget/2 runs bake, so a new bake is needed only every few runs.
 * A bake is kept (same count) while the live runs above it stay under budget; it is extended in place when
 * the runs it holds are unchanged (same keys, same boil frame count), else rebuilt. Never more than `maxCount`. Pure.
 */
export function planBake(prev: { keys: readonly string[]; frames: number } | null, keys: readonly string[], frames: number,
  budget = RUN_BUDGET, maxCount = Infinity): BakePlan {
  const total = keys.length;
  const prevCount = prev?.keys.length ?? 0;
  let count: number;
  if (prevCount > 0 && prevCount <= total && total - prevCount < budget) count = prevCount;
  else if (total <= budget) count = 0;
  else count = total - Math.floor(budget / 2);
  count = Math.min(count, maxCount); // runs from the first blend run up stay live (a bake is plain "over")
  if (count === 0) return { count: 0, from: 0 };
  let from = 0;
  if (prev && prev.frames === frames && prevCount <= count) {
    let i = 0;
    while (i < prevCount && prev.keys[i] === keys[i]) i++;
    if (i === prevCount) from = prevCount;
  }
  return { count, from };
}

/**
 * The most runs a layer may bake given its first blend run (-1: none). Blend runs blend into the layers below only
 * while live, so they stay live; but past 2 budgets of live runs above them, memory wins and they bake too (then they
 * blend within the layer). Pure.
 */
export function bakeCap(total: number, firstBlend: number, budget = RUN_BUDGET): number {
  if (firstBlend < 0 || total - firstBlend > budget * 2) return Infinity;
  return firstBlend;
}
