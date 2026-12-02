import { FONT_FAMILY } from "./fonts";

/** Millimetres → PDF points (react-pdf's default unit). */
export const mm = (v: number) => (v * 72) / 25.4;

export const INK = "#111111";
export const MUTED = "#555555";
export const FAINT = "#8a8a8a";
export const RULE = "#cfcfcf";
export const SHADE = "#f1f1f1";

export const base = { fontFamily: FONT_FAMILY, color: INK } as const;
export const semibold = { fontWeight: 600 } as const;

/** Inter SemiBold averages ~0.67 em per uppercase letter/digit (measured with fontkit). */
const TOKEN_EM = 0.68;

/**
 * Font size for a serial / identifier in a box `widthPt` wide: the largest size in [minPt, maxPt]
 * at which it fits on one line. Longer still → it wraps (fonts.ts `splitLongWord`).
 */
export function fitFontSize(text: string, widthPt: number, maxPt: number, minPt: number): number {
  return Math.max(minPt, Math.min(maxPt, widthPt / (Math.max(1, text.length) * TOKEN_EM)));
}
