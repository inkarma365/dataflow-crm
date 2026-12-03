/** Browser-side photo resize (no server image library: global constraint, no native deps). */

export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_QUALITY = 0.8;
/** Grid thumbnail: ~3x the 95-130 px cell, so it stays sharp on 3x phone screens. */
export const THUMB_MAX_SIDE = 360;
export const THUMB_QUALITY = 0.7;

/** Target size keeping the aspect ratio, long side at most `max` (never upscales). */
export function fitWithin(w: number, h: number, max: number = PHOTO_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close(): void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // fall through to <img> (older Safari rejects the options bag or some formats)
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

const toBlob = (c: HTMLCanvasElement, type: string, q: number) =>
  new Promise<Blob | null>((resolve) => c.toBlob(resolve, type, q));

/**
 * Resizes to `max` px on the long side (default 1600) and encodes as WebP (quality 0.8); browsers
 * that cannot encode WebP (Safari returns PNG) get JPEG instead. Throws if the image can't be decoded.
 */
export async function resizePhoto(file: Blob, max: number = PHOTO_MAX_SIDE, quality: number = PHOTO_QUALITY): Promise<Blob> {
  const img = await decode(file);
  try {
    const { width, height } = fitWithin(img.width, img.height, max);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas 2d non disponibile");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img.source, 0, 0, width, height);
    const webp = await toBlob(canvas, "image/webp", quality);
    if (webp && webp.type === "image/webp") return webp;
    const jpeg = await toBlob(canvas, "image/jpeg", quality);
    if (!jpeg) throw new Error("codifica non riuscita");
    return jpeg;
  } finally {
    img.close();
  }
}

/** The small copy shown in the photo grid (same encoder, so the same mime as the photo). */
export function photoThumbnail(photo: Blob): Promise<Blob> {
  return resizePhoto(photo, THUMB_MAX_SIDE, THUMB_QUALITY);
}
