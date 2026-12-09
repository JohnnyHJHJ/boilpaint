export type GestureEvent = 'undo' | 'redo' | 'focus';
export interface Transform { dx: number; dy: number; scale: number; cx: number; cy: number }

const TAP_MS = 250;
const TAP_SLOP = 10;
/** No undo/redo taps for this long after the pen was last down, moving or hovering: those touches are the drawing hand. */
export const PEN_TAP_QUIET_MS = 1000;

interface Finger { x: number; y: number; sx: number; sy: number }

/** Finger-only gesture recogniser. Pure and time-injected (callers pass t in ms). */
export class GestureTracker {
  onTransform: (d: Transform) => void = () => {};
  /** Three fingers sliding: dy is the move of their middle point in px since the last call (up is negative). */
  onSize: (dy: number) => void = () => {};
  /** A three-finger slide ended (all fingers up, or cancelled). */
  onSizeEnd: () => void = () => {};

  private fingers = new Map<number, Finger>();
  private startT = 0;
  private maxCount = 0;
  private moved = false;
  private sizing = false; // three fingers were down: the rest of this gesture sizes the brush instead of moving the view
  private penAt = -Infinity;
  // baseline for deltas
  private bx = 0; private by = 0; private bd = 0;

  /** The pen was active at time t (same clock as the touch times). */
  notePen(t: number): void {
    this.penAt = Math.max(this.penAt, t);
  }

  down(id: number, x: number, y: number, t: number): void {
    if (this.fingers.size === 0) {
      this.startT = t; this.maxCount = 0; this.moved = false; this.sizing = false;
    }
    this.fingers.set(id, { x, y, sx: x, sy: y });
    this.maxCount = Math.max(this.maxCount, this.fingers.size);
    if (this.fingers.size >= 3) this.sizing = true;
    this.rebase();
  }

  move(id: number, x: number, y: number, _t: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    f.x = x; f.y = y;
    if (!this.moved && Math.hypot(x - f.sx, y - f.sy) > TAP_SLOP) this.moved = true;
    if (!this.moved) return; // baseline stays at the start so the first emit catches up
    const m = this.measure();
    if (this.sizing) {
      if (m.cy !== this.by) this.onSize(m.cy - this.by);
      this.bx = m.cx; this.by = m.cy; this.bd = m.d;
      return;
    }
    const scale = this.bd > 0 && m.d > 0 ? m.d / this.bd : 1;
    this.onTransform({ dx: m.cx - this.bx, dy: m.cy - this.by, scale, cx: m.cx, cy: m.cy });
    this.bx = m.cx; this.by = m.cy; this.bd = m.d;
  }

  up(id: number, t: number): GestureEvent | null {
    if (!this.fingers.delete(id)) return null;
    if (this.fingers.size > 0) { this.rebase(); return null; }
    if (this.sizing) { this.sizing = false; if (this.moved) this.onSizeEnd(); }
    const tap = !this.moved && t - this.startT <= TAP_MS && t - this.penAt >= PEN_TAP_QUIET_MS;
    if (tap && this.maxCount === 2) return 'undo';
    if (tap && this.maxCount === 3) return 'redo';
    if (tap && this.maxCount === 4) return 'focus';
    return null;
  }

  /** Abort everything in progress (e.g. the pen came down). Fires no taps. */
  cancel(): void {
    if (this.sizing && this.moved && this.fingers.size) this.onSizeEnd();
    this.sizing = false;
    this.fingers.clear();
    this.maxCount = 0;
    this.moved = true;
  }

  private measure(): { cx: number; cy: number; d: number } {
    const all = [...this.fingers.values()];
    const [a, b] = all;
    if (!b) return { cx: a.x, cy: a.y, d: 0 };
    if (all.length === 2) return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    let cx = 0, cy = 0;
    for (const f of all) { cx += f.x; cy += f.y; }
    return { cx: cx / all.length, cy: cy / all.length, d: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  private rebase(): void {
    if (this.fingers.size === 0) return;
    const m = this.measure();
    this.bx = m.cx; this.by = m.cy; this.bd = m.d;
  }
}
