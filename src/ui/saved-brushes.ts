import type { BrushId } from '../model/types';
import { BRUSHES, BRUSH_LABELS, DEFAULT_SETTINGS, safeStorage, validSettings, type BrushSettings } from './tools';

/** A brush's settings saved under a name: it gets its own button in the Studio tool column. */
export interface SavedBrush { id: string; name: string; brush: BrushId; settings: BrushSettings }

export const SAVED_BRUSHES_KEY = 'boilpaint.saved-brushes.v1';
const MAX_NAME = 40;

/** "Pen 2", "Pen 3"…: the first number not taken by a saved brush of that kind. Pure. */
export function nextBrushName(list: readonly SavedBrush[], brush: BrushId): string {
  const base = BRUSH_LABELS[brush];
  const taken = new Set(list.map((b) => b.name));
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function loadSavedBrushes(storage: Pick<Storage, 'getItem'> | null = safeStorage()): SavedBrush[] {
  let raw: unknown;
  try { raw = JSON.parse(storage?.getItem(SAVED_BRUSHES_KEY) ?? '[]'); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  const out: SavedBrush[] = [];
  for (const r of raw as Array<Partial<SavedBrush> | null>) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !BRUSHES.includes(r.brush as BrushId)) continue;
    const brush = r.brush as BrushId;
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, MAX_NAME) : BRUSH_LABELS[brush];
    out.push({ id: r.id, name, brush, settings: validSettings(r.settings, DEFAULT_SETTINGS[brush]) });
  }
  return out;
}

export function saveSavedBrushes(list: readonly SavedBrush[], storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try { storage?.setItem(SAVED_BRUSHES_KEY, JSON.stringify(list)); } catch { /* quota or private mode */ }
}
