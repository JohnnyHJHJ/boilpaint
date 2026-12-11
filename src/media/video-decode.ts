import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';

/** Frames are stored as JPEG: video has no transparency, so PNG would only cost space. */
const JPEG_QUALITY = 0.85;

export interface VideoInfo { duration: number; width: number; height: number; rotation: 0 | 90 | 180 | 270 }

const abortError = () => new DOMException('Import cancelled', 'AbortError');

/**
 * Duration and upright display size of a clip. Width and height already have the file's rotation applied (phone
 * clips filmed upright come out portrait), so `rotation` is 0. Falls back to a <video> element if mediabunny can't
 * read the container.
 */
export async function probeVideo(file: Blob): Promise<VideoInfo> {
  try {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new Error('no video track');
      const duration = await track.computeDuration();
      return { duration, width: await track.getDisplayWidth(), height: await track.getDisplayHeight(), rotation: 0 };
    } finally {
      input.dispose();
    }
  } catch (e) {
    console.warn('mediabunny could not read the clip, trying <video>', e);
    return withVideoElement(file, (v) => Promise.resolve({ duration: v.duration, width: v.videoWidth, height: v.videoHeight, rotation: 0 as const }));
  }
}

/**
 * Decodes the frames at `times` (seconds, ascending), scaled to w x h, and hands each over as a JPEG as soon as it is
 * ready. Uses WebCodecs through mediabunny, or seeks a hidden <video> when this device can't decode the track that
 * way. Rejects with an AbortError when `signal` aborts.
 */
export async function decodeFrames(file: Blob, times: number[], w: number, h: number,
  onFrame: (i: number, jpeg: Blob) => void, signal: AbortSignal): Promise<void> {
  const out = new OffscreenCanvas(w, h);
  const g = out.getContext('2d', { alpha: false })!;
  g.imageSmoothingQuality = 'high';
  const emit = async (i: number, src: CanvasImageSource | null) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    if (src) g.drawImage(src, 0, 0, w, h);
    onFrame(i, await out.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY }));
  };

  let input: Input | null = null;
  try {
    input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    if (track && (await track.canDecode())) {
      const sink = new CanvasSink(track, { width: w, height: h, fit: 'fill' });
      let i = 0, last: CanvasImageSource | null = null;
      for await (const frame of sink.canvasesAtTimestamps(times)) {
        if (signal.aborted) throw abortError();
        if (frame) last = frame.canvas; // a time before the first frame repeats the nearest one we have
        await emit(i++, frame ? frame.canvas : last);
      }
      return;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    console.warn('WebCodecs decode failed, seeking a <video> instead', e);
  } finally {
    input?.dispose();
  }

  await withVideoElement(file, async (v) => {
    for (let i = 0; i < times.length; i++) {
      if (signal.aborted) throw abortError();
      await seek(v, times[i]);
      await emit(i, v);
    }
  });
}

async function withVideoElement<T>(file: Blob, run: (v: HTMLVideoElement) => Promise<T>): Promise<T> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  try {
    await timed(new Promise<void>((res, rej) => {
      v.onloadeddata = () => res();
      v.onerror = () => rej(new Error('video did not load'));
    }), LOAD_TIMEOUT_MS, 'video did not load in time');
    return await run(v);
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}

/** Some devices never fire `seeked` (or `loadeddata`) for a clip they can't play: give up instead of hanging. */
const LOAD_TIMEOUT_MS = 20000;
const SEEK_TIMEOUT_MS = 8000;

function timed<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  let timer = 0;
  return Promise.race([p, new Promise<never>((_, rej) => { timer = window.setTimeout(() => rej(new Error(msg)), ms); })])
    .finally(() => clearTimeout(timer));
}

function seek(v: HTMLVideoElement, t: number): Promise<void> {
  return timed(new Promise((res, rej) => {
    v.onseeked = () => res();
    v.onerror = () => rej(new Error('seek failed'));
    v.currentTime = Math.min(t, Math.max(0, v.duration - 0.001));
  }), SEEK_TIMEOUT_MS, 'seek timed out');
}
