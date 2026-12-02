import { readFileSync } from "node:fs";
import * as fontkit from "fontkit";
import { FONT_FILES, fontPath } from "./font-files";

export const MISSING_GLYPH = "?";

let covered: Set<number> | null = null;

/** Code points that both Inter weights can draw (read once from the TTF cmaps). */
function coverage(): Set<number> {
  if (covered) return covered;
  const sets = Object.values(FONT_FILES).map((f) => {
    const font = fontkit.create(readFileSync(/*turbopackIgnore: true*/ fontPath(f))) as fontkit.Font;
    return new Set(font.characterSet);
  });
  covered = new Set([...sets[0]].filter((cp) => sets.every((s) => s.has(cp))));
  return covered;
}

const segmenter = new Intl.Segmenter("it", { granularity: "grapheme" });

/**
 * Replaces every grapheme the PDF font cannot draw (emoji, CJK, Arabic…) with a visible "?",
 * instead of letting react-pdf drop it silently or overprint. Whitespace is kept as is.
 */
export function printable(text: string): string;
export function printable(text: string | null): string | null;
export function printable(text: string | null): string | null {
  if (text == null) return null;
  const ok = coverage();
  let out = "";
  for (const { segment } of segmenter.segment(text)) {
    if (/^\s+$/u.test(segment) || [...segment].every((ch) => ok.has(ch.codePointAt(0)!))) out += segment;
    else out += MISSING_GLYPH;
  }
  return out;
}
