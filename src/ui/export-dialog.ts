import { exportGif, gifSize } from '../export/gif';
import { ContextLostError, canExportMp4, exportMp4, exportPng, planExport } from '../export/mp4';
import { exportLoopFrames, exportsByPass } from '../model/anim';
import type { Project } from '../model/types';
import type { AssetCache } from '../render/brushes';
import { button, modal } from './projects';
import { canShareFile, downloadBlob, saveOrShare } from './share';
import { el } from './tools';

/** Exports longer than this get the lower-quality note. */
export const LONG_EXPORT_S = 120;
/** Only a guard against typos (an hour); any real length the owner wants fits under it. */
export const MAX_EXPORT_S = 3600;

let lastSeconds = 6; // remembered for the rest of the session

const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'drawing';

/**
 * The export sheet: a length in seconds, MP4 and GIF (with progress and Cancel) and PNG.
 * A finished file waits behind "Share" / "Save to device" buttons: the share sheet needs a fresh tap (transient
 * activation), which a long export has long used up.
 * Modal, so the editor can't be drawn on while it is open; it can't be dismissed mid-export except by Cancel.
 * `onClose` runs when the dialog closes (however it closes).
 */
export function openExportDialog(p: Project, assets: AssetCache, onClose?: () => void, pngCel = 0): void {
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

  // The finished file: saved or shared from its own tap.
  const ready = el('div', 'bp-export-ready');
  ready.hidden = true;
  const readyText = el('span', 'bp-export-ready-text');
  const shareBtn = button('Share', 'primary', () => void deliver('share'));
  const saveBtn = button('Save to device', '', () => void deliver('save'));
  ready.append(readyText, saveBtn, shareBtn);
  box.append(ready);
  let result: { blob: Blob; filename: string } | null = null;
  let delivering = false;
  const showReady = (blob: Blob, filename: string, what: string) => {
    result = { blob, filename };
    readyText.textContent = `${what} is ready`;
    shareBtn.hidden = !canShareFile(blob, filename);
    ready.hidden = false;
  };
  const clearReady = () => { result = null; ready.hidden = true; };

  const seconds = () => {
    const v = parseFloat(lenIn.value);
    return Number.isFinite(v) && v > 0 ? Math.min(MAX_EXPORT_S, v) : 6;
  };
  const update = () => {
    const plan = planExport(p, seconds());
    const loops = plan.frames / exportLoopFrames(p);
    const unit = exportsByPass(p) ? (loops === 1 ? 'pass' : 'passes') : (loops === 1 ? 'loop' : 'loops');
    willText.textContent = `Will export ${plan.seconds.toFixed(3)} s (${loops} ${unit})`;
    warn.hidden = plan.seconds <= LONG_EXPORT_S;
    warn.textContent = 'Long videos are saved at lower quality to fit in memory.';
  };
  lenIn.addEventListener('input', update);
  update();

  const showError = (msg: string) => { err.textContent = msg; err.hidden = false; };

  const actions = el('div', 'bp-actions');
  const close = modal(box, () => !busy && !pngBusy && !delivering, onClose);
  const closeBtn = button('Close', '', () => { if (!busy && !pngBusy && !delivering) close(); });
  const cancelBtn = button('Cancel', 'danger', () => busy?.abort());
  cancelBtn.hidden = true;
  const pngBtn = button('PNG', '', () => void doPng());
  const gifBtn = button('GIF', '', () => void doGif());
  const mp4Btn = button('MP4', 'primary', () => void doMp4());
  mp4Btn.disabled = true; // until the encoder check answers
  actions.append(closeBtn, cancelBtn, pngBtn, gifBtn, mp4Btn);
  const [gw, gh] = gifSize(p.width, p.height);
  box.insertBefore(el('p', 'bp-note', `GIF: one loop that repeats forever, ${gw} × ${gh}. The length above is for MP4.`), prog);
  box.appendChild(actions);

  const setBusy = (on: boolean) => {
    lenIn.disabled = pngBtn.disabled = gifBtn.disabled = closeBtn.disabled = on;
    mp4Btn.disabled = on || !mp4Ok;
  };

  void canExportMp4(planExport(p, seconds())).then((ok) => {
    mp4Ok = ok;
    if (ok) mp4Btn.disabled = !!busy || pngBusy;
    else { noMp4.hidden = false; mp4Btn.hidden = true; }
  });

  /** Runs straight from the Share / Save tap. Closes once the file is shared or the download started; a cancelled sheet stays. */
  async function deliver(how: 'share' | 'save'): Promise<void> {
    const r = result;
    if (!r || delivering) return;
    err.hidden = true;
    delivering = true;
    shareBtn.disabled = saveBtn.disabled = true;
    try {
      if (how === 'save') { downloadBlob(r.blob, r.filename); close(); }
      else if (await saveOrShare(r.blob, r.filename)) close();
    } catch (e) {
      console.error('save failed', e);
      showError("Couldn't save the file. Try again.");
    } finally {
      delivering = false;
      shareBtn.disabled = saveBtn.disabled = false;
    }
  }

  const failText = (e: unknown, fallback: string) => (e instanceof ContextLostError ? 'Export failed — try again' : fallback);

  async function doMp4(): Promise<void> {
    if (busy || pngBusy) return;
    const s = seconds();
    lastSeconds = s;
    await runLong((onP, signal) => exportMp4(p, assets, s, onP, signal), '.mp4', 'Your video', "The video didn't finish. Try a shorter length.");
  }

  async function doGif(): Promise<void> {
    if (busy || pngBusy) return;
    await runLong((onP, signal) => exportGif(p, assets, onP, signal), '.gif', 'Your GIF', "The GIF didn't finish. Try again.");
  }

  /** An export with a progress bar and Cancel. */
  async function runLong(run: (onProgress: (f: number) => void, signal: AbortSignal) => Promise<Blob>, ext: string, what: string, failMsg: string): Promise<void> {
    if (busy || pngBusy) return;
    err.hidden = true;
    clearReady();
    const ac = (busy = new AbortController());
    setBusy(true);
    prog.hidden = false; cancelBtn.hidden = false;
    progBar.value = 0; progText.textContent = '0%';
    let blob: Blob | null = null;
    try {
      blob = await run((f) => { progBar.value = f; progText.textContent = Math.floor(f * 100) + '%'; }, ac.signal);
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') {
        console.error(ext + ' export failed', e);
        showError(e instanceof Error && e.message === 'GIF too long' ? 'This loop is too long for a GIF. Use MP4.' : failText(e, failMsg));
      }
    } finally {
      busy = null;
      setBusy(false);
      prog.hidden = true; cancelBtn.hidden = true;
    }
    if (blob) showReady(blob, safeName(p.name) + ext, what);
  }

  async function doPng(): Promise<void> {
    if (busy || pngBusy) return;
    err.hidden = true;
    clearReady();
    pngBusy = true;
    setBusy(true);
    let blob: Blob | null = null;
    try {
      blob = await exportPng(p, assets, 0, pngCel);
    } catch (e) {
      console.error('png export failed', e);
      showError(failText(e, "The picture didn't render."));
    } finally {
      pngBusy = false;
      setBusy(false);
    }
    if (blob) showReady(blob, safeName(p.name) + '.png', 'Your picture');
  }
}
