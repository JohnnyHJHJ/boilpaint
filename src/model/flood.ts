export interface FloodResult { mask: Uint8Array; x: number; y: number; w: number; h: number }

/** 4-connected scanline flood fill. A pixel joins if its max RGBA channel difference from the start pixel is <= tolerance. */
export function floodFill(rgba: Uint8ClampedArray, w: number, h: number, x: number, y: number, tolerance = 32): FloodResult | null {
  const sx = Math.floor(x), sy = Math.floor(y);
  if (!(sx >= 0 && sy >= 0 && sx < w && sy < h)) return null;
  const si = (sy * w + sx) * 4;
  const r0 = rgba[si], g0 = rgba[si + 1], b0 = rgba[si + 2], a0 = rgba[si + 3];
  const match = (p: number) => {
    const i = p * 4;
    return Math.abs(rgba[i] - r0) <= tolerance && Math.abs(rgba[i + 1] - g0) <= tolerance && Math.abs(rgba[i + 2] - b0) <= tolerance && Math.abs(rgba[i + 3] - a0) <= tolerance;
  };
  const filled = new Uint8Array(w * h);
  const stack: number[] = [sx, sy];
  let minX = sx, maxX = sx, minY = sy, maxY = sy;
  while (stack.length) {
    const cy = stack.pop()!, cx = stack.pop()!;
    if (filled[cy * w + cx] || !match(cy * w + cx)) continue;
    let l = cx, r = cx;
    while (l > 0 && !filled[cy * w + l - 1] && match(cy * w + l - 1)) l--;
    while (r < w - 1 && !filled[cy * w + r + 1] && match(cy * w + r + 1)) r++;
    for (let i = l; i <= r; i++) filled[cy * w + i] = 1;
    if (l < minX) minX = l;
    if (r > maxX) maxX = r;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;
    for (const ny of [cy - 1, cy + 1]) {
      if (ny < 0 || ny >= h) continue;
      let inRun = false;
      for (let i = l; i <= r; i++) {
        const ok = !filled[ny * w + i] && match(ny * w + i);
        if (ok && !inRun) stack.push(i, ny);
        inRun = ok;
      }
    }
  }
  const mw = maxX - minX + 1, mh = maxY - minY + 1;
  const mask = new Uint8Array(mw * mh);
  for (let row = 0; row < mh; row++) for (let col = 0; col < mw; col++) if (filled[(minY + row) * w + minX + col]) mask[row * mw + col] = 255;
  return { mask, x: minX, y: minY, w: mw, h: mh };
}

/** How far a fill grows past its flood region, so no background seam shows under a line's soft edge. */
export const FILL_GROW_PX = 2;

/**
 * Grow a flood result by `r` px (4-connected steps, so it never jumps a 1 px diagonal line), with the crop box
 * grown to match and clamped to the w×h image. It only grows into soft fringe pixels of `rgba` (alpha < SOFT_ALPHA):
 * the anti-aliased edge of a line gets covered, a line's core never does (even at 0.9 or reduced opacity), and nothing leaks past it.
 */
export const SOFT_ALPHA = 128;
export function growFill(res: FloodResult, rgba: Uint8ClampedArray, w: number, h: number, r = FILL_GROW_PX): FloodResult {
  if (r <= 0) return res;
  const x0 = Math.max(0, res.x - r), y0 = Math.max(0, res.y - r);
  const x1 = Math.min(w, res.x + res.w + r), y1 = Math.min(h, res.y + res.h + r);
  const mw = x1 - x0, mh = y1 - y0;
  let cur = new Uint8Array(mw * mh);
  for (let row = 0; row < res.h; row++) {
    for (let col = 0; col < res.w; col++) {
      if (res.mask[row * res.w + col]) cur[(row + res.y - y0) * mw + col + res.x - x0] = 255;
    }
  }
  const open = (col: number, row: number) => rgba[((row + y0) * w + col + x0) * 4 + 3] < SOFT_ALPHA;
  for (let step = 0; step < r; step++) {
    const next = cur.slice();
    for (let row = 0; row < mh; row++) {
      for (let col = 0; col < mw; col++) {
        const i = row * mw + col;
        if (cur[i] || !open(col, row)) continue;
        if ((col > 0 && cur[i - 1]) || (col < mw - 1 && cur[i + 1]) || (row > 0 && cur[i - mw]) || (row < mh - 1 && cur[i + mw])) next[i] = 255;
      }
    }
    cur = next;
  }
  return { mask: cur, x: x0, y: y0, w: mw, h: mh };
}
