/** Name typed by a customer (quote answer, later signatures): shared by browser and server. */

export const NAME_MIN_LETTERS = 2;
export const NAME_MAX = 120;
export const NAME_ERROR = "Inserisci nome e cognome (almeno 2 lettere)";
export const NAME_TOO_LONG = `Nome e cognome: al massimo ${NAME_MAX} caratteri`;

/**
 * Removes control and format characters (\p{C}: zero-width spaces, bidi marks, NUL…), collapses
 * whitespace and trims. What remains is what gets stored.
 */
export function cleanPersonName(raw: string): string {
  return raw.replace(/\p{C}/gu, "").replace(/\s+/gu, " ").trim();
}

/** Italian error message, or null when the cleaned name has at least 2 letters and fits. */
export function personNameError(raw: string): string | null {
  const s = cleanPersonName(raw);
  if ((s.match(/\p{L}/gu)?.length ?? 0) < NAME_MIN_LETTERS) return NAME_ERROR;
  if (s.length > NAME_MAX) return NAME_TOO_LONG;
  return null;
}
