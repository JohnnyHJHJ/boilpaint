import { FILL_EFFECTS, LASSO_LABELS } from '../model/mixed-media';
import type { BoilType, BrushId } from '../model/types';
import { colorPair, colorSetView } from './palette-panel';
import { ICONS } from './icons';
import type { StudioHost } from './studio';
import { cssVar } from './theme';
import {
  BOIL_LABELS, BOIL_TYPES, BRUSHES, BRUSH_LABELS, DRAWING_BRUSHES, MAX_STRENGTH, MIXED_BRUSHES, NO_PRESSURE_BRUSHES, SHAPE_LABELS,
  RepaintGate, brushTile, clampSize, el, groupOf, iconButton, isBrush,
  sizeToSlider, sliderToSize, toolLabel, type SettingsKey, type ShapeKind, type ToolId,
} from './tools';

/**
 * The compact layout: one slim sidebar with everything on it and nothing to scroll. All the tools as a grid, then
 * the settings of the brush in use as short rows (size, opacity, boil, pen pressure), then the colors, then undo,
 * redo and layers. Bigger things (the color wheel, the pressure curve) open in a popover from their button.
 */
export interface CompactHost extends StudioHost {
  undo(): void;
  redo(): void;
  openLayers(anchor: HTMLElement): void;
  openWheel(anchor: HTMLElement): void;
  openCurve(anchor: HTMLElement): void;
}

export interface Compact {
  root: HTMLElement;
  refreshTool(): void;
  refreshColor(): void;
}

/** The grid: the drawing brushes, one slot for the mixed-media brushes (wearing the last one used), then the tools. */
const GRID: Array<ToolId | 'mixed'> = [...DRAWING_BRUSHES, 'mixed', 'eraser', 'fill', 'lasso', 'eyedropper', 'shape', 'select'];

export function buildCompact(host: CompactHost): Compact {
  const root = el('aside', 'bp-compact');

  // ---- tools ----
  const grid = el('div', 'bp-c-tools');
  const toolBtns = new Map<ToolId | 'mixed', HTMLButtonElement>();
  let lastMixed: BrushId = groupOf(host.lastBrush()) === 'mixed' ? host.lastBrush() : 'halftone';
  for (const t of GRID) {
    const b = t === 'mixed' ? iconButton(lastMixed, 'Mixed media brushes', 'bp-c-tool') : iconButton(t, toolLabel(t), 'bp-c-tool');
    b.addEventListener('click', () => host.setTool(t === 'mixed' ? lastMixed : t));
    toolBtns.set(t, b);
    grid.appendChild(b);
  }
  // Which mixed-media brush: shown while one is in use.
  const mixedRow = el('div', 'bp-c-kinds bp-c-brushes');
  /** Tiny sample strokes (no names: the tooltip has them); redrawn when the color or theme changes. */
  const mini = (b: BrushId) => {
    const c = brushTile(b, host.settings[b], host.color(), { curve: host.curve.curve, w: 40, h: 18, name: false });
    c.classList.add('bp-c-mini');
    return c;
  };
  const repaint = (c: HTMLButtonElement) => {
    const b = c.dataset.brush as BrushId;
    c.replaceChildren(...brushTile(b, host.settings[b], host.color(), { curve: host.curve.curve, w: 40, h: 18, name: false }).childNodes);
  };
  const mixedBtns = MIXED_BRUSHES.map((b) => {
    const c = mini(b);
    c.addEventListener('click', () => host.setTool(b));
    mixedRow.appendChild(c);
    return [b, c] as const;
  });

  // ---- settings rows ----
  const title = el('div', 'bp-c-title');
  const shapeRow = el('div', 'bp-c-kinds');
  const shapeBtns = (['line', 'rect', 'ellipse'] as ShapeKind[]).map((k) => {
    const c = el('button', 'bp-chip', SHAPE_LABELS[k]);
    c.type = 'button';
    c.addEventListener('click', () => host.setShape(k));
    shapeRow.appendChild(c);
    return [k, c] as const;
  });
  const lassoRow = el('div', 'bp-c-kinds');
  const lassoBtns = FILL_EFFECTS.map((k) => {
    const c = el('button', 'bp-chip', LASSO_LABELS[k]);
    c.type = 'button';
    c.addEventListener('click', () => host.setLassoLook(k));
    lassoRow.appendChild(c);
    return [k, c] as const;
  });
  const brushRow = el('div', 'bp-c-kinds bp-c-brushes'); // which brush fills and shapes borrow
  const brushBtns = BRUSHES.map((b) => {
    const c = mini(b);
    c.addEventListener('click', () => host.setBrushKeepTool(b));
    brushRow.appendChild(c);
    return [b, c] as const;
  });

  const range = (label: string, min: number, max: number) => {
    const row = el('label', 'bp-c-row');
    const input = el('input', 'bp-range');
    input.type = 'range'; input.min = String(min); input.max = String(max);
    const out = el('span', 'bp-c-val');
    row.append(el('span', 'bp-c-label', label), input, out);
    return { row, input, out };
  };
  const size = range('Size', 0, 1000);
  const opacity = range('Opacity', 1, 100);
  const boilRow = el('label', 'bp-c-row');
  const boilSel = el('select', 'bp-c-select');
  for (const t of BOIL_TYPES) { const o = el('option', '', BOIL_LABELS[t]); o.value = t; boilSel.appendChild(o); }
  boilRow.append(el('span', 'bp-c-label', 'Boil'), boilSel);
  const strength = range('Strength', 0, MAX_STRENGTH);
  const pressHead = el('div', 'bp-c-sub');
  pressHead.appendChild(el('span', '', 'Pen pressure'));
  const curveBtn = el('button', 'bp-chip bp-c-curve', 'Curve');
  curveBtn.type = 'button';
  curveBtn.addEventListener('click', () => host.openCurve(curveBtn));
  pressHead.appendChild(curveBtn);
  const pSize = range('Size', 0, 100);
  const pOpacity = range('Opacity', 0, 100);
  const note = el('p', 'bp-note bp-c-note');

  const settingsBox = el('div', 'bp-c-settings');
  settingsBox.append(title, mixedRow, shapeRow, lassoRow, brushRow, size.row, opacity.row, boilRow, strength.row, pressHead, pSize.row, pOpacity.row, note);

  // ---- colors ----
  const colorHead = el('div', 'bp-c-colorhead');
  const current = el('button', 'bp-c-current');
  current.type = 'button';
  current.title = 'Any color (color wheel)';
  current.setAttribute('aria-label', 'Current color, open the color wheel');
  current.addEventListener('click', () => host.openWheel(current));
  const sets = colorSetView((c) => host.setColor(c), host.editColor);
  const pair = colorPair(host);
  sets.root.classList.add('bp-c-sets');
  colorHead.append(current, pair.root);
  const colors = el('div', 'bp-c-colors');
  colors.append(colorHead, sets.root);
  // the set switcher sits next to the current color, the swatches below
  colorHead.appendChild(sets.root.querySelector('.bp-sets-head')!);

  // ---- actions ----
  const actions = el('div', 'bp-c-actions');
  const undo = iconButton('undo', 'Undo', 'bp-c-act');
  const redo = iconButton('redo', 'Redo', 'bp-c-act');
  const layers = iconButton('layers', 'Layers', 'bp-c-act');
  undo.addEventListener('click', () => host.undo());
  redo.addEventListener('click', () => host.redo());
  layers.addEventListener('click', () => host.openLayers(layers));
  actions.append(undo, redo, layers);

  root.append(grid, settingsBox, colors, actions);

  // ---- behaviour ----
  const key = (): SettingsKey | null => {
    const t = host.tool();
    if (t === 'eraser') return 'eraser';
    if (isBrush(t) || t === 'shape' || t === 'fill' || t === 'lasso') return host.lastBrush();
    return null;
  };
  const pct = (v: number) => (v ? v + '%' : 'Off');
  const edit = (fn: (k: SettingsKey) => void) => { const k = key(); if (!k) return; fn(k); host.settingsChanged(); show(); };
  size.input.addEventListener('input', () => edit((k) => { host.settings[k].size = sliderToSize(+size.input.value); }));
  opacity.input.addEventListener('input', () => edit((k) => { host.settings[k].opacity = +opacity.input.value / 100; }));
  boilSel.addEventListener('change', () => edit((k) => { host.settings[k].boil = { ...host.settings[k].boil, type: boilSel.value as BoilType }; }));
  strength.input.addEventListener('input', () => edit((k) => { host.settings[k].boil = { ...host.settings[k].boil, strength: +strength.input.value }; }));
  pSize.input.addEventListener('input', () => edit((k) => { host.settings[k].pSize = +pSize.input.value; }));
  pOpacity.input.addEventListener('input', () => edit((k) => { host.settings[k].pOpacity = +pOpacity.input.value; }));

  /** Puts the current values in the rows (without rebuilding them, so a slider mid-drag keeps working). */
  function show(): void {
    const t = host.tool(), k = key();
    const lb = host.lastBrush();
    if (groupOf(lb) === 'mixed' && lb !== lastMixed) {
      lastMixed = lb;
      const mb = toolBtns.get('mixed')!;
      mb.innerHTML = ICONS[lb];
      mb.title = `${BRUSH_LABELS[lb]} (mixed media)`;
    }
    const mixedOn = isBrush(t) && groupOf(t) === 'mixed';
    for (const [id, b] of toolBtns) b.classList.toggle('active', id === 'mixed' ? mixedOn : id === t);
    mixedRow.hidden = !mixedOn;
    for (const [b, c] of mixedBtns) c.classList.toggle('active', b === t);
    const borrows = t === 'shape' || t === 'fill' || t === 'lasso';
    shapeRow.hidden = t !== 'shape';
    for (const [s, c] of shapeBtns) c.classList.toggle('on', s === host.shapeKind());
    lassoRow.hidden = t !== 'lasso';
    for (const [s, c] of lassoBtns) c.classList.toggle('on', s === host.lassoLook());
    brushRow.hidden = !borrows;
    for (const [b, c] of brushBtns) c.classList.toggle('active', b === host.lastBrush());
    paintRows();
    const st = k ? host.settings[k] : null;
    const isEraser = k === 'eraser';
    title.textContent = !k ? toolLabel(t) : isEraser ? 'Eraser' : borrows ? `${toolLabel(t)} · ${BRUSH_LABELS[k as BrushId]}` : BRUSH_LABELS[k as BrushId];
    size.row.hidden = !st || t === 'fill' || t === 'lasso';
    opacity.row.hidden = !st || isEraser;
    boilRow.hidden = strength.row.hidden = !st || isEraser;
    pressHead.hidden = pSize.row.hidden = !st || isEraser || NO_PRESSURE_BRUSHES.includes(k as BrushId) || t === 'fill' || t === 'lasso';
    pOpacity.row.hidden = pSize.row.hidden || k === 'pixel';
    note.hidden = !!st;
    note.textContent = t === 'eyedropper' ? 'Tap the canvas to take a color.' : t === 'select' ? 'Loop around ink to select it.' : '';
    if (!st) return;
    if (document.activeElement !== size.input) size.input.value = String(sizeToSlider(st.size));
    size.out.textContent = String(clampSize(st.size));
    opacity.input.value = String(Math.round(st.opacity * 100));
    opacity.out.textContent = Math.round(st.opacity * 100) + '%';
    boilSel.value = st.boil.type;
    strength.input.value = String(st.boil.strength);
    strength.out.textContent = String(st.boil.strength);
    strength.row.classList.toggle('off', st.boil.type === 'none');
    pSize.input.value = String(st.pSize);
    pSize.out.textContent = pct(st.pSize);
    pOpacity.input.value = String(st.pOpacity);
    pOpacity.out.textContent = pct(st.pOpacity);
  }

  const refreshTool = show;
  /** Redraw a row's samples only when it is showing and the color or scheme changed since its last paint. */
  const mixedGate = new RepaintGate(), brushGate = new RepaintGate();
  function paintRows(): void {
    const k = `${host.color()}|${cssVar('--bp-panel', '')}`;
    if (!mixedRow.hidden && mixedGate.changed(k)) for (const [, c] of mixedBtns) repaint(c);
    if (!brushRow.hidden && brushGate.changed(k)) for (const [, c] of brushBtns) repaint(c);
  }
  function refreshColor(): void {
    current.style.background = host.editColor();
    pair.refresh();
    paintRows();
    sets.mark();
  }
  refreshTool();
  refreshColor();
  return { root, refreshTool, refreshColor };
}
