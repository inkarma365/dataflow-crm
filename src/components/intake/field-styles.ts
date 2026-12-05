import type { CSSProperties } from "react";

/**
 * Masks a plain text input (no type=password, so no password-manager capture), in the intake and in
 * "Modifica pratica". Inline on purpose: the CSS pipeline drops the non-standard
 * `-webkit-text-security`. Fallback where it's unsupported (and before hydration): glyphs blurred
 * into an unreadable smudge.
 */
export function maskStyle(hydrated = true): CSSProperties {
  const supported = hydrated && typeof CSS !== "undefined" && CSS.supports("-webkit-text-security", "disc");
  return supported
    ? ({ WebkitTextSecurity: "disc" } as CSSProperties)
    : { color: "transparent", caretColor: "var(--foreground)", textShadow: "0 0 0.55em var(--foreground)" };
}

/** Colour of the selected urgency chip (intake and "Modifica pratica"). */
export const URGENCY_ON: Record<string, string> = {
  standard: "data-[state=on]:bg-muted",
  priorita: "data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-800 dark:data-[state=on]:text-amber-300",
  emergenza: "data-[state=on]:bg-destructive/15 data-[state=on]:text-destructive",
};
