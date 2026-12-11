/**
 * Video frames are decoded on demand and only a few are kept: a long clip as full-size bitmaps would not fit in a
 * tablet's memory. `ensure` marks ids as the newest wanted, loads the missing ones and drops (closing) the oldest
 * beyond `capacity`. A load that finishes after its id was dropped, or after close(), is closed and not kept.
 */
export class FrameWindow {
  private order: string[] = []; // wanted ids, oldest first
  private bitmaps = new Map<string, ImageBitmap>();
  private loading = new Map<string, Promise<void>>();
  private closed = false;
  private running = 0;
  private waiting: Array<() => void> = [];

  /** `parallel`: decodes at once; while scrubbing, queued frames that are no longer wanted are skipped. */
  constructor(private load: (id: string) => Promise<ImageBitmap | null>, private capacity: number, private parallel = 3) {}

  get(id: string): ImageBitmap | undefined {
    return this.bitmaps.get(id);
  }

  async ensure(ids: string[]): Promise<void> {
    if (this.closed) return;
    const want = [...new Set(ids)].slice(-this.capacity);
    this.order = this.order.filter((id) => !want.includes(id)).concat(want);
    while (this.order.length > this.capacity) this.drop(this.order.shift()!);
    await Promise.all(want.map((id) => this.start(id)));
  }

  close(): void {
    this.closed = true;
    for (const b of this.bitmaps.values()) b.close();
    this.bitmaps.clear();
    this.order = [];
  }

  private start(id: string): Promise<void> {
    if (this.bitmaps.has(id)) return Promise.resolve();
    let job = this.loading.get(id);
    if (!job) {
      const run = () => (this.closed || !this.order.includes(id) ? Promise.resolve(null) : this.load(id));
      const begun = this.running < this.parallel ? (this.running++, run()) : this.slot().then(run);
      job = begun.then(
        (bmp) => {
          if (!bmp) return;
          if (this.closed || !this.order.includes(id)) bmp.close();
          else this.bitmaps.set(id, bmp);
        },
        (e) => { console.error('frame decode failed', id, e); },
      ).finally(() => { this.loading.delete(id); this.release(); });
      this.loading.set(id, job);
    }
    return job;
  }

  /** Waits for a decode slot; release() hands its slot straight over. */
  private slot(): Promise<void> {
    return new Promise((r) => this.waiting.push(r));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next(); else this.running--;
  }

  private drop(id: string): void {
    const b = this.bitmaps.get(id);
    if (b) { b.close(); this.bitmaps.delete(id); }
  }
}
