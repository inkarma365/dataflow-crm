/** Unicode dashes that keyboards and copy-paste produce in place of "-". */
const DASHES = /[\u2010\u2011\u2012\u2013\u2014\u2015\u2212\uFE58\uFE63]/g;
/** Fullwidth ASCII block (U+FF01–U+FF5E), mapped back by a fixed offset. */
const FULLWIDTH = /[\uFF01-\uFF5E]/g;

/**
 * NFC, fullwidth → ASCII, unicode dashes → "-", zero-width / format / control characters removed,
 * then trim, uppercase (NFC again) and strip all inner whitespace; dashes and dots are kept.
 */
export function normalizeSerial(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(FULLWIDTH, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(DASHES, "-")
    .replace(/[\p{Cf}\p{Cc}]/gu, (c) => (/\s/.test(c) ? " " : ""))
    .trim()
    .toUpperCase()
    .normalize("NFC") // upper-casing can decompose (U+0390 becomes U+0399 U+0308 U+0301): recompose, so it is idempotent
    .replace(/\s+/g, "");
}

/** True for placeholder serials made only of zeros (e.g. "0000"). */
export function isNoSerial(normalized: string): boolean {
  return /^0+$/.test(normalized);
}
