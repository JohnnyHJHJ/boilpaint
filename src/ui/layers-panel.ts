import { expandStickers } from '../model/sticker';
import { paintLayers } from '../storage/thumb';
import { frameCount, isAnimated, layerHasContent } from '../model/anim';
import { addDrawingLayer, duplicateLayer, getLayer, mergeDown, mergeDownBlocker, moveLayer, removeLayer, updateLayer } from '../model/project';
import { isPicture, type Layer, type Project } from '../model/types';
import { drawItem, type AssetCache } from '../render/brushes';
import type { Popover } from './popover';
import { BOIL_LABELS, BOIL_TYPES, MAX_STRENGTH, chips, el } from './tools';

export const MAX_LAYERS = 20;

export interface LayersCtx {
  popover: Popover;
  assets: AssetCache;
  project(): Project;
  /** An edit: pushes an undo step. */
  commit(p: Project): void;
  /** Make a layer the active one (a project change, but not an undo step). */
  activate(id: string): void;
  /** Animate a drawing layer (its drawing goes on every frame) or make it still (it keeps the frame shown). */
  setAnimated(id: string, on: boolean): void;
  /** The next line drawn on the canvas becomes this sticker's path (not ink). */
  drawPath(id: string): void;
}

const THUMB = 44;

// Thumbnails are cached per content (items array / bitmap), so opacity or name edits never redraw them.
const thumbCache = new WeakMap<object, OffscreenCanvas>();

function thumbnail(p: Project, l: Layer, assets: AssetCache): OffscreenCanvas | null {
  // Drawing layers key on their items; image layers on the layer itself (transform and size matter, bitmaps are shared by duplicates).
  const key: object = l.kind === 'drawing' ? l.items : l;
  if (isPicture(l) && !assets.get(l.asset)) return null;
  const s = THUMB / Math.max(p.width, p.height);
  const w = Math.max(1, Math.round(p.width * s)), h = Math.max(1, Math.round(p.height * s));
  const hit = thumbCache.get(key);
  if (hit && hit.width === w && hit.height === h) return hit;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  if (l.kind === 'sticker') {
    paintLayers(g, expandStickers({ ...p, layers: [{ ...l, start: undefined, path: undefined }] }, 0), s, w, h, assets);
  } else if (l.kind === 'drawing') {
    for (const it of l.items) drawItem(g, { ...it, transform: it.transform.map((v) => v * s) as typeof it.transform }, assets);
  } else {
    const [a, b, cc, d, e, f] = l.transform;
    g.setTransform(a * s, b * s, cc * s, d * s, e * s, f * s);
    g.drawImage(assets.get(l.asset)!, 0, 0, l.w, l.h);
  }
  thumbCache.set(key, c);
  return c;
}

const hasContent = layerHasContent;

function button(label: string, text: string, cls = 'bp-lay-btn'): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
}

function rangeRow(label: string, min: number, max: number, value: number, show: (v: number) => string, onChange: (v: number) => void): HTMLElement {
  const row = el('label', 'bp-row');
  row.appendChild(el('span', 'bp-row-label', label));
  const input = el('input', 'bp-range');
  input.type = 'range'; input.min = String(min); input.max = String(max); input.value = String(value);
  const out = el('span', 'bp-row-value', show(value));
  input.addEventListener('input', () => { out.textContent = show(+input.value); });
  input.addEventListener('change', () => onChange(+input.value));
  row.append(input, out);
  return row;
}

/** Opens the panel; the returned function re-reads the project (call it when the project changes from outside). */
export function openLayersPanel(anchor: HTMLElement, ctx: LayersCtx, side: 'below' | 'left' | 'right' = 'below'): () => void {
  const { box, refresh } = buildLayersPanel(ctx);
  ctx.popover.open(anchor, box, side);
  return refresh;
}

/** The layers list and its buttons; `refresh` redraws it after the project changed elsewhere. */
export function buildLayersPanel(ctx: LayersCtx): { box: HTMLElement; refresh(): void } {
  const box = el('div', 'bp-panel bp-layers');
  box.appendChild(el('div', 'bp-panel-title', 'Layers'));
  const list = el('div', 'bp-lay-list');
  const extra = el('div', 'bp-lay-extra');
  const actions = el('div', 'bp-lay-actions');
  box.append(list, extra, actions);
  let confirmDelete: string | null = null;
  let renaming: string | null = null;

  const edit = (fn: (p: Project) => Project) => { ctx.commit(fn(ctx.project())); render(); };

  function render(): void {
    const p = ctx.project();
    list.replaceChildren();
    for (let i = p.layers.length - 1; i >= 0; i--) list.appendChild(layerRow(p, p.layers[i]));
    renderExtra(p);
    renderActions(p);
  }

  function layerRow(p: Project, l: Layer): HTMLElement {
    const active = l.id === p.activeLayerId;
    const row = el('div', 'bp-lay-row' + (active ? ' active' : '') + (l.visible ? '' : ' hidden'));
    row.dataset.id = l.id;

    const thumb = el('canvas', 'bp-lay-thumb');
    thumb.width = THUMB; thumb.height = THUMB;
    const src = thumbnail(p, l, ctx.assets);
    if (src) thumb.getContext('2d')!.drawImage(src, (THUMB - src.width) / 2, (THUMB - src.height) / 2);

    const eye = button(l.visible ? 'Hide layer' : 'Show layer', l.visible ? 'Hide' : 'Show', 'bp-lay-eye');
    eye.classList.toggle('off', !l.visible);
    eye.addEventListener('click', (e) => { e.stopPropagation(); edit((q) => updateLayer(q, l.id, { visible: !l.visible })); });

    const handle = el('div', 'bp-lay-handle', '⋮⋮');
    handle.title = 'Drag to reorder';
    handle.addEventListener('pointerdown', (e) => startDrag(e, row, l.id));

    const name = el('div', 'bp-lay-name');
    if (renaming === l.id) {
      const input = el('input', 'bp-lay-input');
      input.type = 'text'; input.value = l.name; input.maxLength = 40;
      let done = false;
      const finish = (save: boolean) => {
        if (done) return;
        done = true;
        renaming = null;
        const v = input.value.trim();
        if (save && v && v !== l.name) edit((q) => updateLayer(q, l.id, { name: v }));
        else render();
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); });
      input.addEventListener('blur', () => finish(true));
      input.addEventListener('click', (e) => e.stopPropagation());
      name.appendChild(input);
      queueMicrotask(() => { input.focus(); input.select(); });
    } else {
      name.textContent = l.kind === 'video' ? `${l.name} · ${new Set(l.frames).size} frames` : l.name;
      name.addEventListener('click', (e) => {
        if (!active) return;
        e.stopPropagation();
        renaming = l.id;
        render();
      });
    }

    const op = el('input', 'bp-range bp-lay-op');
    op.type = 'range'; op.min = '0'; op.max = '100'; op.value = String(Math.round(l.opacity * 100));
    op.title = 'Opacity';
    op.addEventListener('click', (e) => e.stopPropagation());
    op.addEventListener('change', () => edit((q) => updateLayer(q, l.id, { opacity: +op.value / 100 })));

    const mid = el('div', 'bp-lay-mid');
    mid.append(name, op);
    row.append(handle, thumb, mid, eye);
    row.addEventListener('click', () => {
      if (l.id === ctx.project().activeLayerId) return;
      confirmDelete = null;
      ctx.activate(l.id);
      render();
    });
    return row;
  }

  function startDrag(e: PointerEvent, row: HTMLElement, id: string): void {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget as HTMLElement;
    const els = [...list.querySelectorAll<HTMLElement>('.bp-lay-row')];
    // Row positions in list-content coordinates, so scrolling mid-drag keeps them valid.
    const lt = list.getBoundingClientRect().top - list.scrollTop;
    const tops = els.map((r) => r.getBoundingClientRect().top - lt);
    const hs = els.map((r) => r.getBoundingClientRect().height);
    const from = els.indexOf(row);
    const y0 = e.clientY, scroll0 = list.scrollTop;
    let clientY = e.clientY, to = from, raf = 0;
    handle.setPointerCapture(e.pointerId);
    row.classList.add('dragging');
    const update = () => {
      const dy = clientY - y0 + (list.scrollTop - scroll0);
      row.style.transform = `translateY(${dy}px)`;
      const mid = tops[from] + hs[from] / 2 + dy;
      to = tops.findIndex((t, i) => mid < t + hs[i]);
      if (to < 0) to = els.length - 1;
      els.forEach((r, i) => {
        if (r === row) return;
        const shift = from < to && i > from && i <= to ? -hs[from] : from > to && i >= to && i < from ? hs[from] : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const r = list.getBoundingClientRect(), edge = 36;
      const v = clientY < r.top + edge ? -(r.top + edge - clientY) : clientY > r.bottom - edge ? clientY - (r.bottom - edge) : 0;
      // Time-based (about 10px per frame at 60fps at most) so slow frames don't stall the scroll.
      if (v) { list.scrollTop += (Math.max(-14, Math.min(14, v / 3)) * 60 * dt) / 1000; update(); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const move = (ev: PointerEvent) => { clientY = ev.clientY; update(); };
    const end = (ev: PointerEvent) => {
      cancelAnimationFrame(raf);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      if (ev.type === 'pointercancel' || to === from) { render(); return; }
      const n = els.length;
      edit((q) => moveLayer(q, id, n - 1 - to)); // the list is top-first, the project is bottom-first
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  function renderExtra(p: Project): void {
    extra.replaceChildren();
    const l = getLayer(p, p.activeLayerId);
    if (l?.kind === 'drawing') {
      extra.appendChild(el('div', 'bp-row-label bp-sub', 'Boil speed'));
      const speeds = { same: 'Same', half: 'Half', quarter: 'Quarter', still: 'Still' };
      extra.appendChild(chips<keyof typeof speeds>(['same', 'half', 'quarter', 'still'], speeds, l.boilSpeed ?? 'same',
        (v) => edit((q) => updateLayer(q, l.id, { boilSpeed: v === 'same' ? undefined : v }))));
    }
    if (l?.kind === 'drawing' && frameCount(p) > 1) {
      extra.appendChild(el('div', 'bp-row-label bp-sub', 'Frames'));
      const labels = { still: 'Same on every frame', anim: 'Animated' };
      extra.appendChild(chips<'still' | 'anim'>(['still', 'anim'], labels, isAnimated(l) ? 'anim' : 'still', (v) => ctx.setAnimated(l.id, v === 'anim')));
      if (isAnimated(l)) extra.appendChild(el('p', 'bp-note', 'Making it the same on every frame keeps only the frame you see.'));
      return;
    }
    if (l?.kind === 'drawing') return;
    if (l?.kind === 'sticker') {
      const n = frameCount(p);
      if (n < 2) { extra.appendChild(el('p', 'bp-note', 'Add frames to make this sticker appear later or move along a path.')); return; }
      extra.appendChild(rangeRow('Appears on frame', 1, n, Math.min(n, (l.start ?? 0) + 1), String,
        (v) => edit((q) => updateLayer(q, l.id, { start: v > 1 ? v - 1 : undefined }))));
      extra.appendChild(el('div', 'bp-row-label bp-sub', 'Path'));
      const row = el('div', 'bp-lay-actions');
      const draw = button('Draw the line it moves along', l.path ? '✎ New path' : '✎ Draw a path');
      draw.addEventListener('click', () => ctx.drawPath(l.id));
      row.appendChild(draw);
      if (l.path) {
        const off = button('Stop moving along the path', 'Remove path');
        off.addEventListener('click', () => edit((q) => updateLayer(q, l.id, { path: undefined })));
        row.appendChild(off);
      }
      extra.appendChild(row);
      if (l.path) {
        const path = l.path;
        const most = Math.max(2, n - (l.start ?? 0));
        extra.appendChild(rangeRow('Takes (frames)', 2, most, Math.min(most, path.frames), String,
          (v) => edit((q) => updateLayer(q, l.id, { path: { ...path, frames: v } }))));
      } else extra.appendChild(el('p', 'bp-note', 'Draw a line on the canvas: the sticker follows its shape, one step per frame, from where it is now.'));
      return;
    }
    if (!l || !isPicture(l)) return;
    extra.appendChild(el('div', 'bp-row-label bp-sub', 'Boil'));
    extra.appendChild(chips(BOIL_TYPES, BOIL_LABELS, l.boil.type, (t) => {
      edit((q) => updateLayer(q, l.id, { boil: { ...l.boil, type: t } }));
    }));
    const inten = rangeRow('Intensity', 0, MAX_STRENGTH, l.boil.strength, String, (v) => edit((q) => updateLayer(q, l.id, { boil: { ...l.boil, strength: v } })));
    inten.classList.toggle('off', l.boil.type === 'none');
    extra.appendChild(inten);
    // Slider 1 means Off; 2..32 is the number of tone levels.
    extra.appendChild(rangeRow('Posterize', 1, 32, l.posterize || 1, (v) => (v < 2 ? 'Off' : String(v)),
      (v) => edit((q) => updateLayer(q, l.id, { posterize: v < 2 ? 0 : v }))));
  }

  function renderActions(p: Project): void {
    actions.replaceChildren();
    const l = getLayer(p, p.activeLayerId);
    if (confirmDelete && l && confirmDelete === l.id) {
      actions.appendChild(el('span', 'bp-lay-ask', 'Delete layer?'));
      const yes = button('Yes, delete', 'Yes', 'bp-lay-btn danger'), no = button('Keep it', 'No');
      yes.addEventListener('click', () => { confirmDelete = null; edit((q) => removeLayer(q, l.id)); });
      no.addEventListener('click', () => { confirmDelete = null; render(); });
      actions.append(yes, no);
      return;
    }
    const full = p.layers.length >= MAX_LAYERS;
    const add = button(full ? 'Layer limit reached' : 'Add drawing layer', '+ Layer');
    add.disabled = full;
    add.addEventListener('click', () => edit((q) => addDrawingLayer(q)));
    const dup = button('Duplicate layer', 'Duplicate');
    dup.disabled = full || !l || l.kind === 'video'; // one video per drawing
    dup.addEventListener('click', () => l && edit((q) => duplicateLayer(q, l.id)));
    const blocker = l ? mergeDownBlocker(p, l.id) : 'No layer';
    const merge = button(blocker ?? 'Merge down', 'Merge down');
    merge.disabled = !!blocker;
    merge.addEventListener('click', () => l && edit((q) => mergeDown(q, l.id)));
    const del = button('Delete layer', 'Delete', 'bp-lay-btn danger');
    del.disabled = p.layers.length <= 1;
    del.addEventListener('click', () => {
      if (!l) return;
      if (hasContent(l)) { confirmDelete = l.id; render(); } else edit((q) => removeLayer(q, l.id));
    });
    actions.append(add, dup, merge, del);
    // Say why merging is off when the reason isn't obvious (a drawing layer sitting on a drawing layer).
    const idx = l ? p.layers.indexOf(l) : -1;
    if (blocker && l?.kind === 'drawing' && idx >= 1 && p.layers[idx - 1].kind === 'drawing') actions.appendChild(el('p', 'bp-note bp-lay-note', blocker));
  }

  render();
  return { box, refresh: () => { if (box.isConnected && !list.querySelector('.bp-lay-input')) render(); } };
}
