import './ui/style.css';
import type { Project } from './model/types';
import { Autosaver, getAssets, loadProject, openDb, putAsset, requestPersistence, saveProject } from './storage/db';
import { makeThumb } from './storage/thumb';
import { decodeBitmap } from './render/assets';
import { openEditor, type EditorAssets } from './ui/editor';
import { openProjectsScreen } from './ui/projects';

const app = document.querySelector<HTMLDivElement>('#app')!;
const THUMB_EVERY_MS = 15000;

let screen: { close(): void } | null = null;
let session: { close(): Promise<void> } | null = null;

function showProjects(): void {
  screen?.close();
  screen = openProjectsScreen(app, { onOpen: (id) => void openProject(id), onCreated: (p) => void startEditor(p, new Map()) });
}

async function openProject(id: string): Promise<void> {
  const [p, blobs] = await Promise.all([loadProject(id), getAssets(id)]);
  if (!p) { showProjects(); return; }
  const bitmaps = new Map<string, ImageBitmap>();
  try {
    for (const [aid, blob] of blobs) bitmaps.set(aid, await decodeBitmap(blob));
  } catch (e) {
    console.error('asset decode failed', e);
  }
  await startEditor(p, bitmaps);
}

async function startEditor(initial: Project, bitmaps: Map<string, ImageBitmap>): Promise<void> {
  await session?.close();
  screen?.close();
  screen = null;

  let latest = initial;
  let thumbAt = 0, thumbDirty = true, ending = false;
  const assets: EditorAssets = {
    get: (id) => bitmaps.get(id),
    put: (id, bmp) => { bitmaps.set(id, bmp); },
    putBlob: (id, blob) => { void putAsset(latest.id, id, blob).catch((e) => console.error('asset save failed', e)); },
  };
  const saver = new Autosaver((p) => saveProject(p));
  const flush = () => { void saver.flush(); };
  const onVis = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', flush);

  async function saveWithThumb(): Promise<void> {
    const t = await makeThumb(latest, assets);
    thumbAt = Date.now();
    thumbDirty = false;
    await saveProject(latest, t);
  }
  const thumbTimer = window.setInterval(() => {
    if (thumbDirty && !ending && Date.now() - thumbAt >= THUMB_EVERY_MS) void saveWithThumb().catch((e) => console.error(e));
  }, THUMB_EVERY_MS);

  let editor: { close(): void } | null = null;
  const end = async () => {
    if (ending) return;
    ending = true;
    editor?.close(); // commits a pending selection through onChange first
    clearInterval(thumbTimer);
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', flush);
    try {
      await saver.flush();
      await saveWithThumb();
    } catch (e) {
      console.error('final save failed', e);
    }
    for (const b of bitmaps.values()) b.close();
    if (import.meta.env.DEV) delete (window as unknown as { __bp?: unknown }).__bp;
  };
  session = { close: end };

  editor = openEditor(app, initial, {
    assets,
    onChange: (p) => { latest = p; thumbDirty = true; saver.schedule(p); },
    onBack: () => { void end().then(() => { session = null; showProjects(); }); },
  });
  // A freshly created project is stored right away so it exists even if nothing is drawn.
  void saveProject(initial).catch((e) => console.error(e));

  if (import.meta.env.DEV) (window as unknown as { __bp: unknown }).__bp = { get project() { return latest; }, bitmaps };
}

void openDb().catch((e) => console.error('storage unavailable', e)).finally(() => { void requestPersistence(); showProjects(); });
