import path from "node:path";
import { Font } from "@react-pdf/renderer";

/**
 * Inter (SIL OFL 1.1, rsms/inter v4.1 static TTFs; license in assets/fonts/OFL.txt), embedded in
 * the PDFs so accented Italian letters and "€" print the same everywhere.
 *
 * Loaded by absolute path from `process.cwd()`: the project root in dev/tests, `.next/standalone`
 * in production (server.js chdirs there). `next.config.ts` → `outputFileTracingIncludes` copies
 * `assets/fonts/**` into the standalone output for the routes that render PDFs.
 */
export const FONT_FAMILY = "Inter";

export function fontDir(): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "assets", "fonts");
}

export const LONG_WORD = 22;

/**
 * No automatic hyphenation (react-pdf's default rules are English and would print "-" inside
 * codes). Only runs of LONG_WORD+ characters with no space (long serials, emails, URLs) get break
 * points every 4 characters, with `hyphen: null` so no hyphen is drawn: they wrap instead of
 * overflowing their box.
 */
export function splitLongWord(word: string): (string | { string: string; hyphen: null })[] {
  if (word.length < LONG_WORD) return [word];
  return (word.match(/[\s\S]{1,4}/gu) ?? [word]).map((string) => ({ string, hyphen: null }));
}

/** Idempotent: checks react-pdf's own font store (one per loaded copy of the library). */
export function registerFonts(): void {
  if (Font.getRegisteredFontFamilies().includes(FONT_FAMILY)) return;
  const dir = fontDir();
  Font.register({
    family: FONT_FAMILY,
    fonts: [
      { src: path.join(/*turbopackIgnore: true*/ dir, "Inter-Regular.ttf"), fontWeight: 400 },
      { src: path.join(/*turbopackIgnore: true*/ dir, "Inter-SemiBold.ttf"), fontWeight: 600 },
    ],
  });
  Font.registerHyphenationCallback(splitLongWord);
}
