import { ANIM_FPS, MAX_ANIM_FRAMES } from '../model/anim';
import { newId } from '../model/project';
import type { AnimFps, Project, VideoLayer } from '../model/types';
import { clampStart, estimateBytes, maxEnd, sampleSize, sampleTimes } from '../model/video-sampling';
import { videoLayerFor } from '../model/video';
import { PLACE_LABELS, type PlaceMode } from '../model/presets';
import { PLACE_MODES } from './import-image';
import { decodeFrames, probeVideo } from '../media/video-decode';
import type { EditorAssets } from './editor';
import { button, modal } from './projects';
import { chips, el } from './tools';

export interface VideoImportResult { layer: Omit<VideoLayer, 'id' | 'kind'>; fps: AnimFps }

const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const mb = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`);

/**
 * The import window: trim the clip, pick the frame rate it is sampled at, then decode. Each frame is stored as a JPEG
 * asset as it arrives (frames of a cancelled import are left unreferenced and cleaned up when the drawing closes).
 * Resolves null when cancelled or when the clip can't be used (after telling the person why).
 */
export async function openVideoImport(file: Blob, p: Project, assets: EditorAssets,
  opts: { defaultFps: AnimFps; hasFrames: boolean; currentFps: AnimFps; say(msg: string): void }): Promise<VideoImportResult | null> {
  let info;
  try { info = await probeVideo(file); } catch (e) { console.error('video probe failed', e); opts.say('That video did not open'); return null; }
  if (!Number.isFinite(info.duration) || info.duration <= 0 || !info.width || !info.height) { opts.say('That video did not open'); return null; }
  if (info.duration < 1 / ANIM_FPS[ANIM_FPS.length - 1]) { opts.say('That clip is too short'); return null; }
  let mode: PlaceMode = 'fit';
  let [w, h] = sampleSize(info.width, info.height, info.rotation, p.width, p.height, mode);
  const duration = info.duration;

  return new Promise((resolve) => {
    let fps: AnimFps = opts.defaultFps;
    let start = 0;
    let end = maxEnd(0, fps, duration);
    let importing: AbortController | null = null;
    let done = false;
    const finish = (r: VideoImportResult | null) => { if (done) return; done = true; close(); resolve(r); };

    const box = el('div', 'bp-vimport');
    box.appendChild(el('h2', 'bp-modal-title', 'Import video'));
    const url = URL.createObjectURL(file);
    const preview = el('video', 'bp-vimport-preview');
    preview.muted = true; preview.playsInline = true; preview.preload = 'auto'; preview.src = url;
    box.appendChild(preview);

    const range = (label: string) => {
      const row = el('label', 'bp-row');
      const r = el('input', 'bp-range');
      r.type = 'range'; r.min = '0'; r.max = String(duration); r.step = 'any';
      const out = el('span', 'bp-row-value');
      row.append(el('span', 'bp-row-label', label), r, out);
      box.appendChild(row);
      return { r, out };
    };
    const s = range('Start'), e = range('End');
    box.appendChild(el('div', 'bp-row-label bp-sub', 'Frame rate'));
    const fpsLabels = Object.fromEntries(ANIM_FPS.map((f) => [String(f), String(f)])) as Record<string, string>;
    box.appendChild(chips(ANIM_FPS.map(String), fpsLabels, String(fps), (v) => { fps = +v as AnimFps; update(); }));
    box.appendChild(el('div', 'bp-row-label bp-sub', 'Size on the canvas'));
    const placeChips = chips<PlaceMode>(PLACE_MODES, PLACE_LABELS, mode, (m) => {
      if (importing) return; // frames already decoding at the old size
      mode = m;
      [w, h] = sampleSize(info.width, info.height, info.rotation, p.width, p.height, mode);
      update();
    });
    box.appendChild(placeChips);
    const summary = el('p', 'bp-vimport-sum');
    const note = el('p', 'bp-note');
    const warn = el('p', 'bp-note bp-warn');
    const bar = el('div', 'bp-progress');
    const fill = el('div', 'bp-progress-fill');
    bar.appendChild(fill);
    bar.hidden = true;
    box.append(summary, note, warn, bar);

    const actions = el('div', 'bp-actions');
    const cancel = button('Cancel', '', () => { if (importing) importing.abort(); else finish(null); });
    const go = button('Import', 'primary', () => void run());
    actions.append(cancel, go);
    box.appendChild(actions);

    const update = () => {
      const limit = maxEnd(start, fps, duration);
      const clamped = end > limit + 1e-6;
      if (clamped) end = limit;
      if (end <= start) end = Math.min(duration, start + 1 / fps);
      s.r.value = String(start); e.r.value = String(end);
      s.out.textContent = fmt(start); e.out.textContent = fmt(end);
      const n = sampleTimes(start, end, fps).length;
      summary.textContent = n ? `→ ${n} frames · about ${mb(estimateBytes(n, w, h))}` : 'Too short for one frame at this frame rate';
      go.disabled = n === 0 || !!importing;
      const limited = limit < duration - 1e-6 && (clamped || end >= limit - 1e-6);
      note.textContent = limited ? `Up to ${MAX_ANIM_FRAMES} frames at this frame rate` : '';
      warn.textContent = opts.hasFrames && fps !== opts.currentFps ? `This drawing's timing will change to ${fps} fps` : '';
      warn.hidden = !warn.textContent;
      note.hidden = !note.textContent;
    };
    s.r.addEventListener('input', () => {
      start = clampStart(+s.r.value, duration, fps);
      if (end <= start) end = start + 1 / fps;
      preview.currentTime = start;
      update();
    });
    e.r.addEventListener('input', () => {
      end = Math.max(+e.r.value, start + 1 / fps);
      preview.currentTime = Math.max(0, Math.min(end, duration) - 0.05);
      update();
    });

    async function run(): Promise<void> {
      const times = sampleTimes(start, end, fps);
      if (!times.length) return;
      importing = new AbortController();
      go.disabled = true;
      s.r.disabled = e.r.disabled = true;
      placeChips.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      bar.hidden = false;
      const ids = new Array<string>(times.length);
      try {
        await decodeFrames(file, times, w, h, (i, jpeg) => {
          const id = newId();
          ids[i] = id;
          assets.putBlob?.(id, jpeg);
          fill.style.width = `${Math.round(((i + 1) / times.length) * 100)}%`;
        }, importing.signal);
        const frames = ids.filter(Boolean);
        if (!frames.length) throw new Error('no frames decoded');
        finish({ layer: videoLayerFor(p, w, h, frames, mode), fps });
      } catch (err) {
        if ((err as Error).name === 'AbortError') { finish(null); return; }
        console.error('video import failed', err);
        opts.say('That video did not open');
        finish(null);
      }
    }

    const close = modal(box, () => !importing, () => {
      URL.revokeObjectURL(url);
      preview.removeAttribute('src');
      if (!done) { done = true; resolve(null); }
    });
    update();
  });
}
