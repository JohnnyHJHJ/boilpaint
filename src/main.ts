import { updatePlaced, type Sticker } from './model/sticker';
import { layerHasContent } from './model/anim';
import '@fontsource/fredoka/latin-400.css';
import '@fontsource/fredoka/latin-500.css';
import '@fontsource/fredoka/latin-600.css';
import '@fontsource/pixelify-sans/latin-500.css';
import './ui/style.css';
import type { Project } from './model/types';
import { Autosaver, deleteAssetsExcept, deleteProject, getAssets, getSticker, getStickerAssets, loadProject, onDbOutdated, openDb, putAsset, requestPersistence, saveProject } from './storage/db';
import { saveBoilFile } from './storage/file';
import { idleThumbDue, makeThumb } from './storage/thumb';
import { decodeBitmap } from './render/assets';
import { assetsToDecode, referencedAssets } from './model/assets';
import { FrameWindow } from './render/frame-window';
import { openEditor, type EditorAssets, type EditorDeps } from './ui/editor';
import { button, fileName, modal, openProjectsScreen } from './ui/projects';
import { saveOrShare } from './ui/share';
import { el } from './ui/tools';
import { applyScheme, loadScheme } from './ui/theme';

applyScheme(document.documentElement, loadScheme()); // before any screen is built, so the home screen is themed too

const app = document.querySelector<HTMLDivElement>('#app')!;
const BANNER_TEXT = "Can't save — storage is full or blocked. Save a .boil file to keep your work.";

let storageOk = true; // false: IndexedDB is unavailable and drawings live in memory only
let screen: { close(): void } | null = null;
let session: { close(): Promise<void> } | null = null;
let opening = false; // one editor at a time, even on a double tap

// ---- save-failure banner (persists across screens until a later save succeeds) ----
let rescue: { project: () => Project; blobs: Map<string, Blob> } | null = null;
const banner = el('div', 'bp-savebanner');
banner.hidden = true;
banner.setAttribute('role', 'alert');
const bannerText = el('span', '', BANNER_TEXT);
const bannerBtn = el('button', '', 'Save file');
bannerBtn.type = 'button';
bannerBtn.addEventListener('click', () => {
  const r = rescue;
  if (!r) return;
  const p = r.project();
  void saveBoilFile(p, r.blobs).then((b) => saveOrShare(b, fileName(p.name))).catch((e) => { console.error('rescue save failed', e); say("Couldn't save the file."); });
});
banner.append(bannerText, bannerBtn);
document.body.appendChild(banner);
const saveFailed = () => { banner.hidden = false; };
const saveWorked = () => { if (storageOk) banner.hidden = true; };

function showProjects(): void {
  screen?.close();
  screen = openProjectsScreen(app, {
    storageOk,
    onOpen: (id) => void guarded(() => openProject(id)),
    onCreated: (p, assets, video) => void guarded(() => openNew(p, assets, video)),
  });
}

async function guarded(fn: () => Promise<void>): Promise<void> {
  if (opening) return;
  opening = true;
  try { await fn(); } catch (e) { console.error(e); } finally { opening = false; }
}

/** Decodes the pictures the drawing uses up front, except video frames, which load on demand (see FrameWindow). */
async function decodeAll(blobs: Map<string, Blob>, p: Project): Promise<Map<string, ImageBitmap>> {
  const bitmaps = new Map<string, ImageBitmap>();
  const wanted = assetsToDecode(p, blobs.keys());
  for (const [aid, blob] of blobs) {
    if (!wanted.has(aid)) continue;
    try { bitmaps.set(aid, await decodeBitmap(blob)); } catch (e) { console.error('asset decode failed', aid, e); }
  }
  return bitmaps;
}

/** Stickers saved again since this drawing placed them: copy in the new version (same spot) and its pictures. */
async function refreshPlacedStickers(p: Project, blobs: Map<string, Blob>): Promise<Project> {
  const ids = new Set(p.layers.flatMap((l) => (l.kind === 'sticker' ? [l.stickerId] : [])));
  if (!ids.size || !storageOk) return p;
  try {
    const library = new Map<string, Sticker>();
    for (const sid of ids) { const s = await getSticker(sid); if (s) library.set(sid, s); }
    const next = updatePlaced(p, library);
    if (next === p) return p;
    for (const l of next.layers) {
      if (l.kind !== 'sticker' || !p.layers.some((o) => o.id === l.id && o.kind === 'sticker' && o.rev !== l.rev)) continue;
      for (const [aid, blob] of await getStickerAssets(l.stickerId)) {
        if (blobs.has(aid)) continue;
        blobs.set(aid, blob);
        await putAsset(p.id, aid, blob);
      }
    }
    const saved = { ...next, updatedAt: Date.now() };
    await saveProject(saved);
    return saved;
  } catch (e) {
    console.error('sticker update failed', e);
    return p; // the drawing still opens, with the copies it had
  }
}

async function openProject(id: string): Promise<void> {
  const [loaded, blobs] = await Promise.all([loadProject(id), getAssets(id)]);
  if (!loaded) { showProjects(); return; }
  const p = await refreshPlacedStickers(loaded, blobs);
  // Leftovers from a session that never closed cleanly (the app was swiped away) go now, before anything decodes.
  const keep = referencedAssets(p);
  if ([...blobs.keys()].some((k) => !keep.has(k))) {
    for (const k of [...blobs.keys()]) if (!keep.has(k)) blobs.delete(k);
    void deleteAssetsExcept(p.id, keep).catch((e) => console.error('asset cleanup failed', e));
  }
  await startEditor(p, blobs, await decodeAll(blobs, p));
}

async function openNew(p: Project, assets?: Map<string, Blob>, video?: Blob): Promise<void> {
  const blobs = assets ?? new Map<string, Blob>();
  await startEditor(p, blobs, await decodeAll(blobs, p), video);
}

let toastTimer = 0;
function say(msg: string): void {
  let t = document.querySelector<HTMLElement>('.bp-maintoast');
  if (!t) { t = el('div', 'bp-toast bp-maintoast'); t.style.position = 'fixed'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t!.classList.remove('show'), 2400);
}

const hasContent = (p: Project) => p.layers.some(layerHasContent);

/** Fallback mode only: Back would drop the drawing, so ask first. Cancel just closes the dialog. */
function confirmUnsaved(save: () => void, discard: () => void): void {
  const box = el('div');
  box.appendChild(el('h2', 'bp-modal-title', 'Not saved on this device'));
  box.appendChild(el('p', 'bp-note', "This drawing isn't saved on this device. Save a file first?"));
  const actions = el('div', 'bp-actions');
  const close = modal(box);
  actions.append(
    button('Cancel', '', close),
    button('Discard', 'danger', () => { close(); discard(); }),
    button('Save file', 'primary', () => { close(); save(); }),
  );
  box.appendChild(actions);
}

async function startEditor(initial: Project, blobs: Map<string, Blob>, bitmaps: Map<string, ImageBitmap>, startFile?: Blob): Promise<void> {
  await session?.close();
  screen?.close();
  screen = null;

  let latest = initial;
  let thumbAt = 0, thumbDirty = true, thumbBusy = false, changes = 0, lastActivity = 0, ending = false;
  rescue = { project: () => latest, blobs };
  if (!storageOk) saveFailed();
  // Enough for the frame shown, one behind and playback's read-ahead.
  const frames = new FrameWindow(async (id) => {
    const blob = blobs.get(id);
    return blob ? decodeBitmap(blob) : null;
  }, 16);
  const assets: EditorAssets = {
    get: (id) => bitmaps.get(id) ?? frames.get(id),
    ensure: (ids) => frames.ensure(ids.filter((id) => !bitmaps.has(id))),
    put: (id, bmp) => { bitmaps.set(id, bmp); },
    blob: (id) => blobs.get(id),
    release: (id) => { bitmaps.get(id)?.close(); bitmaps.delete(id); blobs.delete(id); }, // saved copies are swept on close
    putBlob: (id, blob) => {
      blobs.set(id, blob);
      if (storageOk) void putAsset(latest.id, id, blob).catch((e) => { console.error('asset save failed', e); saveFailed(); });
    },
  };
  const saver = new Autosaver(
    async (p) => { if (storageOk) await saveProject(p); },
    800,
    saveFailed,
    saveWorked,
  );
  const flush = () => { void saver.flush(); };

  /** Saves the newest project with a fresh thumbnail (drawn small with Canvas 2D: cheap, no GL). */
  async function saveWithThumb(): Promise<void> {
    const seen = changes;
    const t = await makeThumb(latest, assets);
    thumbAt = Date.now();
    if (changes === seen) thumbDirty = false; // an edit made while drawing it still wants a newer one
    if (storageOk) await saveProject(latest, t);
  }
  const thumbNow = () => {
    if (thumbBusy || !thumbDirty) return;
    thumbBusy = true;
    void saveWithThumb().then(saveWorked, (e) => { console.error(e); saveFailed(); }).finally(() => { thumbBusy = false; });
  };
  const onVis = () => {
    if (document.visibilityState !== 'hidden') return;
    flush();
    if (!ending) thumbNow();
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', flush);
  // Thumbnails wait for a pause in drawing (never mid-stroke): no pen or touch for THUMB_IDLE_MS, at most every THUMB_MIN_GAP_MS.
  const noteActivity = () => { lastActivity = Date.now(); };
  const activityEvents = ['pointerdown', 'pointermove', 'pointerup'] as const;
  for (const t of activityEvents) document.addEventListener(t, noteActivity, { capture: true, passive: true });
  const thumbTimer = window.setInterval(() => {
    if (!ending && idleThumbDue({ dirty: thumbDirty, now: Date.now(), lastActivity, thumbAt })) thumbNow();
  }, 1000);
  const stopTimers = () => {
    clearInterval(thumbTimer);
    for (const t of activityEvents) document.removeEventListener(t, noteActivity, { capture: true });
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', flush);
  };

  let editor: { close(): void } | null = null;
  const end = async () => {
    if (ending) return;
    ending = true;
    editor?.close(); // commits a pending selection through onChange first
    stopTimers();
    try {
      await saver.flush();
      await saveWithThumb();
      saveWorked();
      // Undo history ends with the session, so pictures no layer uses any more (undone or replaced video imports) can go.
      const keep = referencedAssets(latest);
      for (const id of [...blobs.keys()]) if (!keep.has(id)) blobs.delete(id);
      if (storageOk) void deleteAssetsExcept(latest.id, keep).catch((e) => console.error('asset cleanup failed', e));
    } catch (e) {
      console.error('final save failed', e);
      saveFailed(); // the banner stays up on the projects screen; its Save file button still holds this drawing
    }
    saver.dispose(); // no stale retry may overwrite a newer save after this session

    for (const b of bitmaps.values()) b.close();
    frames.close();
    if (import.meta.env.DEV) delete (window as unknown as { __bp?: unknown }).__bp;
  };
  session = { close: end };

  const opts: EditorDeps = {
    assets,
    startFile,
    onStartFileDropped: () => {
      const id = latest.id;
      void end().then(async () => {
        session = null;
        if (!hasContent(latest)) await deleteProject(id).catch((e) => console.error('could not remove the empty drawing', e));
        showProjects();
      });
    },
    onChange: (p) => { latest = p; thumbDirty = true; changes++; saver.schedule(p); },
    onBack: () => {
      const leave = () => void end().then(() => { session = null; showProjects(); });
      if (storageOk || !hasContent(latest)) { leave(); return; }
      confirmUnsaved(
        () => {
          const p = latest;
          void saveBoilFile(p, blobs).then((b) => saveOrShare(b, fileName(p.name))).then(
            (done) => { if (done) leave(); else say('Not saved — still here.'); },
            (e) => { console.error('save failed', e); say('Not saved — still here.'); },
          );
        },
        leave,
      );
    },
  };
  try {
    editor = openEditor(app, initial, opts);
  } catch (e) {
    // Graphics unavailable (no WebGL2, context limit, canvas over the GPU limit): back to the projects, nothing left running.
    console.error('editor failed to open', e);
    ending = true;
    stopTimers();
    saver.dispose();
    for (const b of bitmaps.values()) b.close();
    frames.close();
    rescue = null;
    session = null;
    showProjects();
    say("Couldn't open the drawing (graphics unavailable)");
    return;
  }
  // A freshly created project is stored right away so it exists even if nothing is drawn.
  if (storageOk) void saveProject(initial).catch((e) => { console.error(e); saveFailed(); });

  if (import.meta.env.DEV) (window as unknown as { __bp: unknown }).__bp = { get project() { return latest; }, bitmaps, assets };
}

onDbOutdated(() => {
  // Drawings are safe in storage, but this copy of the app is older than it: saving here would fail.
  bannerText.textContent = 'Boilpaint was updated. Reload this page to keep saving (your drawings are safe).';
  banner.hidden = false;
});
openDb().then(
  () => { void requestPersistence(); },
  (e) => { console.error('storage unavailable', e); storageOk = false; },
).finally(showProjects);
