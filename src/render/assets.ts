/**
 * Decode an image asset (imported picture, fill mask) into an ImageBitmap with fixed, explicit options:
 * premultiplied alpha, no colorspace conversion, no EXIF orientation change. The 'default' values of these
 * options are implementation-defined, so every asset goes through here.
 */
export function decodeBitmap(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob, { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none', imageOrientation: 'none' });
}
