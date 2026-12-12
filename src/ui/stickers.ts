import { newId } from '../model/project';
import { layerHasContent } from '../model/anim';
import { MAX_STICKER_PARTS, nextSticker, stickerAssets, stickerProject, type Sticker } from '../model/sticker';
import type { Project } from '../model/types';
import { decodeBitmap } from '../render/assets';
import type { AssetCache } from '../render/brushes';
import { exportGif } from '../export/gif';
import { exportPng } from '../export/mp4';
import { deleteSticker, getStickerAssets, listStickers, saveSticker, stickerFor, type StoredSticker } from '../storage/db';
import { makeThumb } from '../storage/thumb';
import { saveOrShare } from './share';
import { button, modal } from './projects';
import { el } from './tools';

/**
 * Saves drawing p as a library sticker: a first save makes one, saving again replaces it (placed copies update the
 * next time their drawing opens). `blobOf` gives the drawing's stored pictures; `cache` its decoded ones (thumbnail).
 * Returns null when there is nothing to make a sticker of.
 */
export type StickerSave = { sticker: Sticker; again: boolean; missing: number } | 'empty' | 'too-big';

export async function saveDrawingAsSticker(
  p: Project, blobOf: (id: string) => Blob | undefined, cache: AssetCache,
): Promise<StickerSave> {
  const prev = await stickerFor(p.id);
  const s = nextSticker(prev, p, newId());
  if (!s) return 'too-big';
  if (!s.layers.some(layerHasContent)) return 'empty';
  const blobs = new Map<string, Blob>();
  let missing = 0;
  for (const id of stickerAssets(s)) { const b = blobOf(id); if (b) blobs.set(id, b); else missing++; }
  const thumb = await makeThumb(stickerProject(s), cache);
  await saveSticker(s, blobs, thumb);
  return { sticker: s, again: !!prev, missing };
}

/** What to tell the person after a save. */
export function stickerSaveMessage(r: StickerSave): string {
  if (r === 'empty') return 'Draw something first';
  if (r === 'too-big') return `A sticker holds up to ${MAX_STICKER_PARTS} layers: merge or hide some first`;
  const done = r.again ? 'Sticker updated' : 'Saved as a sticker';
  return r.missing ? `${done}, but ${r.missing} picture${r.missing > 1 ? 's were' : ' was'} missing` : done;
}

/** A sticker's pictures, stored and decoded. */
export async function loadStickerAssets(id: string): Promise<{ blobs: Map<string, Blob>; bitmaps: Map<string, ImageBitmap> }> {
  const blobs = await getStickerAssets(id);
  const bitmaps = new Map<string, ImageBitmap>();
  for (const [aid, b] of blobs) {
    try { bitmaps.set(aid, await decodeBitmap(b)); } catch (e) { console.error('sticker picture failed', aid, e); }
  }
  return { blobs, bitmaps };
}

const safeName = (n: string) => n.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'sticker';

async function exportSticker(s: StoredSticker, gif: boolean): Promise<void> {
  const { bitmaps } = await loadStickerAssets(s.id);
  const cache: AssetCache = { get: (id) => bitmaps.get(id) };
  const q = stickerProject(s);
  try {
    const blob = gif
      ? await exportGif(q, cache, () => {}, new AbortController().signal, { transparent: true })
      : await exportPng(q, cache);
    await saveOrShare(blob, `${safeName(s.name)}.${gif ? 'gif' : 'png'}`);
  } finally {
    for (const b of bitmaps.values()) b.close();
  }
}

export interface LibraryOpts {
  /** In the editor: save the open drawing as a sticker (shown as the first button). */
  saveCurrent?: { again: boolean; run(): Promise<void> };
  /** Tap a sticker to place it. */
  onPick?(s: StoredSticker): void;
  say(msg: string): void;
}

/** The sticker library: tap one to place it; ⋯ saves it as PNG / GIF or deletes it. */
export function openStickerLibrary(opts: LibraryOpts): void {
  const box = el('div', 'bp-stickers');
  box.appendChild(el('h2', 'bp-modal-title', 'Stickers'));
  const close = modal(box);
  if (opts.saveCurrent) {
    const save = opts.saveCurrent;
    const b = button(save.again ? 'Update this drawing’s sticker' : 'Save this drawing as a sticker', 'primary bp-st-save', () => {
      b.disabled = true;
      void save.run().then(() => { close(); openStickerLibrary({ ...opts, saveCurrent: { ...save, again: true } }); }, (e) => { console.error(e); opts.say('Could not save the sticker'); b.disabled = false; });
    });
    box.appendChild(b);
  }
  const grid = el('div', 'bp-st-grid');
  box.appendChild(grid);
  const urls: string[] = [];
  const done = el('div', 'bp-actions');
  done.appendChild(button('Done', '', () => { close(); }));
  box.appendChild(done);
  const observer = new MutationObserver(() => {
    if (!box.isConnected) { for (const u of urls) URL.revokeObjectURL(u); observer.disconnect(); }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  void listStickers().then((all) => {
    if (!all.length) { grid.appendChild(el('p', 'bp-note', 'No stickers yet.')); return; }
    for (const s of all) {
      const tile = el('div', 'bp-st-tile');
      const pick = el('button', 'bp-st-pick');
      pick.type = 'button';
      pick.setAttribute('aria-label', `Place ${s.name}`);
      if (s.thumb) {
        const img = el('img', 'bp-st-img');
        const u = URL.createObjectURL(s.thumb);
        urls.push(u);
        img.src = u;
        img.alt = '';
        pick.appendChild(img);
      }
      if (s.count > 1) pick.appendChild(el('span', 'bp-st-anim', '▶'));
      pick.disabled = !opts.onPick;
      pick.addEventListener('click', () => { close(); opts.onPick?.(s); });
      const name = el('div', 'bp-st-name', s.name);
      const more = el('button', 'bp-st-more', '⋯');
      more.type = 'button';
      more.setAttribute('aria-label', `${s.name} options`);
      more.addEventListener('click', () => stickerMenu(tile, s, () => { tile.remove(); }, opts.say));
      tile.append(pick, name, more);
      grid.appendChild(tile);
    }
  }, (e) => { console.error(e); grid.appendChild(el('p', 'bp-note', 'Could not load the stickers')); });
}

function stickerMenu(tile: HTMLElement, s: StoredSticker, removed: () => void, say: (m: string) => void): void {
  tile.querySelector('.bp-menu')?.remove();
  const menu = el('div', 'bp-menu bp-st-menu');
  const item = (label: string, fn: () => void, cls = '') => {
    const b = el('button', 'bp-menu-item ' + cls, label);
    b.type = 'button';
    b.addEventListener('click', () => { menu.remove(); fn(); });
    menu.appendChild(b);
  };
  const fail = (e: unknown) => { if ((e as Error)?.name !== 'AbortError') { console.error(e); say('Could not save the sticker file'); } };
  if (s.count > 1) item('Save as GIF', () => void exportSticker(s, true).catch(fail));
  item('Save as PNG', () => void exportSticker(s, false).catch(fail));
  item('Delete', () => {
    const box = el('div');
    box.appendChild(el('h2', 'bp-modal-title', 'Delete this sticker?'));
    box.appendChild(el('p', 'bp-note', 'Drawings that use it keep their copy.'));
    const close = modal(box);
    const actions = el('div', 'bp-actions');
    actions.append(button('Keep it', '', close), button('Delete', 'danger', () => {
      close();
      void deleteSticker(s.id).then(removed, (e) => { console.error(e); say('Could not delete the sticker'); });
    }));
    box.appendChild(actions);
  }, 'danger');
  tile.appendChild(menu);
  const off = (e: Event) => {
    if (menu.contains(e.target as Node)) return;
    menu.remove();
    document.removeEventListener('pointerdown', off, true);
  };
  setTimeout(() => document.addEventListener('pointerdown', off, true));
}
