export { cn } from "cn";

/**
 * Grows a small control's tap area to 44 px below md (global constraint: touch
 * targets >= 44 px) without changing its look; denser from md up.
 */
export const HIT_44 =
  "relative after:absolute after:top-1/2 after:left-1/2 after:h-11 after:w-[max(100%,2.75rem)] after:-translate-1/2 after:content-[''] md:after:hidden";
