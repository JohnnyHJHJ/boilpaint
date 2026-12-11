export type Route = 'draw' | 'erase' | 'gesture' | 'ignore';

/** Pen side-button bit in PointerEvent.buttons. Spike result pending: change here only. */
export const SIDE_BUTTON_MASK = 2;
const ERASER_MASK = 32;
const PEN_ACTIVE_GRACE_MS = 500;
/** A touch contact wider or taller than this (CSS px) is a palm or the side of a hand, never a finger. */
export const PALM_CONTACT_PX = 40;

/** True when a touch contact is too big to be a fingertip. */
export function isPalm(e: { width?: number; height?: number }): boolean {
  return (e.width ?? 0) > PALM_CONTACT_PX || (e.height ?? 0) > PALM_CONTACT_PX;
}

export function routePointer(
  e: { pointerType: string; button: number; buttons: number; width?: number; height?: number },
  state: { penActiveUntil: number; now: number; eraserTool: boolean },
): Route {
  switch (e.pointerType) {
    case 'pen':
      if ((e.buttons & ERASER_MASK) || e.button === 5 || (e.buttons & SIDE_BUTTON_MASK)) return 'erase';
      return state.eraserTool ? 'erase' : 'draw';
    case 'mouse':
      return state.eraserTool ? 'erase' : 'draw';
    case 'touch':
      return state.now < state.penActiveUntil || isPalm(e) ? 'ignore' : 'gesture';
    default:
      return 'ignore';
  }
}

export interface PenTrackerOpts {
  toCanvas(x: number, y: number): [number, number];
  isEraserTool(): boolean;
  /** pressure: 0..1 from a pen; 1 for a mouse (no pressure). */
  onStrokeStart(p: { x: number; y: number; route: 'draw' | 'erase'; pressure: number }): void;
  /** points: flat canvas coords (coalesced). predicted: flat canvas coords, preview only. pressures: one per point. */
  onStrokeMove(points: number[], predicted: number[], pressures: number[]): void;
  onStrokeEnd(): void;
  onStrokeCancel(): void;
  onTouch(kind: 'down' | 'move' | 'up' | 'cancel', id: number, x: number, y: number, t: number): void;
  /** The pen went down, moved or hovered at time t (event timeStamp, ms). */
  onPenActivity?(t: number): void;
  /** The pen (or a mouse with no button down) hovers at canvas (x, y) without drawing. */
  onHover?(x: number, y: number): void;
  /** The hovering pen or mouse left the drawing area. */
  onHoverEnd?(): void;
}

/** A pen's pressure (0..1); a mouse or a pen that reports none counts as full pressure. */
export function penPressure(e: { pointerType: string; pressure: number }): number {
  if (e.pointerType !== 'pen' || !(e.pressure > 0)) return 1;
  return Math.min(1, e.pressure);
}

export class PenTracker {
  private until = 0;
  private strokeId: number | null = null;
  private strokeRoute: 'draw' | 'erase' = 'draw';
  private touches = new Map<number, [number, number]>();
  private readonly off: Array<() => void> = [];

  constructor(private el: HTMLElement, private opts: PenTrackerOpts) {
    el.style.touchAction = 'none';
    this.on('pointerdown', this.onDown);
    this.on('pointerup', this.onUp);
    this.on('pointercancel', this.onCancel);
    this.on('pointermove', this.onHoverMove);
    this.on('pointerleave', this.onLeave);
    // lower latency where supported, otherwise plain pointermove
    this.on('onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove', this.onStrokeMove);
  }

  /** Touches are ignored while now < penActiveUntil() (pen down, or hovered in the last 500 ms). */
  penActiveUntil(): number { return this.until; }

  dispose(): void {
    for (const o of this.off) o();
    this.off.length = 0;
    if (this.strokeId !== null) { this.strokeId = null; this.opts.onStrokeCancel(); }
  }

  private on(type: string, h: (e: PointerEvent) => void): void {
    const fn = h as EventListener;
    this.el.addEventListener(type, fn);
    this.off.push(() => this.el.removeEventListener(type, fn));
  }

  private route(e: PointerEvent): Route {
    return routePointer(e, { penActiveUntil: this.until, now: performance.now(), eraserTool: this.opts.isEraserTool() });
  }

  private onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (this.route(e) !== 'gesture') return;
      this.touches.set(e.pointerId, [e.clientX, e.clientY]);
      try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.opts.onTouch('down', e.pointerId, e.clientX, e.clientY, e.timeStamp);
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'pen') {
      this.until = Infinity;
      this.cancelTouches(e.timeStamp);
      this.opts.onPenActivity?.(e.timeStamp);
    }
    const r = this.route(e);
    if (r !== 'draw' && r !== 'erase') return;
    if (this.strokeId !== null) return;
    e.preventDefault();
    try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    this.begin(e, r);
  };

  private begin(e: PointerEvent, r: 'draw' | 'erase'): void {
    this.strokeId = e.pointerId;
    this.strokeRoute = r;
    const [x, y] = this.opts.toCanvas(e.clientX, e.clientY);
    this.opts.onStrokeStart({ x, y, route: r, pressure: penPressure(e) });
  }

  private onStrokeMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (!this.touches.has(e.pointerId)) return;
      // A contact that spreads out mid-gesture is a palm landing: drop the whole gesture.
      if (isPalm(e)) { this.cancelTouches(e.timeStamp); return; }
      this.opts.onTouch('move', e.pointerId, e.clientX, e.clientY, e.timeStamp);
      return;
    }
    if (e.pointerType === 'pen') this.opts.onPenActivity?.(e.timeStamp);
    if (e.pointerId !== this.strokeId) return;
    const r = this.route(e);
    if ((r === 'draw' || r === 'erase') && r !== this.strokeRoute) {
      // side button pressed/released mid-stroke: split the stroke at this point
      this.opts.onStrokeEnd();
      this.begin(e, r);
      return;
    }
    const co = e.getCoalescedEvents?.() ?? [];
    const evs = co.length ? co : [e];
    const predicted = this.flat(e.getPredictedEvents?.() ?? []);
    this.opts.onStrokeMove(this.flat(evs), predicted, evs.map(penPressure));
  };

  private onHoverMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && this.strokeId === null && e.buttons === 0) {
      const [x, y] = this.opts.toCanvas(e.clientX, e.clientY);
      this.opts.onHover?.(x, y);
      return;
    }
    if (e.pointerType !== 'pen') return;
    if (this.strokeId === null) {
      this.until = performance.now() + PEN_ACTIVE_GRACE_MS;
      if (!(e.buttons & 1)) {
        const [x, y] = this.opts.toCanvas(e.clientX, e.clientY);
        this.opts.onHover?.(x, y);
      }
    }
    this.opts.onPenActivity?.(e.timeStamp);
  };

  private onLeave = (e: PointerEvent): void => {
    if (e.pointerType === 'pen' || e.pointerType === 'mouse') this.opts.onHoverEnd?.();
  };

  private onUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (this.touches.delete(e.pointerId)) this.opts.onTouch('up', e.pointerId, e.clientX, e.clientY, e.timeStamp);
      return;
    }
    if (e.pointerId !== this.strokeId) return;
    this.strokeId = null;
    if (e.pointerType === 'pen') this.until = performance.now() + PEN_ACTIVE_GRACE_MS;
    this.opts.onStrokeEnd();
  };

  private onCancel = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (this.touches.delete(e.pointerId)) this.opts.onTouch('cancel', e.pointerId, e.clientX, e.clientY, e.timeStamp);
      return;
    }
    if (e.pointerId !== this.strokeId) return;
    this.strokeId = null;
    if (e.pointerType === 'pen') this.until = performance.now() + PEN_ACTIVE_GRACE_MS;
    this.opts.onStrokeCancel();
  };

  private cancelTouches(t: number): void {
    for (const [id, [x, y]] of this.touches) this.opts.onTouch('cancel', id, x, y, t);
    this.touches.clear();
  }

  private flat(evs: PointerEvent[]): number[] {
    const out: number[] = [];
    for (const ev of evs) {
      const [x, y] = this.opts.toCanvas(ev.clientX, ev.clientY);
      out.push(x, y);
    }
    return out;
  }
}

/**
 * Keeps palms off the buttons around the canvas: a touch on `el` that is palm-sized, or that lands while the pen is in
 * use, never presses anything (its press and the click that follows are swallowed). Returns a function that removes it.
 */
export function guardTouches(el: HTMLElement, penActive: () => boolean): () => void {
  const blocked = new Set<number>();
  let lastBlockAt = -Infinity;
  const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' || !(isPalm(e) || penActive())) return;
    blocked.add(e.pointerId);
    lastBlockAt = performance.now();
    stop(e);
  };
  const onMoveUp = (e: PointerEvent) => {
    if (!blocked.has(e.pointerId)) return;
    if (e.type !== 'pointermove') setTimeout(() => blocked.delete(e.pointerId), 0); // the click comes right after the up
    stop(e);
  };
  const onClick = (e: MouseEvent) => {
    const id = (e as PointerEvent).pointerId;
    // Chrome gives clicks the pointerId of the touch; without one, fall back to "right after a blocked press".
    if ((typeof id === 'number' && id >= 0) ? blocked.has(id) : performance.now() - lastBlockAt < 700) stop(e);
  };
  const types: Array<[string, EventListener]> = [
    ['pointerdown', onDown as EventListener], ['pointermove', onMoveUp as EventListener], ['pointerup', onMoveUp as EventListener],
    ['pointercancel', onMoveUp as EventListener], ['click', onClick as EventListener], ['contextmenu', onClick as EventListener],
  ];
  for (const [t, f] of types) el.addEventListener(t, f, true);
  return () => { for (const [t, f] of types) el.removeEventListener(t, f, true); };
}
