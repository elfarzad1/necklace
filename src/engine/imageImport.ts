/**
 * Mobile-safe image import for the try-on stage.
 *
 * Phone photos are typically 12-48 MP and carry an EXIF orientation flag. Uploading
 * them as-is to WebGL costs hundreds of MB of GPU memory, can exceed MAX_TEXTURE_SIZE,
 * and makes every texImage2D call slow. This normalizes them once at import time:
 * EXIF rotation applied, long edge capped, and returned as a plain canvas.
 */

export const MAX_PORTRAIT_EDGE = 1600;

export interface PortraitSource {
  source: HTMLCanvasElement;
  width: number;
  height: number;
}

export function fitWithin(
  width: number,
  height: number,
  maxEdge: number = MAX_PORTRAIT_EDGE
): { width: number; height: number; scale: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scale,
  };
}

async function decodeBlob(blob: Blob): Promise<{ drawable: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      // 'from-image' applies EXIF orientation so portrait phone shots are not sideways.
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return { drawable: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // fall through to <img> decoding
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { drawable: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function importPortrait(
  input: Blob | string,
  maxEdge: number = MAX_PORTRAIT_EDGE
): Promise<PortraitSource> {
  const blob = typeof input === 'string' ? await (await fetch(input)).blob() : input;
  const decoded = await decodeBlob(blob);
  try {
    if (!decoded.width || !decoded.height) throw new Error('Empty image');
    const size = fitWithin(decoded.width, decoded.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.drawable, 0, 0, size.width, size.height);
    return { source: canvas, width: size.width, height: size.height };
  } finally {
    decoded.close();
  }
}
