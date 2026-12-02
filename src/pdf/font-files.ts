import path from "node:path";

/** Inter static TTFs shipped in `assets/fonts` (SIL OFL 1.1, see OFL.txt). No react-pdf import here. */
export const FONT_FILES = { regular: "Inter-Regular.ttf", semibold: "Inter-SemiBold.ttf" } as const;

/**
 * `process.cwd()/assets/fonts`: the project root in dev/tests, `.next/standalone` in production
 * (server.js chdirs there; next.config.ts `outputFileTracingIncludes` copies the files).
 */
export function fontDir(): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "assets", "fonts");
}

export const fontPath = (file: string) => path.join(/*turbopackIgnore: true*/ fontDir(), file);
