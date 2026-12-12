import type { Item, Project } from './types';

/** Every asset id the project still uses: image pictures, video frames, and fill masks on any frame. */
export function referencedAssets(p: Project): Set<string> {
  const out = new Set<string>();
  const items = (list: readonly Item[]) => { for (const it of list) if (it.kind === 'fill') out.add(it.mask); };
  const layer = (l: Project['layers'][number]): void => {
    if (l.kind === 'image') out.add(l.asset);
    else if (l.kind === 'video') { out.add(l.asset); for (const f of l.frames) out.add(f); }
    else if (l.kind === 'sticker') l.layers.forEach(layer);
    else { items(l.items); for (const f of l.frames ?? []) items(f); }
  };
  p.layers.forEach(layer);
  return out;
}

/**
 * Which stored assets to decode when a drawing opens: the ones it uses, minus video frames (they load on demand).
 * Leftovers (undone or replaced imports, an import cut short by the app closing) are never decoded.
 */
export function assetsToDecode(p: Project, stored: Iterable<string>): Set<string> {
  const used = referencedAssets(p);
  const video = new Set(p.layers.flatMap((l) => (l.kind === 'video' ? l.frames : [])));
  const out = new Set<string>();
  for (const id of stored) if (used.has(id) && !video.has(id)) out.add(id);
  return out;
}
