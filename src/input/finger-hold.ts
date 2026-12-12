/** A finger held still this long on the canvas picks a color (same as the pen hold). */
export const FINGER_HOLD_MS = 450;
/** CSS px the finger may wander and still count as held. */
export const FINGER_HOLD_SLOP_PX = 8;

/** One-finger long press → eyedropper. Pure and time-injected: the caller runs the timer and passes times in ms. */
export class FingerHold {
  private armed: { id: number; x: number; y: number; t: number } | null = null;
  private pickId: number | null = null;

  get picking(): boolean { return this.pickId !== null; }

  /** A finger went down; fingers = how many are down now. Returns true when a hold is armed. */
  down(id: number, x: number, y: number, t: number, fingers: number): boolean {
    if (this.picking) return false;
    this.armed = fingers === 1 ? { id, x, y, t } : null;
    return this.armed !== null;
  }

  move(id: number, x: number, y: number): 'pick' | 'none' {
    if (this.pickId === id) return 'pick';
    const a = this.armed;
    if (a && a.id === id && Math.hypot(x - a.x, y - a.y) > FINGER_HOLD_SLOP_PX) this.armed = null;
    return 'none';
  }

  /** The timer fired at time t: true (once) when the held finger now becomes a pick. */
  due(t: number): boolean {
    const a = this.armed;
    if (!a || t - a.t < FINGER_HOLD_MS) return false;
    this.armed = null;
    this.pickId = a.id;
    return true;
  }

  /** A finger lifted: true when it ends a pick (keep the color). */
  up(id: number): boolean {
    if (this.armed?.id === id) this.armed = null;
    if (this.pickId !== id) return false;
    this.pickId = null;
    return true;
  }

  cancel(): void { this.armed = null; this.pickId = null; }

  /** Where the armed finger went down (client px), if a hold is pending. */
  get start(): [number, number] | null { return this.armed ? [this.armed.x, this.armed.y] : null; }
}
