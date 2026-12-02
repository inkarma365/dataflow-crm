import { crc32, inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Channels per color type (0 gray, 2 RGB, 3 palette, 4 gray+alpha, 6 RGBA). */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const MAX_SIDE = 4000;

/**
 * Width and height from the PNG header only (magic + IHDR, the first 24 bytes), without reading or
 * inflating anything else: lets callers refuse oversized images before any decompression.
 */
export function pngDimensions(head: Buffer): { width: number; height: number } | null {
  if (head.length < 24 || !head.subarray(0, 8).equals(SIGNATURE)) return null;
  if (head.readUInt32BE(8) !== 13 || head.toString("latin1", 12, 16) !== "IHDR") return null;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

/**
 * Structural check of a PNG received from a browser (signature pad): signature, chunk lengths and
 * CRCs, IHDR first with sane size, non-interlaced, a PLTE for palette images, IDAT data that
 * inflates to exactly the expected pixel rows, IEND last. A file passing this decodes in the PDF
 * renderer (pdfkit), so a crafted upload cannot break the receipt. `max` bounds the dimensions
 * (checked on IHDR, before inflating). Returns the size, or null.
 */
export function inspectPng(
  buf: Buffer,
  max: { w: number; h: number } = { w: MAX_SIDE, h: MAX_SIDE },
): { width: number; height: number } | null {
  if (buf.length < 8 + 25 + 12 || !buf.subarray(0, 8).equals(SIGNATURE)) return null;
  let off = 8;
  let width = 0;
  let height = 0;
  let bitsPerPixel = 0;
  let palette = false;
  let hasPalette = false;
  let ended = false;
  const idat: Buffer[] = [];
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("latin1", off + 4, off + 8);
    if (len > buf.length - off - 12) return null;
    const data = buf.subarray(off + 8, off + 8 + len);
    if (crc32(buf.subarray(off + 4, off + 8 + len)) !== buf.readUInt32BE(off + 8 + len)) return null;
    if (off === 8 && type !== "IHDR") return null; // IHDR must come first
    off += 12 + len;
    if (type === "IHDR") {
      if (len !== 13 || width) return null;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data[8];
      const colorType = data[9];
      const channels = CHANNELS[colorType];
      if (!channels || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) return null; // compression, filter, no interlace
      if (colorType === 3 ? ![1, 2, 4, 8].includes(depth) : depth !== 8) return null;
      // before any inflate: the pixel buffer is bounded by max.w × max.h
      if (!width || !height || width > max.w || height > max.h) return null;
      bitsPerPixel = channels * depth;
      palette = colorType === 3;
    } else if (type === "PLTE") {
      hasPalette = true;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      ended = true;
      break;
    }
  }
  if (!ended || !width || !idat.length || (palette && !hasPalette)) return null;
  const expected = height * (1 + Math.ceil((width * bitsPerPixel) / 8));
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected + 1 });
  } catch {
    return null;
  }
  if (raw.length !== expected) return null;
  for (let y = 0; y < height; y++) {
    if (raw[y * (expected / height)] > 4) return null; // filter type per row: 0..4
  }
  return { width, height };
}
