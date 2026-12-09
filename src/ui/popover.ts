/** One floating popover at a time, positioned next to an anchor inside a host element. Closes on outside press. */
export class Popover {
  private box: HTMLElement | null = null;
  private anchor: HTMLElement | null = null;
  private onClose: (() => void) | null = null;
  /** performance.now() of the last close caused by a press outside; that press shouldn't also act. */
  dismissedAt = -Infinity;

  constructor(private host: HTMLElement) {
    document.addEventListener('pointerdown', this.onDocDown, true);
  }

  get isOpen(): boolean { return this.box !== null; }
  isFor(anchor: HTMLElement): boolean { return this.anchor === anchor; }

  open(anchor: HTMLElement, content: HTMLElement, side: 'right' | 'left' | 'below' | 'above', onClose?: () => void): void {
    this.close();
    const box = document.createElement('div');
    box.className = 'bp-popover bp-pop-' + side;
    box.appendChild(content);
    this.host.appendChild(box);
    this.box = box; this.anchor = anchor; this.onClose = onClose ?? null;
    this.place(side);
  }

  close(): void {
    if (!this.box) return;
    this.box.remove();
    const cb = this.onClose;
    this.box = null; this.anchor = null; this.onClose = null;
    cb?.();
  }

  dispose(): void {
    this.close();
    document.removeEventListener('pointerdown', this.onDocDown, true);
  }

  private place(side: 'right' | 'left' | 'below' | 'above'): void {
    const box = this.box!, a = this.anchor!.getBoundingClientRect(), h = this.host.getBoundingClientRect();
    const bw = box.offsetWidth, bh = box.offsetHeight, gap = 12, pad = 8;
    let x: number, y: number;
    if (side === 'below' || side === 'above') {
      x = a.left + a.width / 2 - bw / 2 - h.left;
      y = side === 'below' ? a.bottom + gap - h.top : a.top - gap - bh - h.top;
    } else {
      x = side === 'right' ? a.right + gap - h.left : a.left - gap - bw - h.left;
      y = a.top + a.height / 2 - bh / 2 - h.top;
    }
    x = Math.max(pad, Math.min(h.width - bw - pad, x));
    y = Math.max(pad, Math.min(h.height - bh - pad, y));
    box.style.left = x + 'px';
    box.style.top = y + 'px';
  }

  private onDocDown = (e: PointerEvent): void => {
    if (!this.box) return;
    const t = e.target as Node;
    if (this.box.contains(t) || this.anchor?.contains(t)) return;
    this.dismissedAt = performance.now();
    this.close();
  };
}
