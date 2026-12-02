/**
 * Signature pad → PNG for upload. The canvas is sized in device pixels (up to 3× on phones), so the
 * raw export can be large and mostly empty: the inked area is trimmed (with a small margin) and
 * scaled down to fit EXPORT_MAX. A real signature then weighs a few KB, far below the 300 KB limit
 * enforced by the server. The geometry is pure (unit-tested); `exportSignaturePng` runs in the browser.
 */

/** Largest exported image, in pixels (≈ 3:1, like the signature box on the receipt). */
export const EXPORT_MAX = { w: 900, h: 300 } as const;
/** Margin kept around the ink, in canvas pixels. */
export const EXPORT_PAD = 16;
/** Client-side ceiling, safely under the server's 300 KB. */
const CLIENT_MAX_BYTES = 200 * 1024;

export type Box = { x: number; y: number; w: number; h: number };

/** Smallest rectangle containing every pixel with alpha > 0, or null when the canvas is blank. */
export function inkBounds(rgba: ArrayLike<number>, width: number, height: number): Box | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (rgba[row + x * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Source rectangle (ink + padding, clamped to the canvas) and destination size (scaled down to fit
 * `max`, never up).
 */
export function exportBox(
  ink: Box,
  canvasW: number,
  canvasH: number,
  max: { w: number; h: number } = EXPORT_MAX,
  pad = EXPORT_PAD,
): { sx: number; sy: number; sw: number; sh: number; dw: number; dh: number } {
  const sx = Math.max(0, ink.x - pad);
  const sy = Math.max(0, ink.y - pad);
  const sw = Math.min(canvasW, ink.x + ink.w + pad) - sx;
  const sh = Math.min(canvasH, ink.y + ink.h + pad) - sy;
  const scale = Math.min(1, max.w / sw, max.h / sh);
  return { sx, sy, sw, sh, dw: Math.max(1, Math.round(sw * scale)), dh: Math.max(1, Math.round(sh * scale)) };
}

/** Decoded size of a base64 data URL. */
export function dataUrlBytes(dataUrl: string): number {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
}

/** Browser only: trimmed, scaled PNG data URL of the canvas, or null when nothing is drawn. */
export function exportSignaturePng(canvas: HTMLCanvasElement): string | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const ink = inkBounds(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  if (!ink) return null;
  let max: { w: number; h: number } = EXPORT_MAX;
  for (;;) {
    const b = exportBox(ink, canvas.width, canvas.height, max);
    const out = document.createElement("canvas");
    out.width = b.dw;
    out.height = b.dh;
    const octx = out.getContext("2d")!;
    octx.imageSmoothingQuality = "high";
    octx.drawImage(canvas, b.sx, b.sy, b.sw, b.sh, 0, 0, b.dw, b.dh);
    const url = out.toDataURL("image/png");
    // never reached with real signatures; a guard against pathological scribbles
    if (dataUrlBytes(url) <= CLIENT_MAX_BYTES || max.w < 200) return url;
    max = { w: Math.round(max.w * 0.7), h: Math.round(max.h * 0.7) };
  }
}
