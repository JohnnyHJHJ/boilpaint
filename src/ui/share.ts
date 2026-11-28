const fileOf = (blob: Blob, filename: string) => new File([blob], filename, { type: blob.type || 'application/octet-stream' });

/** Whether this browser can hand this file to the share sheet (Galaxy Tab Chrome: yes for videos and pictures). */
export function canShareFile(blob: Blob, filename: string): boolean {
  try {
    return !!navigator.canShare?.({ files: [fileOf(blob, filename)] });
  } catch {
    return false;
  }
}

/** Save the file to the device through a download. Throws only if the browser can't start one. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Hand a file to the user: the share sheet where files can be shared (Galaxy Tab), else a download.
 * Resolves true when shared or the download was triggered, false when the share sheet was cancelled.
 * Any other share error (e.g. NotAllowedError) falls back to the download; only a failed download rejects.
 * The share sheet needs a recent tap (transient user activation), so call this straight from a tap handler.
 */
export async function saveOrShare(blob: Blob, filename: string): Promise<boolean> {
  const file = fileOf(blob, filename);
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return true;
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return false; // the sheet was closed on purpose
      console.warn('share failed, downloading instead', e);
    }
  }
  downloadBlob(blob, filename);
  return true;
}
