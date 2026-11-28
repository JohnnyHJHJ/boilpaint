import { imageLayerFor, newId } from '../model/project';
import type { ImageLayer, Project } from '../model/types';
import { fitImageSize } from '../model/presets';
import { decodeBitmap } from '../render/assets';
import type { EditorAssets } from './editor';

/**
 * Decode a picture, shrink it to fit the artboard, store it as a PNG asset and return the layer description.
 * The original is decoded with EXIF orientation applied (phone photos); the stored PNG goes through decodeBitmap.
 */
export async function importImage(file: Blob, p: Project, assets: EditorAssets): Promise<Omit<ImageLayer, 'id' | 'kind'>> {
  const src = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const [w, h] = fitImageSize(src.width, src.height, p.width, p.height);
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, w, h);
    const blob = await c.convertToBlob({ type: 'image/png' });
    const bmp = await decodeBitmap(blob);
    const id = newId();
    assets.put(id, bmp);
    assets.putBlob?.(id, blob);
    return imageLayerFor(p, src.width, src.height, id);
  } finally {
    src.close();
  }
}
