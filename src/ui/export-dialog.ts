import { canExportMp4, exportMp4, exportPng, planExport } from '../export/mp4';
import { loopVideoFrames } from '../model/timing';
import type { Project } from '../model/types';
import type { AssetCache } from '../render/brushes';
import { button, modal } from './projects';
import { saveOrShare } from './share';
import { el } from './tools';

/** Exports longer than this get the lower-quality note. */
export const LONG_EXPORT_S = 120;
/** Only a guard against typos (an hour); any real length the owner wants fits under it. */
export const MAX_EXPORT_S = 3600;

let lastSeconds = 6; // remembered for the rest of the session

const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'drawing';

/**
 * The export sheet: a length in seconds, MP4 (with progress and Cancel) and PNG.
 * Modal, so the editor can't be drawn on while it is open; it can't be dismissed mid-export except by Cancel.
 * `onClose` runs when the dialog closes (however it closes).
 */
export function openExportDialog(p: Project, assets: AssetCache, onClose?: () => void): void {
  let busy: AbortController | null = null;
  let pngBusy = false;
  let mp4Ok = false;

  const box = el('div', 'bp-export');
  box.appendChild(el('h2', 'bp-modal-title', 'Export'));

  const lenRow = el('div', 'bp-custom');
  const lenIn = el('input', 'bp-num');
  lenIn.type = 'number'; lenIn.inputMode = 'decimal'; lenIn.min = '0.1'; lenIn.max = String(MAX_EXPORT_S); lenIn.step = 'any';
  lenIn.value = String(lastSeconds);
  lenRow.append(el('span', 'bp-row-label', 'Length'), lenIn, el('span', '', `seconds (up to ${MAX_EXPORT_S})`));
  box.appendChild(lenRow);

  const willText = el('p', 'bp-note bp-export-will');
  const warn = el('p', 'bp-notice bp-export-warn', '');
  warn.hidden = true;
  const noMp4 = el('p', 'bp-notice', "This browser can't make MP4s");
  noMp4.hidden = true;
  const err = el('p', 'bp-export-err');
  err.hidden = true;
  box.append(willText, warn, noMp4);

  const prog = el('div', 'bp-export-prog');
  const progBar = el('progress', 'bp-progress');
  progBar.max = 1; progBar.value = 0;
  const progText = el('span', 'bp-export-pct', '0%');
  prog.append(progBar, progText);
  prog.hidden = true;
  box.append(prog, err);

  const seconds = () => {
    const v = parseFloat(lenIn.value);
    return Number.isFinite(v) && v > 0 ? Math.min(MAX_EXPORT_S, v) : 6;
  };
  const update = () => {
    const plan = planExport(p, seconds());
    const loops = plan.frames / loopVideoFrames(p.timing);
    willText.textContent = `Will export ${plan.seconds.toFixed(3)} s (${loops} ${loops === 1 ? 'loop' : 'loops'})`;
    warn.hidden = plan.seconds <= LONG_EXPORT_S;
    warn.textContent = 'Long videos are saved at lower quality to fit in memory.';
  };
  lenIn.addEventListener('input', update);
  update();

  const showError = (msg: string) => { err.textContent = msg; err.hidden = false; };

  const actions = el('div', 'bp-actions');
  const close = modal(box, () => !busy && !pngBusy, onClose);
  const closeBtn = button('Close', '', () => { if (!busy && !pngBusy) close(); });
  const cancelBtn = button('Cancel', 'danger', () => busy?.abort());
  cancelBtn.hidden = true;
  const pngBtn = button('PNG', '', () => void doPng());
  const mp4Btn = button('MP4', 'primary', () => void doMp4());
  mp4Btn.disabled = true; // until the encoder check answers
  actions.append(closeBtn, cancelBtn, pngBtn, mp4Btn);
  box.appendChild(actions);

  const setBusy = (on: boolean) => {
    lenIn.disabled = pngBtn.disabled = closeBtn.disabled = on;
    mp4Btn.disabled = on || !mp4Ok;
  };

  void canExportMp4(planExport(p, seconds())).then((ok) => {
    mp4Ok = ok;
    if (ok) mp4Btn.disabled = !!busy || pngBusy;
    else { noMp4.hidden = false; mp4Btn.hidden = true; }
  });

  async function deliver(blob: Blob, filename: string): Promise<void> {
    try {
      if (await saveOrShare(blob, filename)) close();
    } catch (e) {
      console.error('save failed', e);
      showError("Couldn't save the file. Try again.");
    }
  }

  async function doMp4(): Promise<void> {
    if (busy || pngBusy) return;
    const s = seconds();
    lastSeconds = s;
    err.hidden = true;
    const ac = (busy = new AbortController());
    setBusy(true);
    prog.hidden = false; cancelBtn.hidden = false;
    progBar.value = 0; progText.textContent = '0%';
    let blob: Blob | null = null;
    try {
      blob = await exportMp4(p, assets, s, (f) => { progBar.value = f; progText.textContent = Math.floor(f * 100) + '%'; }, ac.signal);
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') {
        console.error('mp4 export failed', e);
        showError("The video didn't finish. Try a shorter length.");
      }
    } finally {
      busy = null;
      setBusy(false);
      prog.hidden = true; cancelBtn.hidden = true;
    }
    if (blob) await deliver(blob, safeName(p.name) + '.mp4');
  }

  async function doPng(): Promise<void> {
    if (busy || pngBusy) return;
    err.hidden = true;
    pngBusy = true;
    setBusy(true);
    let blob: Blob | null = null;
    try {
      blob = await exportPng(p, assets, 0);
    } catch (e) {
      console.error('png export failed', e);
      showError("The picture didn't render.");
    } finally {
      pngBusy = false;
      setBusy(false);
    }
    if (blob) await deliver(blob, safeName(p.name) + '.png');
  }
}
