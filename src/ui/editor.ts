import { GestureTracker } from '../input/gestures';
import { PenTracker } from '../input/pointer';
import { floodFill } from '../model/flood';
import { History } from '../model/history';
import { addImageLayer, appendItem, getLayer, newId } from '../model/project';
import { boilFrameAt } from '../model/timing';
import {
  IDENTITY, type BrushId, type EraseItem, type FillItem, type Item, type Mat2D, type Project, type ShapeItem, type StrokeItem, type Timing,
} from '../model/types';
import { decodeBitmap } from '../render/assets';
import { drawItem, type AssetCache } from '../render/brushes';
import { Compositor } from '../render/compositor';
import { canvasToScreen, fitView, zoomAround, type View } from '../render/view';
import { importImage } from './import-image';
import { MAX_LAYERS, openLayersPanel } from './layers-panel';
import { buildPalette, rgbToHex } from './palette-panel';
import { LiveStroke } from './live-stroke';
import { Popover } from './popover';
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
const TAP_SLOP_PX = 6; // CSS px: a popover-dismissing press that moves less than this leaves no ink

type Live =
  | { kind: 'stroke'; item: StrokeItem; predicted: number[]; preview: LiveStroke }
  | { kind: 'erase'; item: EraseItem; predicted: number[]; preview: LiveStroke }
  | { kind: 'shape'; item: ShapeItem }
  | { kind: 'pick' };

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
  let live: Live | null = null;
  let view: View = { scale: 1, tx: 0, ty: 0, rotation: 0 };
  let dpr = window.devicePixelRatio || 1;
  let dirty = true, overlayDirty = true, lastBf = -1, raf = 0, closed = false, filling = false, dismissPress = false;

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
    if (tool === 'eraser' || tool === 'select' || tool === 'eyedropper') setTool(lastBrush);
  });
  const toast = el('div', 'bp-toast');
  shell.append(stage, top, rail.root, palette.root, toast);
  root.appendChild(shell);

  const compositor = new Compositor(glCanvas);
  compositor.setProject(p, deps.assets);
  const octx = overlay.getContext('2d')! as unknown as OffscreenCanvasRenderingContext2D;

  setTool(tool);
  updateUndo();

  // ---------- project changes ----------
  let refreshLayers: (() => void) | null = null;
  function changed(): void {
    deps.onChange(p);
    compositor.setProject(p, deps.assets);
    dirty = true;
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
  const undo = () => { popover.close(); restore(history.undo()); };
  const redo = () => { popover.close(); restore(history.redo()); };

  function updateUndo(): void {
    undoBtn.disabled = !history.canUndo;
    redoBtn.disabled = !history.canRedo;
  }

  function setTiming(t: Timing): void {
    p = { ...p, timing: t, updatedAt: Date.now() };
    deps.onChange(p);
    compositor.setProject(p, deps.assets);
    dirty = true;
  }

  // ---------- tools ----------
  function setTool(t: ToolId): void {
    if (isBrush(t)) lastBrush = t;
    // The eyedropper hands back to the tool you came from after one pick.
    toolBeforePick = t === 'eyedropper' ? (tool === 'eyedropper' ? toolBeforePick : tool) : null;
    tool = t;
    rail.setActive(t);
    selectBtn.classList.toggle('active', t === 'select');
    stage.dataset.tool = t;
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
      box.append(el('div', 'bp-panel-title', 'Fill'), el('p', 'bp-note', `Fills with the ${BRUSH_LABELS[lastBrush]}'s opacity and boil.`));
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
  backBtn.addEventListener('click', () => deps.onBack());
  timingBtn.addEventListener('click', () => {
    if (popover.isFor(timingBtn)) popover.close();
    else popover.open(timingBtn, timingPanel(), 'below');
  });
  selectBtn.addEventListener('click', () => {
    popover.close();
    if (tool === 'select') { setTool(lastBrush); return; }
    setTool('select');
    say('Lasso select is coming soon');
  });
  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);
  layersBtn.addEventListener('click', () => {
    if (popover.isFor(layersBtn)) { popover.close(); return; }
    refreshLayers = openLayersPanel(layersBtn, {
      popover, assets: deps.assets, project: () => p, commit: commitProject,
      activate: (id) => { if (id !== p.activeLayerId) { p = { ...p, activeLayerId: id }; changed(); } },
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
    if (p.layers.length >= MAX_LAYERS) { say(`Layer limit reached (${MAX_LAYERS})`); return; }
    fileInput.click();
  });
  exportBtn.addEventListener('click', () => say('Export is coming soon'));

  const onKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement)?.tagName === 'INPUT') return;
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
    // A press that dismissed a popover: a tap only dismisses, a real drag still draws (see onStrokeEnd).
    dismissPress = performance.now() - popover.dismissedAt < 100;
    popover.close();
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
    }
    overlayDirty = true;
  }

  /** Lift and system cancel both commit what was drawn (a cancelled stroke still keeps its ink). */
  function onStrokeEnd(): void {
    const l = live;
    live = null;
    overlayDirty = true;
    if (!l || closed) return;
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
    if (x < 0 || y < 0 || x >= p.width || y >= p.height) return;
    const [r, g, b, a] = compositor.readPixel(x, y);
    palette.setColor(a === 0 ? p.background : rgbToHex(r, g, b));
  }

  async function fillAt(x: number, y: number): Promise<void> {
    const layer = activeDrawingLayer();
    if (!layer || filling) return;
    filling = true;
    // Capture the look at tap time: the color or brush may change while the mask encodes.
    const color = palette.color();
    const { opacity, boil } = settings[lastBrush];
    try {
      const W = p.width, H = p.height;
      const c = new OffscreenCanvas(W, H);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      for (const it of layer.items) drawItem(g, it, deps.assets);
      const res = floodFill(g.getImageData(0, 0, W, H).data, W, H, x, y);
      if (!res) return;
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
    if (!live || live.kind === 'pick') return;
    const t = viewMatrix(view);
    if (live.kind === 'shape') drawItem(ctx, { ...live.item, transform: t }, deps.assets); // a few dozen points at most
    else live.preview.render(ctx, t, live.predicted); // incremental: only the new segment is drawn each frame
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
    onTouch: (kind, id, x, y, t) => {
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
    const bf = boilFrameAt(Math.floor((now * 24) / 1000), p.timing);
    if (dirty || bf !== lastBf) {
      compositor.render(bf, view);
      lastBf = bf;
      dirty = false;
    }
    if (overlayDirty) { drawOverlay(); overlayDirty = false; }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  return {
    close() {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(raf);
      clearTimeout(toastTimer);
      tracker.dispose();
      ro.disconnect();
      stage.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
      popover.dispose();
      compositor.dispose();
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
