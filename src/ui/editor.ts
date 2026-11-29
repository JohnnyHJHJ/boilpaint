import { GestureTracker } from '../input/gestures';
import { PenTracker } from '../input/pointer';
import { floodFill, growFill } from '../model/flood';
import { History } from '../model/history';
import { mul } from '../model/geometry';
import { addImageLayer, appendItem, getLayer, newId, removeItems, updateLayer } from '../model/project';
import { lassoSelect, transformItems } from '../model/select';
import { boilFrameAt } from '../model/timing';
import {
  IDENTITY, type BrushId, type DrawingLayer, type DrawItem, type EraseItem, type FillItem, type Item, type Mat2D, type Project, type ShapeItem, type StrokeItem, type Timing,
} from '../model/types';
import { decodeBitmap } from '../render/assets';
import { drawItem, type AssetCache } from '../render/brushes';
import { Compositor } from '../render/compositor';
import { canvasToScreen, fitView, zoomAround, type View } from '../render/view';
import { importImage } from './import-image';
import { MAX_LAYERS, openLayersPanel } from './layers-panel';
import { buildPalette, rgbToHex } from './palette-panel';
import { LiveStroke } from './live-stroke';
import { openExportDialog } from './export-dialog';
import { Popover } from './popover';
import { SelectionOverlay } from './selection';
import {
  BRUSHES, BRUSH_LABELS, SHAPE_LABELS, brushPanel, buildRail, chips, el, iconButton, isBrush, loadSettings, safeStorage,
  saveSettings, type ShapeKind, type ToolId,
} from './tools';

export type { ToolId } from './tools';

export interface EditorAssets extends AssetCache {
  put(id: string, bmp: ImageBitmap): void;
  /** Optional: keep the encoded mask PNG so it can be persisted (Task 11). */
  putBlob?(id: string, blob: Blob): void;
}

export interface EditorDeps {
  assets: EditorAssets;
  onChange(p: Project): void;
  onBack(): void;
}

const TOOL_KEY = 'boilpaint.tool.v1';
const HOLDS: Timing['hold'][] = [1, 2, 3, 4];
const MIN_FRAMES = 2, MAX_FRAMES = 8;
const DUP_OFFSET = 20; // canvas px a duplicate is nudged by
const TAP_SLOP_PX = 6; // CSS px: a popover-dismissing press that moves less than this leaves no ink

type Live =
  | { kind: 'stroke'; item: StrokeItem; predicted: number[]; preview: LiveStroke }
  | { kind: 'erase'; item: EraseItem; predicted: number[]; preview: LiveStroke }
  | { kind: 'shape'; item: ShapeItem }
  | { kind: 'pick' }
  | { kind: 'lasso' }
  | { kind: 'seldrag' };

const r2 = (v: number) => Math.round(v * 100) / 100;
const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const viewMatrix = (v: View): Mat2D => {
  const c = Math.cos(v.rotation) * v.scale, s = Math.sin(v.rotation) * v.scale;
  return [c, s, -s, c, v.tx, v.ty];
};

export function openEditor(root: HTMLElement, project: Project, deps: EditorDeps): { close(): void } {
  // ---------- state ----------
  let p = project;
  const history = new History(p, 100);
  const settings = loadSettings();
  const savedTool = loadToolState();
  let tool: ToolId = savedTool.tool;
  let lastBrush: BrushId = savedTool.lastBrush;
  let shapeKind: ShapeKind = savedTool.shape;
  let toolBeforePick: ToolId | null = null;
  let hiddenIds: string[] | null = null; // items drawn by the selection overlay instead of GL
  let imagePreview: { layerId: string; m: Mat2D } | null = null;
  let live: Live | null = null;
  let view: View = { scale: 1, tx: 0, ty: 0, rotation: 0 };
  let dpr = window.devicePixelRatio || 1;
  let dirty = true, overlayDirty = true, lastBf = -1, raf = 0, closed = false, filling = false, dismissPress = false;
  let exporting = false; // the export dialog is open: the project must not change under it
  let glLost = false; // the GL context is gone (Android drops it in the background) until 'webglcontextrestored'

  // ---------- DOM ----------
  const shell = el('div', 'bp-editor');
  const stage = el('div', 'bp-stage');
  const glCanvas = el('canvas', 'bp-gl');
  const frame = el('div', 'bp-frame');
  const overlay = el('canvas', 'bp-overlay');
  stage.append(glCanvas, frame, overlay);

  const top = el('header', 'bp-topbar');
  const left = el('div', 'bp-group'), center = el('div', 'bp-group bp-center'), right = el('div', 'bp-group');
  const backBtn = iconButton('back', 'Back to projects');
  const timingBtn = iconButton('timing', 'Boil timing');
  const selectBtn = iconButton('select', 'Select');
  const undoBtn = iconButton('undo', 'Undo');
  const redoBtn = iconButton('redo', 'Redo');
  const layersBtn = iconButton('layers', 'Layers');
  const imageBtn = iconButton('image', 'Import image');
  const exportBtn = iconButton('export', 'Export');
  left.append(backBtn, timingBtn);
  center.append(selectBtn, undoBtn, redoBtn);
  right.append(layersBtn, imageBtn, exportBtn);
  top.append(left, center, right);

  const popover = new Popover(shell);
  const rail = buildRail(onRailPick);
  const palette = buildPalette(popover, () => {
    // Choosing a swatch means "I want to paint": leave non-painting tools (but not mid eyedropper pick).
    if (live?.kind === 'pick') return;
    if (tool === 'select' && sel.active) return; // keep the selection so Recolor can use the new color
    if (tool === 'eraser' || tool === 'select' || tool === 'eyedropper') setTool(lastBrush);
  });
  const toast = el('div', 'bp-toast');
  const bar = el('div', 'bp-selbar');
  const barBtn = (label: string, fn: () => void) => {
    const b = el('button', 'bp-selbtn', label);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };
  bar.append(barBtn('Delete', () => selDelete()), barBtn('Duplicate', () => selDuplicate()), barBtn('Recolor', () => selRecolor()));
  bar.hidden = true;
  shell.append(stage, top, rail.root, palette.root, bar, toast);
  root.appendChild(shell);

  const octx = overlay.getContext('2d')! as unknown as OffscreenCanvasRenderingContext2D;

  /** Selected items are drawn by the selection overlay while they move, so GL gets the project without them. */
  function pushGL(): void {
    let q = p;
    if (hiddenIds && hiddenIds.length) q = removeItems(q, p.activeLayerId, hiddenIds);
    if (imagePreview) q = updateLayer(q, imagePreview.layerId, { transform: mul(imagePreview.m, (getLayer(p, imagePreview.layerId) as { transform: Mat2D }).transform) });
    dirty = true;
    // While exporting the editor's rasters are released (the export needs the memory); closing the dialog rebuilds them.
    if (exporting || glLost) return;
    compositor.setProject(q, deps.assets);
  }
  // No WebGL2 (or the canvas is over this GPU's limit): undo what was set up and let the caller recover.
  let compositor!: Compositor;
  try {
    compositor = new Compositor(glCanvas);
    pushGL();
  } catch (e) {
    compositor?.dispose();
    // The constructor may have thrown after taking the context: release it so it isn't leaked.
    try { glCanvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* nothing to release */ }
    popover.dispose();
    shell.remove();
    throw e;
  }

  // Android drops GL contexts of backgrounded apps. Keep the drawing: wait for the restore, then rebuild everything.
  const onContextLost = (e: Event) => {
    if (closed) return;
    e.preventDefault(); // without this the context is never restored
    glLost = true;
  };
  const onContextRestored = () => {
    if (closed) return;
    try {
      compositor = new Compositor(glCanvas);
      glLost = false;
      pushGL();
    } catch (err) {
      console.error('GL restore failed', err);
      say("Graphics stopped — go back and reopen the drawing");
    }
  };
  glCanvas.addEventListener('webglcontextlost', onContextLost);
  glCanvas.addEventListener('webglcontextrestored', onContextRestored);

  const sel: SelectionOverlay = new SelectionOverlay({
    view: () => view,
    dpr: () => dpr,
    assets: deps.assets,
    changed: () => {
      overlayDirty = true;
      const want = sel.isImage && sel.pending ? { layerId: p.activeLayerId, m: sel.matrix } : null;
      if (want || imagePreview) { imagePreview = want; pushGL(); }
      updateUndo();
    },
    onCommit: (m, ids) => commitSelection(m, ids),
  });

  setTool(tool);
  updateUndo();

  // ---------- project changes ----------
  let refreshLayers: (() => void) | null = null;
  function changed(): void {
    deps.onChange(p);
    if (sel.isImage && !sel.dragging) sel.clear(); // the layer or its transform may have changed
    pushGL();
    syncSelect();
    updateUndo();
    refreshLayers?.();
  }

  function commitProject(next: Project): void {
    if (next === p) return;
    p = next;
    history.push(p);
    changed();
  }

  /** Timing is a project setting, not an edit: undo/redo keep the current timing. */
  function restore(r: Project | null): void {
    if (!r) return;
    const same = r.timing.hold === p.timing.hold && r.timing.frames === p.timing.frames;
    p = same ? r : { ...r, timing: { ...p.timing } };
    changed();
  }
  const undo = () => {
    if (exporting) return;
    popover.close();
    // While a move/scale/rotate is pending, undo just takes that back (it is not in history yet).
    if (sel.pending && !sel.isImage) { sel.resetPending(); return; }
    endSelection(false);
    restore(history.undo());
  };
  const redo = () => { if (exporting) return; popover.close(); endSelection(false); restore(history.redo()); };

  function updateUndo(): void {
    undoBtn.disabled = !history.canUndo && !(sel.pending && !sel.isImage);
    redoBtn.disabled = !history.canRedo;
  }

  // ---------- selection ----------
  function startSelection(ids: string[]): void {
    const layer = activeDrawingLayer();
    if (!layer) return;
    const set = new Set(ids);
    const items = layer.items.filter((i) => set.has(i.id) && i.kind !== 'erase') as DrawItem[];
    if (!items.length) return;
    hiddenIds = items.map((i) => i.id);
    pushGL();
    sel.begin({ items });
  }

  /** Ends any selection: `commit` writes a pending transform to the project (one history step), otherwise it is dropped. */
  function endSelection(commit: boolean): void {
    if (!sel.active) return;
    if (commit) sel.commit(); // writes through commitSelection, which clears
    if (sel.active) sel.clear();
    if (hiddenIds) { hiddenIds = null; pushGL(); }
  }

  function commitSelection(m: Mat2D, ids: string[]): void {
    const layer = getLayer(p, p.activeLayerId);
    sel.clear();
    hiddenIds = null;
    if (!layer) { pushGL(); return; }
    if (layer.kind === 'image') commitProject(updateLayer(p, layer.id, { transform: mul(m, layer.transform) }));
    else commitProject(updateLayer(p, layer.id, { items: transformItems(layer, ids, m).items }));
    pushGL();
  }

  /** On an image layer the select tool always shows the box around the image. */
  function syncSelect(): void {
    if (tool !== 'select' || sel.active || sel.lassoing) return;
    const l = getLayer(p, p.activeLayerId);
    if (l?.kind === 'image') sel.begin({ image: l });
  }

  /** Applies `fn` (after folding in the pending transform) to the layer as one history step; reselects `again` ids. */
  function editSelection(fn: (l: DrawingLayer, ids: Set<string>) => { layer: DrawingLayer; again: string[] }): void {
    const layer = activeDrawingLayer();
    if (!layer || !sel.active || sel.isImage) return;
    const ids = sel.ids;
    const base = sel.pending ? transformItems(layer, ids, sel.matrix) : layer;
    const out = fn(base, new Set(ids));
    sel.clear();
    hiddenIds = null;
    commitProject(updateLayer(p, layer.id, { items: out.layer.items }));
    if (out.again.length) startSelection(out.again);
  }

  function selDelete(): void {
    editSelection((l, ids) => ({ layer: { ...l, items: l.items.filter((i) => !ids.has(i.id)) }, again: [] }));
  }
  function selDuplicate(): void {
    editSelection((l, ids) => {
      const copies = l.items.filter((i) => ids.has(i.id)).map((i) => ({ ...i, id: newId(), transform: mul([1, 0, 0, 1, DUP_OFFSET, DUP_OFFSET], i.transform) }) as Item);
      return { layer: { ...l, items: [...l.items, ...copies] }, again: copies.map((c) => c.id) };
    });
  }
  function selRecolor(): void {
    const color = palette.color();
    editSelection((l, ids) => ({
      layer: { ...l, items: l.items.map((i) => (ids.has(i.id) && i.kind !== 'erase' ? { ...i, color } : i)) },
      again: [...ids],
    }));
  }

  let barKey = '';
  function placeBar(): void {
    const b = sel.screenBounds();
    const show = !!b && !sel.isImage && !sel.dragging && !sel.lassoing;
    bar.hidden = !show;
    if (!show || !b) { barKey = ''; return; }
    const r = stage.getBoundingClientRect(), sh = shell.getBoundingClientRect();
    const cx = Math.max(130, Math.min(r.width - 130, (b.x0 + b.x1) / 2 / dpr));
    let y = b.y1 / dpr + 14;
    if (y > r.height - 70) y = Math.max(70, b.y0 / dpr - 62);
    const key = `${cx | 0},${y | 0}`;
    if (key === barKey) return;
    barKey = key;
    bar.style.left = cx + r.left - sh.left + 'px';
    bar.style.top = y + r.top - sh.top + 'px';
  }

  function setTiming(t: Timing): void {
    p = { ...p, timing: t, updatedAt: Date.now() };
    deps.onChange(p);
    pushGL();
  }

  // ---------- tools ----------
  function setTool(t: ToolId): void {
    if (tool === 'select' && t !== 'select') endSelection(true);
    if (isBrush(t)) lastBrush = t;
    // The eyedropper hands back to the tool you came from after one pick.
    toolBeforePick = t === 'eyedropper' ? (tool === 'eyedropper' ? toolBeforePick : tool) : null;
    tool = t;
    rail.setActive(t);
    selectBtn.classList.toggle('active', t === 'select');
    stage.dataset.tool = t;
    syncSelect();
    try { safeStorage()?.setItem(TOOL_KEY, JSON.stringify({ tool: t === 'eyedropper' ? lastBrush : t, lastBrush, shape: shapeKind })); } catch { /* ignore */ }
  }

  function onRailPick(t: ToolId, btn: HTMLElement): void {
    if (t !== tool) { popover.close(); setTool(t); return; }
    if (popover.isFor(btn)) { popover.close(); return; }
    const panel = toolPanel(t);
    if (panel) popover.open(btn, panel, 'right');
  }

  const persistSettings = () => saveSettings(settings);

  function toolPanel(t: ToolId): HTMLElement | null {
    if (isBrush(t)) return brushPanel(t, settings[t], palette.color(), persistSettings);
    if (t === 'eraser') return brushPanel('eraser', settings.eraser, palette.color(), persistSettings);
    if (t === 'shape') return shapePanel();
    if (t === 'fill') {
      const box = el('div', 'bp-panel');
      box.append(el('div', 'bp-panel-title', 'Fill'), el('p', 'bp-note', `Fills solid, with the ${BRUSH_LABELS[lastBrush]}'s boil.`));
      return box;
    }
    return null;
  }

  function shapePanel(): HTMLElement {
    const box = el('div', 'bp-panel');
    box.appendChild(el('div', 'bp-panel-title', 'Shapes'));
    box.appendChild(chips<ShapeKind>(['line', 'rect', 'ellipse'], SHAPE_LABELS, shapeKind, (k) => { shapeKind = k; setTool('shape'); }));
    box.appendChild(el('div', 'bp-row-label bp-sub', 'Drawn with'));
    const holder = el('div');
    const renderBrush = () => {
      const panel = brushPanel(lastBrush, settings[lastBrush], palette.color(), persistSettings);
      panel.classList.add('bp-nested');
      panel.querySelector('.bp-panel-title')?.remove();
      holder.replaceChildren(panel);
    };
    box.appendChild(chips<BrushId>(BRUSHES, BRUSH_LABELS, lastBrush, (b) => { lastBrush = b; setTool('shape'); renderBrush(); }));
    renderBrush();
    box.appendChild(holder);
    return box;
  }

  function timingPanel(): HTMLElement {
    const box = el('div', 'bp-panel');
    box.appendChild(el('div', 'bp-panel-title', 'Boil timing'));
    box.appendChild(el('div', 'bp-row-label bp-sub', 'Speed'));
    const labels = Object.fromEntries(HOLDS.map((h) => [String(h), `on ${h}s`])) as Record<string, string>;
    box.appendChild(chips(HOLDS.map(String), labels, String(p.timing.hold), (h) => setTiming({ ...p.timing, hold: +h as Timing['hold'] })));
    const row = el('div', 'bp-row');
    row.appendChild(el('span', 'bp-row-label', 'Frames'));
    const stepper = el('div', 'bp-stepper');
    const minus = el('button', 'bp-step', '−'), plus = el('button', 'bp-step', '+');
    minus.type = plus.type = 'button';
    const out = el('span', 'bp-step-value');
    const show = () => {
      out.textContent = String(p.timing.frames);
      minus.disabled = p.timing.frames <= MIN_FRAMES;
      plus.disabled = p.timing.frames >= MAX_FRAMES;
    };
    const step = (d: number) => {
      const frames = Math.max(MIN_FRAMES, Math.min(MAX_FRAMES, p.timing.frames + d));
      if (frames !== p.timing.frames) setTiming({ ...p.timing, frames });
      show();
    };
    minus.addEventListener('click', () => step(-1));
    plus.addEventListener('click', () => step(1));
    stepper.append(minus, out, plus);
    row.appendChild(stepper);
    box.appendChild(row);
    show();
    return box;
  }

  // ---------- top bar ----------
  let toastTimer = 0;
  function say(msg: string): void {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('show'), 1800);
  }
  backBtn.addEventListener('click', () => { endSelection(true); deps.onBack(); });
  timingBtn.addEventListener('click', () => {
    if (popover.isFor(timingBtn)) popover.close();
    else popover.open(timingBtn, timingPanel(), 'below');
  });
  selectBtn.addEventListener('click', () => {
    popover.close();
    if (tool === 'select') { setTool(lastBrush); return; }
    setTool('select');
  });
  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);
  layersBtn.addEventListener('click', () => {
    if (popover.isFor(layersBtn)) { popover.close(); return; }
    endSelection(true);
    refreshLayers = openLayersPanel(layersBtn, {
      popover, assets: deps.assets, project: () => p, commit: commitProject,
      activate: (id) => { if (id !== p.activeLayerId) { endSelection(true); p = { ...p, activeLayerId: id }; changed(); } },
    });
  });
  const fileInput = el('input');
  fileInput.type = 'file'; fileInput.accept = 'image/*';
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (f) void importFile(f);
  });
  async function importFile(f: Blob): Promise<void> {
    try {
      const layer = await importImage(f, p, deps.assets);
      if (closed) return;
      if (p.layers.length >= MAX_LAYERS) { say('Layer limit reached'); return; }
      commitProject(addImageLayer(p, layer));
    } catch (err) {
      console.error('import failed', err);
      say('That picture did not open');
    }
  }
  imageBtn.addEventListener('click', () => {
    popover.close();
    endSelection(true);
    if (p.layers.length >= MAX_LAYERS) { say(`Layer limit reached (${MAX_LAYERS})`); return; }
    fileInput.click();
  });
  exportBtn.addEventListener('click', () => {
    popover.close();
    endSelection(true); // a pending move is part of what gets exported
    exporting = true;
    // Give the export the memory: the editor's run rasters, textures and composites are freed while the dialog is open
    // (the canvas keeps showing its last frame) and rebuilt when it closes.
    if (!glLost) compositor.suspend();
    openExportDialog(p, deps.assets, () => { exporting = false; pushGL(); });
  });

  const onKey = (e: KeyboardEvent) => {
    if (exporting || !(e.ctrlKey || e.metaKey) || (e.target as HTMLElement)?.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
  };
  window.addEventListener('keydown', onKey);

  // ---------- drawing ----------
  function activeDrawingLayer() {
    const l = getLayer(p, p.activeLayerId);
    return l && l.kind === 'drawing' ? l : null;
  }

  function onStrokeStart({ x, y, route }: { x: number; y: number; route: 'draw' | 'erase' }): void {
    live = null;
    if (exporting) return; // no live stroke: move/end are no-ops
    // A press that dismissed a popover: a tap only dismisses, a real drag still draws (see onStrokeEnd).
    dismissPress = performance.now() - popover.dismissedAt < 100;
    popover.close();
    if (tool === 'select') { startSelectPress(x, y); overlayDirty = true; return; }
    const drawing = route === 'erase' || isBrush(tool) || tool === 'shape' || tool === 'fill';
    if (drawing && !activeDrawingLayer()) { say('Pick a drawing layer to draw'); return; }
    if (route === 'erase') {
      const item: EraseItem = { id: newId(), kind: 'erase', size: settings.eraser.size, points: [r2(x), r2(y)], transform: IDENTITY };
      // Preview the eraser as background-colored ink sharing the item's points; the real cut happens on lift.
      const look: StrokeItem = {
        id: 'erase-preview', kind: 'stroke', brush: 'pen', color: p.background, size: item.size, opacity: 1,
        points: item.points, boil: { type: 'none', strength: 0 }, seed: 0, transform: IDENTITY,
      };
      live = { kind: 'erase', predicted: [], item, preview: new LiveStroke(look, deps.assets) };
    } else if (isBrush(tool)) {
      const s = settings[tool];
      const item: StrokeItem = {
        id: newId(), kind: 'stroke', brush: tool, color: palette.color(), size: s.size, opacity: s.opacity,
        points: [r2(x), r2(y)], boil: { ...s.boil }, seed: randomSeed(), transform: IDENTITY,
      };
      live = { kind: 'stroke', predicted: [], item, preview: new LiveStroke(item, deps.assets) };
    } else if (tool === 'shape') {
      const s = settings[lastBrush];
      live = {
        kind: 'shape',
        item: {
          id: newId(), kind: 'shape', shape: shapeKind, brush: lastBrush, color: palette.color(), size: s.size, opacity: s.opacity,
          a: [r2(x), r2(y)], b: [r2(x), r2(y)], boil: { ...s.boil }, seed: randomSeed(), transform: IDENTITY,
        },
      };
    } else if (tool === 'fill') {
      if (!dismissPress) void fillAt(x, y);
    } else if (tool === 'eyedropper' && !dismissPress) {
      live = { kind: 'pick' };
      pickAt(x, y);
    }
    overlayDirty = true;
  }

  function startSelectPress(x: number, y: number): void {
    if (dismissPress) return;
    const layer = getLayer(p, p.activeLayerId);
    if (!layer) return;
    if (sel.active) {
      const h = sel.hit(x, y);
      if (h) { sel.startDrag(h, x, y); live = { kind: 'seldrag' }; return; }
      if (sel.isImage) return;
      endSelection(true); // a press outside commits the old selection, then starts a new lasso (or a tap-select)
    }
    if (layer.kind === 'drawing') { sel.startLasso(x, y); live = { kind: 'lasso' }; }
  }

  function finishLasso(): void {
    const poly = sel.endLasso();
    const layer = activeDrawingLayer();
    if (!layer) return;
    const ids = lassoSelect(layer, poly, (12 * dpr) / view.scale);
    if (ids.length) startSelection(ids);
  }

  function onStrokeMove(points: number[], predicted: number[]): void {
    if (!live) return;
    const n = points.length;
    if (live.kind === 'stroke' || live.kind === 'erase') {
      for (let i = 0; i < n; i++) live.item.points.push(r2(points[i]));
      live.predicted = predicted;
    } else if (live.kind === 'shape' && n >= 2) {
      live.item = { ...live.item, b: [r2(points[n - 2]), r2(points[n - 1])] };
    } else if (live.kind === 'pick' && n >= 2) {
      pickAt(points[n - 2], points[n - 1]);
    } else if (live.kind === 'seldrag' && n >= 2) {
      sel.dragTo(points[n - 2], points[n - 1]);
    } else if (live.kind === 'lasso') {
      sel.lassoTo(points);
    }
    overlayDirty = true;
  }

  /** Lift and system cancel both commit what was drawn (a cancelled stroke still keeps its ink). */
  function onStrokeEnd(): void {
    const l = live;
    live = null;
    overlayDirty = true;
    if (!l || closed) return;
    if (l.kind === 'seldrag') { sel.endDrag(); if (sel.isImage && sel.pending) { sel.commit(); syncSelect(); } return; }
    if (l.kind === 'lasso') { finishLasso(); return; }
    const layer = activeDrawingLayer();
    if (l.kind === 'pick') {
      if (toolBeforePick) setTool(toolBeforePick);
      return;
    }
    if (!layer) return;
    let item: Item | null = null;
    if (l.kind === 'stroke' || l.kind === 'erase') {
      if (l.item.points.length >= 2) item = l.item;
    } else if (Math.hypot(l.item.b[0] - l.item.a[0], l.item.b[1] - l.item.a[1]) >= 1) {
      item = l.item;
    }
    if (!item || (dismissPress && isTap(item))) return;
    commitProject(appendItem(p, layer.id, item));
    if (item.kind !== 'erase') palette.noteUsed(item.color);
  }

  /** True when an item's points all sit within a few screen pixels of each other. */
  function isTap(it: Item): boolean {
    const pts = it.kind === 'shape' ? [...it.a, ...it.b] : it.kind === 'fill' ? [] : it.points;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
    }
    return Math.max(x1 - x0, y1 - y0) * view.scale <= TAP_SLOP_PX * dpr;
  }

  function pickAt(x: number, y: number): void {
    if (x < 0 || y < 0 || x >= p.width || y >= p.height || glLost) return;
    const [r, g, b, a] = compositor.readPixel(x, y);
    palette.setColor(a === 0 ? p.background : rgbToHex(r, g, b));
  }

  async function fillAt(x: number, y: number): Promise<void> {
    const layer = activeDrawingLayer();
    if (!layer || filling) return;
    filling = true;
    // Capture the look at tap time: the color or brush may change while the mask encodes.
    const color = palette.color();
    const { boil } = settings[lastBrush];
    const opacity = 1; // a see-through fill would show the seam it covers under the line
    try {
      const W = p.width, H = p.height;
      const c = new OffscreenCanvas(W, H);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      for (const it of layer.items) drawItem(g, it, deps.assets);
      const rgba = g.getImageData(0, 0, W, H).data;
      const flood = floodFill(rgba, W, H, x, y);
      if (!flood) return;
      const res = growFill(flood, rgba, W, H); // tuck under the lines' soft edges so no seam shows
      const img = new ImageData(res.w, res.h);
      for (let i = 0; i < res.mask.length; i++) img.data[i * 4 + 3] = res.mask[i];
      const mc = new OffscreenCanvas(res.w, res.h);
      mc.getContext('2d')!.putImageData(img, 0, 0);
      const blob = await mc.convertToBlob({ type: 'image/png' });
      const bmp = await decodeBitmap(blob);
      if (closed) return;
      const maskId = newId();
      deps.assets.put(maskId, bmp);
      deps.assets.putBlob?.(maskId, blob);
      const item: FillItem = {
        id: newId(), kind: 'fill', color, opacity, mask: maskId, x: res.x, y: res.y, w: res.w, h: res.h,
        boil: { ...boil }, transform: IDENTITY,
      };
      if (!getLayer(p, layer.id)) return; // layer vanished while decoding
      commitProject(appendItem(p, layer.id, item));
      palette.noteUsed(color);
    } catch (err) {
      console.error('fill failed', err);
      say('That fill did not work');
    } finally {
      filling = false;
    }
  }

  function drawOverlay(): void {
    const ctx = octx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (live && (live.kind === 'stroke' || live.kind === 'erase' || live.kind === 'shape')) {
      const t = viewMatrix(view);
      if (live.kind === 'shape') drawItem(ctx, { ...live.item, transform: t }, deps.assets); // a few dozen points at most
      else live.preview.render(ctx, t, live.predicted); // incremental: only the new segment is drawn each frame
    }
    sel.draw(ctx);
    placeBar();
  }

  const tracker = new PenTracker(stage, {
    toCanvas: (cx, cy) => {
      const r = stage.getBoundingClientRect();
      const sx = (cx - r.left) * dpr, sy = (cy - r.top) * dpr;
      const c = Math.cos(view.rotation) / view.scale, s = Math.sin(view.rotation) / view.scale;
      const dx = sx - view.tx, dy = sy - view.ty;
      return [c * dx + s * dy, -s * dx + c * dy];
    },
    isEraserTool: () => tool === 'eraser',
    onStrokeStart,
    onStrokeMove,
    onStrokeEnd,
    onStrokeCancel: onStrokeEnd,
    onPenActivity: (t) => gesture.notePen(t),
    onTouch: (kind, id, x, y, t) => {
      if (exporting) { gesture.cancel(); return; } // no undo/redo taps or pinches under the export dialog
      if (kind === 'down') { popover.close(); gesture.down(id, x, y, t); }
      else if (kind === 'move') gesture.move(id, x, y, t);
      else if (kind === 'cancel') gesture.cancel();
      else {
        const ev = gesture.up(id, t);
        if (ev === 'undo') undo();
        else if (ev === 'redo') redo();
      }
    },
  });

  const gesture = new GestureTracker();
  gesture.onTransform = ({ dx, dy, scale, cx, cy }) => {
    const r = stage.getBoundingClientRect();
    const moved: View = { ...view, tx: view.tx + dx * dpr, ty: view.ty + dy * dpr };
    setView(zoomAround(moved, scale, (cx - r.left) * dpr, (cy - r.top) * dpr));
  };

  // Mouse conveniences for PC testing: wheel zooms around the cursor, middle-drag pans.
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    const k = e.deltaMode === 1 ? 0.05 : 0.0015;
    setView(zoomAround(view, Math.exp(-e.deltaY * k * (e.ctrlKey ? 4 : 1)), (e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr));
  };
  stage.addEventListener('wheel', onWheel, { passive: false });
  let panFrom: [number, number] | null = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 1) return;
    e.preventDefault();
    panFrom = [e.clientX, e.clientY];
    try { stage.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  stage.addEventListener('pointermove', (e) => {
    if (!panFrom) return;
    setView({ ...view, tx: view.tx + (e.clientX - panFrom[0]) * dpr, ty: view.ty + (e.clientY - panFrom[1]) * dpr });
    panFrom = [e.clientX, e.clientY];
  });
  const endPan = () => { panFrom = null; };
  stage.addEventListener('pointerup', endPan);
  stage.addEventListener('pointercancel', endPan);

  // ---------- view, sizing, render loop ----------
  function setView(v: View): void {
    view = v;
    dirty = true;
    overlayDirty = true;
    placeFrame();
  }

  function placeFrame(): void {
    const [x0, y0] = canvasToScreen(view, 0, 0);
    frame.style.left = x0 / dpr + 'px';
    frame.style.top = y0 / dpr + 'px';
    frame.style.width = (p.width * view.scale) / dpr + 'px';
    frame.style.height = (p.height * view.scale) / dpr + 'px';
  }

  /** Fit the artboard into the space between the rail, the palette and the top bar. */
  function fit(): View {
    const s = stage.getBoundingClientRect();
    const rr = rail.root.getBoundingClientRect(), pr = palette.root.getBoundingClientRect(), tr = top.getBoundingClientRect();
    const l = Math.max(0, rr.right - s.left), r = Math.min(s.width, pr.left - s.left), t = Math.max(0, tr.bottom - s.top);
    const w = Math.max(100, r - l), h = Math.max(100, s.height - t);
    const v = fitView(p.width, p.height, w * dpr, h * dpr, 24 * dpr);
    return { ...v, tx: v.tx + l * dpr, ty: v.ty + t * dpr };
  }

  const resize = () => {
    dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(stage.clientWidth * dpr)), h = Math.max(1, Math.round(stage.clientHeight * dpr));
    if (glCanvas.width !== w || glCanvas.height !== h) {
      glCanvas.width = overlay.width = w;
      glCanvas.height = overlay.height = h;
    }
    popover.close();
    setView(fit());
  };
  resize(); // fit now so input before the first observer callback already maps through a real view
  const ro = new ResizeObserver(resize);
  ro.observe(stage);

  const tick = (now: number) => {
    if (closed) return;
    raf = requestAnimationFrame(tick); // first, so a throw below can't stop the loop for good
    const bf = boilFrameAt(Math.floor((now * 24) / 1000), p.timing);
    if (glLost || exporting) {
      // nothing to draw with (lost), or nothing to draw (suspended for the export): the canvas keeps its last frame
    } else if (dirty || bf !== lastBf) {
      compositor.render(bf, view);
      lastBf = bf;
      dirty = false;
    }
    if (overlayDirty) { drawOverlay(); overlayDirty = false; }
  };
  raf = requestAnimationFrame(tick);

  return {
    close() {
      if (closed) return;
      endSelection(true); // a pending move/rotate is saved before teardown
      closed = true;
      cancelAnimationFrame(raf);
      clearTimeout(toastTimer);
      tracker.dispose();
      ro.disconnect();
      stage.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
      popover.dispose();
      glCanvas.removeEventListener('webglcontextlost', onContextLost);
      glCanvas.removeEventListener('webglcontextrestored', onContextRestored);
      if (!glLost) compositor.dispose();
      shell.remove();
    },
  };
}

function loadToolState(): { tool: ToolId; lastBrush: BrushId; shape: ShapeKind } {
  const fallback = { tool: 'pen' as ToolId, lastBrush: 'pen' as BrushId, shape: 'rect' as ShapeKind };
  try {
    const s = JSON.parse(safeStorage()?.getItem(TOOL_KEY) ?? 'null');
    if (!s) return fallback;
    const tools: ToolId[] = [...BRUSHES, 'eraser', 'fill', 'shape'];
    return {
      tool: tools.includes(s.tool) ? s.tool : fallback.tool,
      lastBrush: BRUSHES.includes(s.lastBrush) ? s.lastBrush : fallback.lastBrush,
      shape: ['line', 'rect', 'ellipse'].includes(s.shape) ? s.shape : fallback.shape,
    };
  } catch {
    return fallback;
  }
}
