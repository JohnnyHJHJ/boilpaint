import { addDrawingLayer, duplicateLayer, getLayer, mergeDown, moveLayer, removeLayer, updateLayer } from '../model/project';
import type { BoilType, Layer, Project } from '../model/types';
import { drawItem, type AssetCache } from '../render/brushes';
import type { Popover } from './popover';
import { BOIL_TYPES, chips, el } from './tools';

export const MAX_LAYERS = 20;

export interface LayersCtx {
  popover: Popover;
  assets: AssetCache;
  project(): Project;
  /** An edit: pushes an undo step. */
  commit(p: Project): void;
  /** Make a layer the active one (a project change, but not an undo step). */
  activate(id: string): void;
}

const BOIL_LABELS: Record<BoilType, string> = { boil: 'Boil', shimmer: 'Shimmer', sparkle: 'Sparkle', glow: 'Glow', none: 'None' };
const THUMB = 44;

// Thumbnails are cached per content (items array / bitmap), so opacity or name edits never redraw them.
const thumbCache = new WeakMap<object, OffscreenCanvas>();

function thumbnail(p: Project, l: Layer, assets: AssetCache): OffscreenCanvas | null {
  const key: object | undefined = l.kind === 'drawing' ? l.items : assets.get(l.asset);
  if (!key) return null;
  const s = THUMB / Math.max(p.width, p.height);
  const w = Math.max(1, Math.round(p.width * s)), h = Math.max(1, Math.round(p.height * s));
  const hit = thumbCache.get(key);
  if (hit && hit.width === w && hit.height === h) return hit;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  if (l.kind === 'drawing') {
    for (const it of l.items) drawItem(g, { ...it, transform: it.transform.map((v) => v * s) as typeof it.transform }, assets);
  } else {
    const [a, b, cc, d, e, f] = l.transform;
    g.setTransform(a * s, b * s, cc * s, d * s, e * s, f * s);
    g.drawImage(key as ImageBitmap, 0, 0, l.w, l.h);
  }
  thumbCache.set(key, c);
  return c;
}

const hasContent = (l: Layer): boolean => l.kind === 'image' || l.items.length > 0;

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
export function openLayersPanel(anchor: HTMLElement, ctx: LayersCtx): () => void {
  const box = el('div', 'bp-panel bp-layers');
  box.appendChild(el('div', 'bp-panel-title', 'Layers'));
  const list = el('div', 'bp-lay-list');
  const extra = el('div', 'bp-lay-extra');
  const actions = el('div', 'bp-lay-actions');
  box.append(list, extra, actions);
  let confirmDelete = false;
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
      name.textContent = l.name;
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
      confirmDelete = false;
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
    const rects = els.map((r) => r.getBoundingClientRect());
    const from = els.indexOf(row);
    const y0 = e.clientY;
    let to = from;
    handle.setPointerCapture(e.pointerId);
    row.classList.add('dragging');
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - y0;
      row.style.transform = `translateY(${dy}px)`;
      const mid = rects[from].top + rects[from].height / 2 + dy;
      to = rects.findIndex((r) => mid < r.bottom);
      if (to < 0) to = rects.length - 1;
      els.forEach((r, i) => {
        if (r === row) return;
        const shift = from < to && i > from && i <= to ? -rects[from].height : from > to && i >= to && i < from ? rects[from].height : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const end = (ev: PointerEvent) => {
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
    if (!l || l.kind !== 'image') return;
    extra.appendChild(el('div', 'bp-row-label bp-sub', 'Boil'));
    extra.appendChild(chips(BOIL_TYPES, BOIL_LABELS, l.boil.type, (t) => {
      edit((q) => updateLayer(q, l.id, { boil: { ...l.boil, type: t } }));
    }));
    const inten = rangeRow('Intensity', 0, 100, l.boil.strength, String, (v) => edit((q) => updateLayer(q, l.id, { boil: { ...l.boil, strength: v } })));
    inten.classList.toggle('off', l.boil.type === 'none');
    extra.appendChild(inten);
    // Slider 1 means Off; 2..32 is the number of tone levels.
    extra.appendChild(rangeRow('Posterize', 1, 32, l.posterize || 1, (v) => (v < 2 ? 'Off' : String(v)),
      (v) => edit((q) => updateLayer(q, l.id, { posterize: v < 2 ? 0 : v }))));
  }

  function renderActions(p: Project): void {
    actions.replaceChildren();
    const l = getLayer(p, p.activeLayerId);
    if (confirmDelete && l) {
      actions.appendChild(el('span', 'bp-lay-ask', 'Delete layer?'));
      const yes = button('Yes, delete', 'Yes', 'bp-lay-btn danger'), no = button('Keep it', 'No');
      yes.addEventListener('click', () => { confirmDelete = false; edit((q) => removeLayer(q, l.id)); });
      no.addEventListener('click', () => { confirmDelete = false; render(); });
      actions.append(yes, no);
      return;
    }
    const full = p.layers.length >= MAX_LAYERS;
    const add = button(full ? 'Layer limit reached' : 'Add drawing layer', '+ Layer');
    add.disabled = full;
    add.addEventListener('click', () => edit((q) => addDrawingLayer(q)));
    const dup = button('Duplicate layer', 'Duplicate');
    dup.disabled = full || !l;
    dup.addEventListener('click', () => l && edit((q) => duplicateLayer(q, l.id)));
    const idx = l ? p.layers.indexOf(l) : -1;
    const merge = button('Merge down', 'Merge down');
    merge.disabled = !l || l.kind !== 'drawing' || idx < 1 || p.layers[idx - 1].kind !== 'drawing';
    merge.addEventListener('click', () => l && edit((q) => mergeDown(q, l.id)));
    const del = button('Delete layer', 'Delete', 'bp-lay-btn danger');
    del.disabled = p.layers.length <= 1;
    del.addEventListener('click', () => {
      if (!l) return;
      if (hasContent(l)) { confirmDelete = true; render(); } else edit((q) => removeLayer(q, l.id));
    });
    actions.append(add, dup, merge, del);
  }

  render();
  ctx.popover.open(anchor, box, 'below');
  return () => { if (box.isConnected && !list.querySelector('.bp-lay-input')) render(); };
}
