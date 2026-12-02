/** Unicode dashes that keyboards and copy-paste produce in place of "-". */
const DASHES = /[‐‑‒–—―−﹘﹣]/g;
/** Fullwidth ASCII block (U+FF01–U+FF5E), mapped back by a fixed offset. */
const FULLWIDTH = /[！-～]/g;

/**
 * NFC, fullwidth → ASCII, unicode dashes → "-", zero-width / format / control characters removed,
 * then trim, uppercase and strip all inner whitespace; dashes and dots are kept.
 */
export function normalizeSerial(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(FULLWIDTH, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(DASHES, "-")
    .replace(/[\p{Cf}\p{Cc}]/gu, (c) => (/\s/.test(c) ? " " : ""))
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

/** True for placeholder serials made only of zeros (e.g. "0000"). */
export function isNoSerial(normalized: string): boolean {
  return /^0+$/.test(normalized);
}
