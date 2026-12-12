import { LASSO_LOOKS, LASSO_NOTES, type LassoLook } from '../model/mixed-media';
import type { BrushId } from '../model/types';
import { colorWheel } from './color-wheel';
import { ICONS } from './icons';
import type { SavedBrush } from './saved-brushes';
import { buildLayersPanel, type LayersCtx } from './layers-panel';
import { colorPair, colorSetView } from './palette-panel';
import type { CurveHost } from './pressure-ui';
import {
  BRUSH_GROUP_LABELS, BRUSH_LABELS, lassoTile, rememberedBrush, settingsKeyFor, SHAPE_LABELS, brushPanel, brushTile, brushesIn, groupOf, type BrushGroup, el, iconButton, isBrush, safeStorage,
  type AllSettings, type SettingsKey, type ShapeKind, type ToolId,
} from './tools';

/**
 * The studio layout: two sidebars, like a desktop paint program but kept simple.
 *
 * Left: a column of tools, then the brushes of that tool (each with a sample stroke), then every setting of the
 * brush in use: size, opacity, boil, pen pressure and its curve. Right: a color wheel, the color sets, recent colors
 * and the layers. Sidebars can be dragged wider or narrower by their inner edge, or folded to a thin tab; every
 * section folds by its title. All of it is remembered.
 */
export interface StudioHost {
  tool(): ToolId;
  lastBrush(): BrushId;
  shapeKind(): ShapeKind;
  setTool(t: ToolId): void;
  /** Use this brush for fills and shapes without leaving the current tool. */
  setBrushKeepTool(b: BrushId): void;
  setShape(k: ShapeKind): void;
  lassoLook(): LassoLook;
  setLassoLook(k: LassoLook): void;
  settings: AllSettings;
  settingsChanged(): void;
  color(): string;
  /** The color the wheel and swatches change (the drawing color or the second color). */
  editColor(): string;
  color2(): string;
  editing(): 'main' | 'second';
  setEditing(e: 'main' | 'second'): void;
  swapColors(): void;
  setColor(c: string): void;
  recent(): string[];
  curve: CurveHost;
  layers: LayersCtx;
  /** The sidebars changed size or folded: the canvas may refit. */
  layoutChanged(): void;
  savedBrushes(): readonly SavedBrush[];
  /** The saved brush in use, if any. */
  activeSaved(): string | null;
  useSaved(id: string): void;
  /** Saves the settings in use as a new brush with its own button. */
  saveBrush(): void;
  removeSaved(id: string): void;
  renameSaved(id: string, name: string): void;
}

export interface Studio {
  left: HTMLElement;
  right: HTMLElement;
  /** The tool, brush or its settings changed somewhere else. */
  refreshTool(): void;
  refreshColor(): void;
  /** The color scheme changed: redraw everything drawn on a canvas (samples, pressure curve). */
  refreshTheme(): void;
  refreshLayers(): void;
  /** Re-apply sizes and fold arrows (after left/right swap). */
  relayout(): void;
  dispose(): void;
}

export const STUDIO_KEY = 'boilpaint.studio.v1';
const MIN_W = 200, MAX_W = 440;

interface Saved { left: number; right: number; leftFolded: boolean; rightFolded: boolean; closed: string[]; drawing: BrushId; mixed: BrushId }
const DEFAULTS: Saved = { left: 290, right: 260, leftFolded: false, rightFolded: false, closed: [], drawing: 'pen', mixed: 'halftone' };

function load(): Saved {
  try {
    const s = JSON.parse(safeStorage()?.getItem(STUDIO_KEY) ?? 'null') as Partial<Saved> | null;
    if (!s) return { ...DEFAULTS };
    const w = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(MAX_W, Math.max(MIN_W, v)) : d);
    return {
      left: w(s.left, DEFAULTS.left), right: w(s.right, DEFAULTS.right),
      leftFolded: s.leftFolded === true, rightFolded: s.rightFolded === true,
      closed: Array.isArray(s.closed) ? s.closed.filter((x): x is string => typeof x === 'string') : [],
      drawing: rememberedBrush(s.drawing, 'drawing'), mixed: rememberedBrush(s.mixed, 'mixed'),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

type Slot = ToolId | BrushGroup;
const TOOLS: Array<{ id: Slot; label: string }> = [
  { id: 'drawing', label: 'Drawing brushes' }, { id: 'mixed', label: 'Mixed media' }, { id: 'eraser', label: 'Eraser' }, { id: 'fill', label: 'Fill' },
  { id: 'lasso', label: 'Lasso' }, { id: 'eyedropper', label: 'Eyedropper' }, { id: 'shape', label: 'Shapes' },
  { id: 'select', label: 'Select' },
];

export function buildStudio(host: StudioHost): Studio {
  const saved = load();
  const persist = () => { try { safeStorage()?.setItem(STUDIO_KEY, JSON.stringify(saved)); } catch { /* ignore */ } };

  // ---------- frame: sidebar, fold tab, resize grip, foldable sections ----------
  function sidebar(side: 'left' | 'right', title: string): { root: HTMLElement; body: HTMLElement; apply(): void } {
    const root = el('aside', `bp-side bp-side-${side}`);
    const head = el('div', 'bp-side-head');
    head.appendChild(el('span', 'bp-side-title', title));
    const fold = el('button', 'bp-side-fold');
    fold.type = 'button';
    head.appendChild(fold);
    const body = el('div', 'bp-side-body');
    const grip = el('div', 'bp-side-grip');
    grip.title = 'Drag to resize';
    const tab = el('button', 'bp-side-tab');
    tab.type = 'button';
    tab.title = `Show ${title.toLowerCase()}`;
    tab.setAttribute('aria-label', `Show ${title.toLowerCase()}`);
    root.append(head, body, grip, tab);
    const foldedKey = side === 'left' ? 'leftFolded' : 'rightFolded';
    const apply = () => {
      const folded = saved[foldedKey];
      root.classList.toggle('folded', folded);
      root.style.width = folded ? '' : saved[side] + 'px';
      const onLeft = (side === 'left') !== !!root.parentElement?.classList.contains('bp-lefty'); // left-handed swaps the bars
      fold.textContent = onLeft ? '‹' : '›';
      fold.title = `Hide ${title.toLowerCase()}`;
      fold.setAttribute('aria-label', fold.title);
      tab.textContent = title;
    };
    const setFolded = (v: boolean) => { saved[foldedKey] = v; persist(); apply(); host.layoutChanged(); };
    fold.addEventListener('click', () => setFolded(true));
    tab.addEventListener('click', () => setFolded(false));

    // Drag the inner edge. Which way is "wider" depends on the side the bar is on (left-handed swaps them).
    grip.style.touchAction = 'none';
    let start: { x: number; w: number; dir: number } | null = null;
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const r = root.getBoundingClientRect();
      const onLeftEdge = r.left + r.width / 2 > window.innerWidth / 2; // bar on the right: grip on its left edge
      start = { x: e.clientX, w: saved[side], dir: onLeftEdge ? -1 : 1 };
      grip.classList.add('on');
      try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    grip.addEventListener('pointermove', (e) => {
      if (!start) return;
      saved[side] = Math.round(Math.min(MAX_W, Math.max(MIN_W, start.w + (e.clientX - start.x) * start.dir)));
      apply();
      host.layoutChanged();
    });
    const end = () => { if (!start) return; start = null; grip.classList.remove('on'); persist(); };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
    return { root, body, apply };
  }

  function section(id: string, title: string, content: HTMLElement, extraHead?: HTMLElement): HTMLElement {
    const sec = el('section', 'bp-sec');
    sec.dataset.sec = id;
    const head = el('button', 'bp-sec-head');
    head.type = 'button';
    head.append(el('span', 'bp-sec-caret'), el('span', 'bp-sec-title', title));
    const top = el('div', 'bp-sec-top');
    top.appendChild(head);
    if (extraHead) top.appendChild(extraHead);
    const body = el('div', 'bp-sec-body');
    body.appendChild(content);
    sec.append(top, body);
    const apply = () => sec.classList.toggle('closed', saved.closed.includes(id));
    head.addEventListener('click', () => {
      saved.closed = saved.closed.includes(id) ? saved.closed.filter((x) => x !== id) : [...saved.closed, id];
      persist();
      apply();
    });
    apply();
    return sec;
  }

  // ---------- left: tools, brushes, settings ----------
  const L = sidebar('left', 'Tools');
  const toolCol = el('div', 'bp-side-tools');
  const toolBtns = new Map<string, HTMLButtonElement>();
  const isGroup = (id: Slot): id is BrushGroup => id === 'drawing' || id === 'mixed';
  for (const t of TOOLS) {
    const b = iconButton(isGroup(t.id) ? saved[t.id] : t.id, t.label, 'bp-stool');
    b.dataset.tool = t.id;
    b.addEventListener('click', () => host.setTool(isGroup(t.id) ? saved[t.id] : t.id));
    toolBtns.set(t.id, b);
    toolCol.appendChild(b);
  }
  // saved brushes: one button each, under the tools
  const savedCol = el('div', 'bp-saved-col');
  toolCol.appendChild(savedCol);
  let savedKey = '';
  function renderSaved(): void {
    const list = host.savedBrushes(), on = host.activeSaved();
    const key = list.map((b) => `${b.id}:${b.brush}:${b.name}`).join('|') + '#' + on + isBrush(host.tool());
    if (key === savedKey) return;
    savedKey = key;
    savedCol.replaceChildren();
    if (list.length) savedCol.appendChild(el('div', 'bp-saved-gap'));
    for (const sb of list) {
      const b = iconButton(sb.brush, sb.name, 'bp-stool bp-saved');
      b.appendChild(el('span', 'bp-saved-tag', sb.name.replace(/^.*?(\d+)$/, '$1').slice(0, 3) || sb.name.slice(0, 2)));
      b.classList.toggle('active', sb.id === on && isBrush(host.tool()));
      b.addEventListener('click', () => host.useSaved(sb.id));
      savedCol.appendChild(b);
    }
  }
  const panels = el('div', 'bp-side-panels');
  const listBox = el('div', 'bp-sub-list');
  const listTitle = el('span');
  const subSec = section('sub', 'Brushes', listBox);
  subSec.querySelector('.bp-sec-title')!.replaceChildren(listTitle);
  const propBox = el('div', 'bp-prop');
  const propTitle = el('span');
  const propSec = section('prop', 'Settings', propBox);
  propSec.querySelector('.bp-sec-title')!.replaceChildren(propTitle);
  panels.append(subSec, propSec);
  const leftInner = el('div', 'bp-side-split');
  leftInner.append(toolCol, panels);
  L.body.appendChild(leftInner);

  /** Which brush the settings belong to: the eraser, the brush in use, or the brush that fills and shapes borrow. */
  const settingsKey = (): SettingsKey | null => settingsKeyFor(host.tool(), host.lastBrush(), host.lassoLook());

  // A slider in the settings may be mid-drag: never rebuild under the pen.
  let interacting = false;
  propBox.addEventListener('pointerdown', () => { interacting = true; });
  const stopInteract = () => { if (interacting) { interacting = false; if (pendingProp) renderProp(); } };
  window.addEventListener('pointerup', stopInteract);
  window.addEventListener('pointercancel', stopInteract);
  let pendingProp = false;
  let propKey = '', propSize = -1, listKey = '';

  let viewGroup: BrushGroup | null = null; // the brush list's tab, when picked by hand
  let groupFor = '';
  function renderList(): void {
    const t = host.tool(), b = host.lastBrush();
    if (groupFor !== b) { groupFor = b; viewGroup = null; } // a new brush shows its own group
    const group = viewGroup ?? groupOf(b);
    const key = `${t}|${b}|${host.shapeKind()}|${host.color()}|${host.color2()}|${group}|${host.lassoLook()}`;
    if (key === listKey) return;
    listKey = key;
    listBox.replaceChildren();
    const brushRow = (br: BrushId, keepTool: boolean) => {
      const row = brushTile(br, host.settings[br], host.color(), { curve: host.curve.curve, w: 120, h: 30, name: true });
      row.classList.add('bp-subrow');
      row.classList.toggle('on', br === b && (keepTool || isBrush(t)));
      row.addEventListener('click', () => (keepTool ? host.setBrushKeepTool(br) : host.setTool(br)));
      return row;
    };
    const note = (text: string) => listBox.appendChild(el('p', 'bp-note bp-sub-note', text));
    /** Drawing / Mixed media tabs, then that group's brushes. */
    const brushList = (keepTool: boolean) => {
      const tabs = el('div', 'bp-sub-kinds');
      for (const g of ['drawing', 'mixed'] as BrushGroup[]) {
        const c = el('button', 'bp-chip', BRUSH_GROUP_LABELS[g]);
        c.type = 'button';
        c.classList.toggle('on', g === group);
        c.addEventListener('click', () => { viewGroup = g; listKey = ''; renderList(); });
        tabs.appendChild(c);
      }
      listBox.appendChild(tabs);
      for (const br of brushesIn(group)) listBox.appendChild(brushRow(br, keepTool));
    };
    if (isBrush(t)) {
      // each group has its own button in the tool column, so no tabs here
      listTitle.textContent = BRUSH_GROUP_LABELS[groupOf(t)];
      for (const br of brushesIn(groupOf(t))) listBox.appendChild(brushRow(br, false));
    } else if (t === 'eraser') {
      listTitle.textContent = 'Eraser';
      note('Rubs out ink on the layer you are on. The pen’s side button erases with any tool.');
    } else if (t === 'shape') {
      listTitle.textContent = 'Shapes';
      const kinds = el('div', 'bp-sub-kinds');
      for (const k of ['line', 'rect', 'ellipse'] as ShapeKind[]) {
        const c = el('button', 'bp-chip', SHAPE_LABELS[k]);
        c.type = 'button';
        c.classList.toggle('on', k === host.shapeKind());
        c.addEventListener('click', () => host.setShape(k));
        kinds.appendChild(c);
      }
      listBox.appendChild(kinds);
      listBox.appendChild(el('div', 'bp-row-label bp-sub-label', 'Drawn with'));
      brushList(true);
    } else if (t === 'fill') {
      listTitle.textContent = 'Fill';
      note('Tap an area to fill it with the color.');
    } else if (t === 'lasso') {
      listTitle.textContent = 'Lasso';
      for (const k of LASSO_LOOKS) {
        const row = lassoTile(k, host.settings, host.color(), host.color2(), 120, 34);
        row.classList.add('bp-subrow');
        row.classList.toggle('on', k === host.lassoLook());
        row.addEventListener('click', () => host.setLassoLook(k));
        listBox.appendChild(row);
      }
      note(`${LASSO_NOTES[host.lassoLook()]}.`);
    } else if (t === 'eyedropper') {
      listTitle.textContent = 'Eyedropper';
      note('Tap the canvas to take its color. With any brush you can also hold the pen still for a moment.');
    } else {
      listTitle.textContent = 'Select';
      note('Draw a loop around ink to select it, then drag, turn or resize it. Tap a picture layer to move it.');
    }
  }

  function renderProp(): void {
    const key = settingsKey();
    if (interacting) { pendingProp = true; return; }
    pendingProp = false;
    const k = `${key}|${host.color()}|${host.color2()}|${host.activeSaved()}|${host.savedBrushes().map((b) => b.name).join('|')}`;
    const size = key ? host.settings[key].size : -1;
    if (k === propKey && size === propSize) return;
    const keepOpen = !!propBox.querySelector('details.bp-press[open]') || !propBox.querySelector('details.bp-press');
    propKey = k; propSize = size;
    if (!key) {
      propTitle.textContent = 'Settings';
      propBox.replaceChildren(el('p', 'bp-note', 'This tool has no settings.'));
      return;
    }
    const sb = host.savedBrushes().find((b) => b.id === host.activeSaved());
    propTitle.textContent = sb ? `${sb.name} settings` : key === 'eraser' ? 'Eraser settings' : key === 'fill' ? 'Fill & lasso settings' : `${BRUSH_LABELS[key]} settings`;
    const panel = brushPanel(key, host.settings[key], host.color(), () => {
      propSize = host.settings[key].size;
      host.settingsChanged();
      listKey = ''; renderList(); // the sample strokes follow the settings
    }, key === 'eraser' ? undefined : host.curve, host.color2());
    panel.classList.add('bp-nested');
    panel.querySelector('.bp-panel-title')?.remove();
    const press = panel.querySelector('details.bp-press') as HTMLDetailsElement | null;
    if (press && keepOpen) press.open = true; // in the sidebar there is room: pressure starts open
    if (sb) {
      // a saved brush: its name, and a way to take it off the sidebar
      const row = el('div', 'bp-saved-row');
      const name = el('input', 'bp-saved-name');
      name.value = sb.name; name.maxLength = 40; name.setAttribute('aria-label', 'Brush name');
      name.addEventListener('change', () => host.renameSaved(sb.id, name.value));
      const del = el('button', 'bp-chip bp-saved-del', 'Remove');
      del.type = 'button';
      del.title = `Take ${sb.name} off the sidebar`;
      del.addEventListener('click', () => host.removeSaved(sb.id));
      row.append(name, del);
      panel.prepend(row);
    } else if (key !== 'eraser' && key !== 'fill') {
      const save = el('button', 'bp-chip bp-save-brush', '+ Save as new brush');
      save.type = 'button';
      save.title = 'Keep these settings as a brush of its own in the tool column';
      save.addEventListener('click', () => host.saveBrush());
      panel.appendChild(save);
    }
    propBox.replaceChildren(panel);
  }

  function refreshTool(): void {
    const t = host.tool(), lb = host.lastBrush();
    const g = groupOf(lb);
    if (saved[g] !== lb) { saved[g] = lb; persist(); }
    for (const grp of ['drawing', 'mixed'] as BrushGroup[]) {
      const btn = toolBtns.get(grp)!;
      if (btn.dataset.icon !== saved[grp]) { btn.innerHTML = ICONS[saved[grp]]; btn.dataset.icon = saved[grp]; }
    }
    const savedOn = host.activeSaved() !== null && isBrush(t);
    for (const [id, b] of toolBtns) b.classList.toggle('active', isGroup(id as Slot) ? isBrush(t) && groupOf(t) === id && !savedOn : id === t);
    renderSaved();
    renderList();
    renderProp();
  }

  // ---------- right: color wheel, color sets, recent, layers ----------
  const R = sidebar('right', 'Color & layers');
  const wheel = colorWheel(host.editColor(), (c) => host.setColor(c));
  const sets = colorSetView((c) => host.setColor(c), host.editColor);
  const pair = colorPair(host);
  const wheelBox = el('div', 'bp-wheelbox');
  wheelBox.append(pair.root, wheel.root);
  const recentGrid = el('div', 'bp-swatch-grid bp-recent');
  const renderRecent = () => {
    recentGrid.replaceChildren();
    const list = host.recent();
    if (!list.length) recentGrid.appendChild(el('p', 'bp-note', 'Colors you draw with show up here.'));
    for (const c of list) {
      const b = el('button', 'bp-swatch');
      b.type = 'button';
      b.style.background = c; b.dataset.color = c; b.title = c;
      b.classList.toggle('on', c === host.editColor());
      b.addEventListener('click', () => host.setColor(c));
      recentGrid.appendChild(b);
    }
  };
  const setsBox = el('div', 'bp-setsbox');
  setsBox.append(sets.root, el('div', 'bp-side-label', 'Recent'), recentGrid);
  const layers = buildLayersPanel(host.layers);
  layers.box.querySelector('.bp-panel-title')?.remove();
  layers.box.classList.add('bp-nested');
  R.body.append(
    section('wheel', 'Color wheel', wheelBox),
    section('sets', 'Colors', setsBox),
    section('layers', 'Layers', layers.box),
  );
  R.body.lastElementChild!.classList.add('bp-sec-fill'); // layers take the room left; their list scrolls inside

  let lastColor = host.editColor();
  function refreshColor(): void {
    pair.refresh();
    const c = host.editColor();
    if (c !== lastColor) { lastColor = c; wheel.set(c); }
    sets.mark();
    renderRecent();
    listKey = ''; renderList(); // samples are drawn in the color
    renderProp();
  }

  L.apply(); R.apply();
  refreshTool();
  renderRecent();
  return {
    left: L.root,
    right: R.root,
    refreshTool,
    refreshColor,
    refreshTheme: () => { listKey = ''; propKey = ''; renderList(); renderProp(); },
    refreshLayers: () => layers.refresh(),
    relayout: () => { L.apply(); R.apply(); },
    dispose: () => {
      window.removeEventListener('pointerup', stopInteract);
      window.removeEventListener('pointercancel', stopInteract);
    },
  };
}
