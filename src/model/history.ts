import type { Project } from './types';

export class History {
  private past: Project[] = [];
  private future: Project[] = [];
  private cur: Project;

  constructor(initial: Project, private limit = 100) {
    this.cur = initial;
  }

  get current(): Project { return this.cur; }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  push(p: Project): void {
    this.past.push(this.cur);
    if (this.past.length > this.limit) this.past.splice(0, this.past.length - this.limit);
    this.cur = p;
    this.future = [];
  }

  /** Every project the history holds, oldest first: undo steps, the current one, redo steps. */
  all(): Project[] { return [...this.past, this.cur, ...this.future.slice().reverse()]; }

  undo(): Project | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(this.cur);
    this.cur = prev;
    return prev;
  }

  redo(): Project | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(this.cur);
    this.cur = next;
    return next;
  }
}

/** The picture and video assets any of these projects shows (so others can be let go). */
export function assetsInUse(ps: Project[]): Set<string> {
  const ids = new Set<string>();
  for (const p of ps) for (const l of p.layers) {
    if (l.kind === 'image') ids.add(l.asset);
    else if (l.kind === 'video') { ids.add(l.asset); for (const f of l.frames) ids.add(f); }
  }
  return ids;
}
