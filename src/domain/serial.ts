/** Trim, uppercase, strip all inner whitespace; dashes and dots are kept. */
export function normalizeSerial(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

/** True for placeholder serials made only of zeros (e.g. "0000"). */
export function isNoSerial(normalized: string): boolean {
  return /^0+$/.test(normalized);
}
