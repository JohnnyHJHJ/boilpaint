/**
 * Hand a file to the user: the share sheet where files can be shared (Galaxy Tab), else a download.
 * Resolves true when shared or the download was triggered, false when the share sheet was cancelled.
 * Any other share error (e.g. NotAllowedError) falls back to the download; only a failed download rejects.
 */
export async function saveOrShare(blob: Blob, filename: string): Promise<boolean> {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return true;
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return false; // the sheet was closed on purpose
      console.warn('share failed, downloading instead', e);
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}
