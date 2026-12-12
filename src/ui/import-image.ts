import { newId } from '../model/project';
import type { ImageLayer, Project } from '../model/types';
import { PLACE_LABELS, placeSize, type PlaceMode } from '../model/presets';
import { dragCrop, fullCrop, type CropHandle, type CropRect } from '../model/crop';
import { decodeBitmap } from '../render/assets';
import type { EditorAssets } from './editor';
import { button, modal } from './projects';
import { chips, el } from './tools';

export const PLACE_MODES: PlaceMode[] = ['fit', 'fill', 'original'];
const HANDLES: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/**
 * Stores the cropped picture and returns the layer for it, placed by `mode`. The stored PNG is the crop at its own
 * size, or smaller when the layer shows it smaller (an enlarged picture is stored at source size and drawn bigger).
 */
export async function placeImage(src: ImageBitmap, crop: CropRect, mode: PlaceMode, p: Project, assets: EditorAssets):
  Promise<Omit<ImageLayer, 'id' | 'kind'>> {
  const pl = placeSize(crop.w, crop.h, p.width, p.height, mode);
  const k = Math.min(1, pl.w / crop.w);
  const sw = Math.max(1, Math.round(crop.w * k)), sh = Math.max(1, Math.round(crop.h * k));
  const c = new OffscreenCanvas(sw, sh);
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, sw, sh);
  const blob = await c.convertToBlob({ type: 'image/png' });
  const bmp = await decodeBitmap(blob);
  const id = newId();
  assets.put(id, bmp);
  assets.putBlob?.(id, blob);
  return {
    name: `Image ${p.layers.filter((l) => l.kind === 'image').length + 1}`, visible: true, opacity: 1, asset: id, w: pl.w, h: pl.h,
    transform: [1, 0, 0, 1, pl.x, pl.y], boil: { type: 'boil', strength: 50 }, posterize: 0,
  };
}

/**
 * The picture import window: drag the crop box (corners, edges, or inside to move it), pick Fit / Fill / Original size,
 * then Import. Resolves the new layer, or null when cancelled.
 */
export async function openImageImport(file: Blob, p: Project, assets: EditorAssets): Promise<Omit<ImageLayer, 'id' | 'kind'> | null> {
  const src = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const iw = src.width, ih = src.height;
  return new Promise((resolve) => {
    let crop = fullCrop(iw, ih);
    let mode: PlaceMode = 'fit';
    let done = false;
    let busy = false;
    const finish = (r: Omit<ImageLayer, 'id' | 'kind'> | null) => { if (done) return; done = true; close(); src.close(); resolve(r); };

    const box = el('div', 'bp-iimport');
    box.appendChild(el('h2', 'bp-modal-title', 'Import picture'));
    const stage = el('div', 'bp-crop-stage');
    const view = el('canvas', 'bp-crop-img');
    const k = Math.min(400 / iw, 280 / ih);
    const PAD = 12; // room around the picture for the corner handles
    view.width = Math.max(1, Math.round(iw * k)); view.height = Math.max(1, Math.round(ih * k));
    view.getContext('2d')!.drawImage(src, 0, 0, view.width, view.height);
    const boxEl = el('div', 'bp-crop-box');
    boxEl.dataset.handle = 'move';
    for (const h of HANDLES) { const d = el('span', `bp-crop-h bp-crop-${h}`); d.dataset.handle = h; boxEl.appendChild(d); }
    stage.append(view, boxEl);
    box.appendChild(stage);

    // Where the picture lands on the canvas, in miniature.
    const where = el('div', 'bp-place-preview');
    const whereArt = el('div', 'bp-place-art');
    const wherePic = el('div', 'bp-place-pic');
    whereArt.appendChild(wherePic);
    where.appendChild(whereArt);
    const placeRow = el('div', 'bp-place-row');
    placeRow.append(chips<PlaceMode>(PLACE_MODES, PLACE_LABELS, mode, (m) => { mode = m; draw(); }), where);
    box.appendChild(placeRow);
    const size = el('p', 'bp-note');
    box.appendChild(size);

    const actions = el('div', 'bp-actions');
    const reset = button('Reset crop', '', () => { crop = fullCrop(iw, ih); draw(); });
    const go = button('Import', 'primary', () => void run());
    actions.append(reset, button('Cancel', '', () => finish(null)), go);
    box.appendChild(actions);

    function draw(): void {
      Object.assign(boxEl.style, {
        left: `${PAD + crop.x * k}px`, top: `${PAD + crop.y * k}px`, width: `${crop.w * k}px`, height: `${crop.h * k}px`,
      });
      const a = 64 / Math.max(p.width, p.height);
      whereArt.style.width = `${p.width * a}px`; whereArt.style.height = `${p.height * a}px`;
      const pl = placeSize(crop.w, crop.h, p.width, p.height, mode);
      Object.assign(wherePic.style, { left: `${pl.x * a}px`, top: `${pl.y * a}px`, width: `${pl.w * a}px`, height: `${pl.h * a}px` });
      size.textContent = `${Math.round(crop.w)} × ${Math.round(crop.h)} → ${pl.w} × ${pl.h} on the canvas`;
    }

    let drag: { handle: CropHandle; x: number; y: number; start: CropRect; id: number } | null = null;
    boxEl.addEventListener('pointerdown', (e) => {
      const h = (e.target as HTMLElement).dataset.handle as CropHandle | undefined;
      if (!h) return;
      e.preventDefault();
      drag = { handle: h, x: e.clientX, y: e.clientY, start: crop, id: e.pointerId };
      boxEl.setPointerCapture(e.pointerId);
    });
    boxEl.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const c = dragCrop(drag.start, drag.handle, (e.clientX - drag.x) / k, (e.clientY - drag.y) / k, iw, ih, Math.min(16, iw, ih));
      const x0 = Math.round(c.x), y0 = Math.round(c.y); // round the edges, so the box never pokes past the picture
      crop = { x: x0, y: y0, w: Math.min(iw, Math.round(c.x + c.w)) - x0, h: Math.min(ih, Math.round(c.y + c.h)) - y0 };
      draw();
    });
    const end = (e: PointerEvent) => { if (drag && e.pointerId === drag.id) drag = null; };
    boxEl.addEventListener('pointerup', end);
    boxEl.addEventListener('pointercancel', end);

    async function run(): Promise<void> {
      if (busy) return;
      busy = true; go.disabled = true;
      try { finish(await placeImage(src, crop, mode, p, assets)); }
      catch (err) { console.error('picture import failed', err); busy = false; go.disabled = false; }
    }

    // Taps outside never close it: a resting palm would throw the crop away. Cancel does.
    const close = modal(box, () => false, () => { if (!done) { done = true; src.close(); resolve(null); } });
    draw();
  });
}
