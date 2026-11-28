import type { Project } from '../model/types';
import type { AssetCache } from '../render/brushes';
import { Compositor } from '../render/compositor';

const THUMB_LONG_SIDE = 256;

/** Renders boil frame 0 of the project, downscaled to ~256 px, as a PNG. Creates and frees one short-lived GL context. */
export async function makeThumb(p: Project, assets: AssetCache): Promise<Blob | undefined> {
  let comp: Compositor | null = null;
  try {
    const glCanvas = new OffscreenCanvas(p.width, p.height);
    comp = new Compositor(glCanvas);
    comp.setProject(p, assets);
    comp.render(0, null);
    const k = Math.min(1, THUMB_LONG_SIDE / Math.max(p.width, p.height));
    const out = new OffscreenCanvas(Math.max(1, Math.round(p.width * k)), Math.max(1, Math.round(p.height * k)));
    const g = out.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(glCanvas, 0, 0, out.width, out.height);
    return await out.convertToBlob({ type: 'image/png' });
  } catch (e) {
    console.error('thumbnail failed', e);
    return undefined;
  } finally {
    comp?.dispose();
  }
}
