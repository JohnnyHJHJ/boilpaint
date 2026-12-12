import { invert, mul } from './geometry';
import type { Mat2D } from './types';

/**
 * Canvas coordinates → pixels of a picture layer's bitmap (bw x bh), for a layer drawn w x h under `transform`.
 * Drawing an erase item with this as its transform cuts the bitmap where the eraser went on the canvas.
 */
export function imageEraseMatrix(transform: Mat2D, w: number, h: number, bw: number, bh: number): Mat2D {
  return mul([bw / w, 0, 0, bh / h, 0, 0], invert(transform));
}
