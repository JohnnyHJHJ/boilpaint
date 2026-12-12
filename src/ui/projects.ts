import { assetsToDecode } from '../model/assets';
import { saveDrawingAsSticker } from './stickers';
import { decodeBitmap } from '../render/assets';
import { CANVAS_PRESETS, clampCanvasSize, closestPreset, matchCanvasSize } from '../model/presets';
import { probeVideo } from '../media/video-decode';
import { isVideoFile } from '../model/video-sampling';
import { createProject, newId } from '../model/project';
import type { Project } from '../model/types';
import { deleteProject, getAssets, listProjects, loadProject, putAsset, saveProject, type ProjectMeta } from '../storage/db';
import { openBoilFile, saveBoilFile } from '../storage/file';
import { saveOrShare } from './share';
import { el } from './tools';

export interface ProjectsDeps {
  onOpen(id: string): void;
  /** A new project to open (saved already when storage works; `assets` only when it does not). */
  onCreated(p: Project, assets?: Map<string, Blob>, video?: Blob): void;
  /** False when IndexedDB is unavailable: drawings are kept in memory only. */
  storageOk: boolean;
}

const BACKGROUNDS = ['#ffffff', '#fff6dc', '#ffe3ec', '#dff3ff', '#e5f7e1', '#2b2840'];
export const fileName = (name: string) => (name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'drawing') + '.boil';

/**
 * A small modal over the screen; returns a close function. Backdrop/Escape close it unless `canDismiss` says no.
 * `onClose` runs once however it closes.
 */
export function modal(content: HTMLElement, canDismiss: () => boolean = () => true, onClose?: () => void): () => void {
  const back = el('div', 'bp-modal-back');
  const box = el('div', 'bp-modal');
  box.appendChild(content);
  back.appendChild(box);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    back.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && canDismiss()) close(); };
  back.addEventListener('pointerdown', (e) => { if (e.target === back && canDismiss()) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(back);
  return close;
}

export function button(label: string, cls: string, fn: () => void): HTMLButtonElement {
  const b = el('button', 'bp-mbtn ' + cls, label);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}

function aspectIcon(w: number, h: number): HTMLElement {
  const box = el('span', 'bp-aspect');
  const k = 34 / Math.max(w, h);
  box.style.width = Math.round(w * k) + 'px';
  box.style.height = Math.round(h * k) + 'px';
  return box;
}

export function openNewCanvasDialog(onCreate: (opts: { width: number; height: number; background: string }) => void,
  opts: { match?: [number, number] } = {}): void {
  const box = el('div', 'bp-newcanvas');
  box.appendChild(el('h2', 'bp-modal-title', 'New Canvas'));
  box.appendChild(el('div', 'bp-row-label', 'Aspect ratio'));
  // "Match": the imported file's own shape, sized like the presets. It comes first and is picked when given.
  const presets = opts.match ? [{ label: 'Match', w: opts.match[0], h: opts.match[1] }, ...CANVAS_PRESETS] : CANVAS_PRESETS;
  let [w, h] = opts.match ?? [1080, 1920];
  let bg = BACKGROUNDS[0];
  const grid = el('div', 'bp-presets');
  const wIn = el('input', 'bp-num'), hIn = el('input', 'bp-num');
  for (const i of [wIn, hIn]) { i.type = 'number'; i.inputMode = 'numeric'; i.min = '16'; i.max = '4096'; }
  const res = el('span', 'bp-res');
  const presetBtns: HTMLButtonElement[] = [];
  const sync = (fromPreset = false) => {
    const [cw, ch] = clampCanvasSize(+wIn.value || 0, +hIn.value || 0);
    w = cw; h = ch;
    res.textContent = `${w} × ${h}`;
    let on = false; // only one lights up when Match equals a preset
    presets.forEach((p, i) => { const hit = !on && p.w === w && p.h === h; on ||= hit; presetBtns[i].classList.toggle('on', hit); });
    if (fromPreset) { wIn.value = String(w); hIn.value = String(h); }
  };
  presets.forEach((p) => {
    const b = el('button', 'bp-preset');
    b.type = 'button';
    b.append(aspectIcon(p.w, p.h), el('span', '', p.label));
    b.addEventListener('click', () => { wIn.value = String(p.w); hIn.value = String(p.h); sync(true); });
    presetBtns.push(b);
    grid.appendChild(b);
  });
  wIn.value = String(w); hIn.value = String(h);
  wIn.addEventListener('input', () => sync());
  hIn.addEventListener('input', () => sync());
  box.appendChild(grid);

  const custom = el('div', 'bp-custom');
  custom.append(el('span', 'bp-row-label', 'Custom'), wIn, el('span', '', '×'), hIn);
  box.appendChild(custom);

  box.appendChild(el('div', 'bp-row-label', 'Background'));
  const sw = el('div', 'bp-bgs');
  BACKGROUNDS.forEach((c) => {
    const b = el('button', 'bp-bg' + (c === bg ? ' on' : ''));
    b.type = 'button';
    b.style.background = c;
    b.setAttribute('aria-label', 'Background ' + c);
    b.addEventListener('click', () => { bg = c; sw.querySelectorAll('.bp-bg').forEach((x) => x.classList.toggle('on', x === b)); });
    sw.appendChild(b);
  });
  box.appendChild(sw);

  const resRow = el('div', 'bp-res-row');
  resRow.append(el('span', 'bp-row-label', 'Resolution'), res);
  box.appendChild(resRow);
  sync();

  const actions = el('div', 'bp-actions');
  const close = modal(box);
  actions.append(
    button('Cancel', '', close),
    button('Create', 'primary', () => {
      sync();
      close();
      onCreate({ width: w, height: h, background: bg });
    }),
  );
  box.appendChild(actions);
}

function askText(title: string, value: string, ok: string, done: (v: string) => void): void {
  const box = el('div');
  box.appendChild(el('h2', 'bp-modal-title', title));
  const input = el('input', 'bp-text');
  input.type = 'text'; input.value = value; input.maxLength = 60;
  box.appendChild(input);
  const actions = el('div', 'bp-actions');
  const close = modal(box);
  const go = () => { const v = input.value.trim(); close(); if (v) done(v); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  actions.append(button('Cancel', '', close), button(ok, 'primary', go));
  box.appendChild(actions);
  input.focus();
  input.select();
}

function confirmDelete(name: string, done: () => void): void {
  const box = el('div');
  box.appendChild(el('h2', 'bp-modal-title', 'Delete this drawing?'));
  box.appendChild(el('p', 'bp-note', `"${name}" will be gone for good. Save it as a file first if you might want it back.`));
  const actions = el('div', 'bp-actions');
  const close = modal(box);
  actions.append(button('Keep it', '', close), button('Delete', 'danger', () => { close(); done(); }));
  box.appendChild(actions);
}

async function duplicate(id: string): Promise<void> {
  const [p, assets] = await Promise.all([loadProject(id), getAssets(id)]);
  if (!p) return;
  const now = Date.now();
  const copy: Project = { ...p, id: newId(), name: `${p.name} copy`, createdAt: now, updatedAt: now };
  for (const [aid, blob] of assets) await putAsset(copy.id, aid, blob);
  await saveProject(copy);
}

/** Decodes the drawing's pictures (not video frames: stickers leave video out). */
async function decodeBlobs(blobs: Map<string, Blob>, p: Project): Promise<{ bitmaps: Map<string, ImageBitmap> }> {
  const bitmaps = new Map<string, ImageBitmap>();
  const wanted = assetsToDecode(p, blobs.keys());
  for (const [id, b] of blobs) { if (!wanted.has(id)) continue; try { bitmaps.set(id, await decodeBitmap(b)); } catch { /* left out of the thumbnail */ } }
  return { bitmaps };
}

async function exportFile(id: string): Promise<void> {
  const [p, assets] = await Promise.all([loadProject(id), getAssets(id)]);
  if (!p) return;
  await saveOrShare(await saveBoilFile(p, assets), fileName(p.name));
}

export function nextDrawingName(names: string[]): string {
  let n = 0;
  for (const name of names) {
    const m = /^Drawing (\d+)$/.exec(name);
    if (m) n = Math.max(n, +m[1]);
  }
  return `Drawing ${n + 1}`;
}

/** Renders the projects screen into root; returns a teardown. */
export function openProjectsScreen(root: HTMLElement, deps: ProjectsDeps): { close(): void } {
  const screen = el('div', 'bp-projects');
  const head = el('header', 'bp-phead');
  head.appendChild(el('h1', 'bp-ptitle', 'Boilpaint'));
  const openBtn = button('Open file', 'bp-openfile', () => fileInput.click());
  const importBtn = button('Import photo or video', 'bp-openfile primary', () => mediaInput.click());
  const mediaInput = el('input');
  mediaInput.type = 'file';
  mediaInput.accept = 'image/*,video/*';
  mediaInput.hidden = true;
  mediaInput.addEventListener('change', () => {
    const f = mediaInput.files?.[0];
    mediaInput.value = '';
    if (f) void newFromMedia(f).catch((e) => { console.error(e); say('That file did not open'); });
  });
  const fileInput = el('input');
  fileInput.type = 'file';
  // Drive and chat apps often label .boil files as octet-stream; listing it keeps them pickable. The contents are checked on open.
  fileInput.accept = '.boil,application/zip,application/octet-stream,video/*';
  fileInput.hidden = true;
  const headBtns = el('div', 'bp-phead-btns');
  headBtns.append(importBtn, openBtn);
  head.append(headBtns, fileInput, mediaInput);
  const grid = el('div', 'bp-pgrid');
  const toast = el('div', 'bp-toast');
  screen.append(head);
  if (!deps.storageOk) screen.appendChild(el('div', 'bp-notice', "Storage unavailable — drawings won't be kept; use Save file."));
  screen.append(grid, toast);
  root.appendChild(screen);

  let urls: string[] = [];
  let metas: ProjectMeta[] = [];
  let disposed = false;
  let toastTimer = 0;
  const say = (m: string) => {
    toast.textContent = m;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('show'), 2400);
  };

  const guard = (fn: () => Promise<void>, fail: string) => async () => {
    try { await fn(); } catch (e) { console.error(e); say(fail); }
  };

  /** A video starts a new drawing shaped like the clip; the editor then opens the import window for it. */
  async function newFromVideo(f: File): Promise<void> {
    let w = 1920, h = 1080;
    try { const info = await probeVideo(f); if (info.width && info.height) { w = info.width; h = info.height; } } catch (e) { console.warn(e); }
    const preset = closestPreset(w, h);
    const name = f.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Video drawing';
    deps.onCreated(createProject({ name, width: preset.w, height: preset.h, background: '#ffffff' }), undefined, f);
  }

  /** Home-screen import: New Canvas opens set to the file's own shape, then the editor imports the file into it. */
  async function newFromMedia(f: File): Promise<void> {
    let w = 1920, h = 1080;
    if (isVideoFile(f)) {
      try { const info = await probeVideo(f); if (info.width && info.height) [w, h] = info.rotation === 90 || info.rotation === 270 ? [info.height, info.width] : [info.width, info.height]; } catch (e) { console.warn(e); }
    } else {
      const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
      [w, h] = [bmp.width, bmp.height];
      bmp.close();
    }
    const name = f.name.replace(/\.[^.]+$/, '').slice(0, 40) || nextDrawingName(metas.map((x) => x.name));
    openNewCanvasDialog((o) => deps.onCreated(createProject({ name, ...o }), undefined, f), { match: matchCanvasSize(w, h) });
  }

  async function importFile(f: File): Promise<void> {
    if (isVideoFile(f)) { await newFromVideo(f); return; }
    try {
      const { project, assets } = await openBoilFile(f);
      const now = Date.now();
      const p = { ...project, updatedAt: now };
      if (!deps.storageOk) { deps.onCreated(p, assets); return; }
      for (const [id, blob] of assets) await putAsset(p.id, id, blob);
      await saveProject(p);
      say(`Opened "${p.name}"`);
      await refresh();
    } catch (e) {
      say((e as Error).message === 'Not a Boilpaint file' ? 'That is not a Boilpaint file' : 'That file did not open');
      if ((e as Error).message !== 'Not a Boilpaint file') console.error(e);
    }
  }
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (f) void importFile(f);
  });
  function openMenu(anchor: HTMLElement, m: ProjectMeta): void {
    document.querySelector('.bp-menu')?.remove();
    const menu = el('div', 'bp-menu');
    const item = (label: string, fn: () => void, cls = '') => {
      const b = el('button', 'bp-menu-item ' + cls, label);
      b.type = 'button';
      b.addEventListener('click', () => { menu.remove(); fn(); });
      menu.appendChild(b);
    };
    item('Rename', () => askText('Rename', m.name, 'Save', (v) => void guard(async () => {
      const p = await loadProject(m.id);
      if (p) { await saveProject({ ...p, name: v, updatedAt: Date.now() }); await refresh(); }
    }, 'Could not rename')()));
    item('Duplicate', () => void guard(async () => { await duplicate(m.id); await refresh(); }, 'Could not duplicate')());
    item('Save as file', () => void guard(() => exportFile(m.id), 'Could not save the file')());
    item('Save as sticker', () => void guard(async () => {
      const [p, blobs] = await Promise.all([loadProject(m.id), getAssets(m.id)]);
      if (!p) return;
      const { bitmaps } = await decodeBlobs(blobs, p);
      try {
        const r = await saveDrawingAsSticker(p, (id) => blobs.get(id), { get: (id) => bitmaps.get(id) });
        say(!r ? 'Draw something first' : r.again ? 'Sticker updated' : 'Saved as a sticker');
      } finally {
        for (const b of bitmaps.values()) b.close();
      }
    }, 'Could not save the sticker')());
    item('Delete', () => confirmDelete(m.name, () => void guard(async () => { await deleteProject(m.id); await refresh(); }, 'Could not delete')()), 'danger');
    anchor.parentElement!.appendChild(menu);
    const off = (e: Event) => {
      if (menu.contains(e.target as Node) || anchor.contains(e.target as Node)) return;
      menu.remove();
      document.removeEventListener('pointerdown', off, true);
    };
    document.addEventListener('pointerdown', off, true);
  }

  function tile(m: ProjectMeta): HTMLElement {
    const t = el('div', 'bp-tile');
    const open = el('button', 'bp-tile-art');
    open.type = 'button';
    open.setAttribute('aria-label', `Open ${m.name}`);
    if (m.thumb) {
      const url = URL.createObjectURL(m.thumb);
      urls.push(url);
      const img = el('img');
      img.src = url; img.alt = ''; img.draggable = false;
      open.appendChild(img);
    } else {
      open.classList.add('empty');
    }
    open.addEventListener('click', () => deps.onOpen(m.id));
    const more = el('button', 'bp-tile-more', '⋯');
    more.type = 'button';
    more.setAttribute('aria-label', `${m.name} menu`);
    more.addEventListener('click', () => openMenu(more, m));
    t.append(open, more, el('div', 'bp-tile-name', m.name));
    return t;
  }

  async function refresh(): Promise<void> {
    metas = deps.storageOk ? await listProjects() : [];
    if (disposed) return;
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
    grid.replaceChildren();
    const nt = el('div', 'bp-tile');
    const nb = el('button', 'bp-tile-art bp-new');
    nb.type = 'button';
    nb.setAttribute('aria-label', 'New drawing');
    nb.append(el('span', 'bp-plus', '+'), el('span', 'bp-new-label', 'New'));
    nb.addEventListener('click', () => openNewCanvasDialog(async (o) => {
      try {
        const p = createProject({ name: nextDrawingName(metas.map((x) => x.name)), ...o });
        if (deps.storageOk) await saveProject(p);
        deps.onCreated(p);
      } catch (e) { console.error(e); say('Could not create the canvas'); }
    }));
    nt.append(nb, el('div', 'bp-tile-name', ' '));
    grid.appendChild(nt);
    for (const m of metas) grid.appendChild(tile(m));
    if (!metas.length) grid.appendChild(el('p', 'bp-empty', 'Nothing here yet. Tap New to start your first wobbly drawing, or open a .boil file.'));
  }
  refresh().catch((e) => { console.error(e); say('Could not load your drawings'); });

  return {
    close() {
      disposed = true;
      for (const u of urls) URL.revokeObjectURL(u);
      clearTimeout(toastTimer);
      document.querySelector('.bp-menu')?.remove();
      screen.remove();
    },
  };
}
