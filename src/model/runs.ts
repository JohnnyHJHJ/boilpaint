import type { BoilSetting, DrawItem, Item } from './types';

export interface Run { key: string; boil: BoilSetting; ops: Item[] }

export function boilKey(b: BoilSetting): string {
  return `${b.type}:${b.strength}`;
}

/**
 * Split a layer's items into runs of consecutive draw items sharing a boil setting.
 * Erase items never split a run; each run's ops include every erase after its first draw item.
 */
export function splitRuns(items: Item[]): Run[] {
  const runs: Run[] = [];
  let last: string | null = null; // key of the run the previous draw item belongs to
  for (const it of items) {
    if (it.kind === 'erase') {
      for (const r of runs) r.ops.push(it);
      continue;
    }
    const boil = (it as DrawItem).boil;
    const key = boilKey(boil);
    if (key === last) {
      runs[runs.length - 1].ops.push(it);
    } else {
      runs.push({ key, boil, ops: [it] });
      last = key;
    }
  }
  return runs;
}
