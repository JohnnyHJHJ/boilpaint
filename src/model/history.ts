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
