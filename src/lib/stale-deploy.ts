/**
 * Version skew after a deploy (pure, unit tested). A page loaded before the deploy keeps running
 * the old build: its server action ids and lazily loaded chunks no longer exist on the server.
 * The only fix is a reload, so these errors get the "App aggiornata · Ricarica" treatment instead
 * of a generic crash screen.
 */

const STALE_MESSAGES = [
  /Server Action ".*" was not found on the server/i, // Next UnrecognizedActionError
  /failed-to-find-server-action/i,
  /Loading chunk [\w/.-]+ failed/i,
  /Failed to load chunk/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i, // Safari
];

const STALE_NAMES = new Set(["UnrecognizedActionError", "ChunkLoadError"]);

export function isStaleDeploymentError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (typeof name === "string" && STALE_NAMES.has(name)) return true;
  return typeof message === "string" && STALE_MESSAGES.some((re) => re.test(message));
}

/** Minimum gap between two service worker update checks triggered by the page becoming visible. */
export const UPDATE_CHECK_MIN_GAP_MS = 60_000;
/** Periodic update check for pages left open all day (installed app on the bench). */
export const UPDATE_CHECK_INTERVAL_MS = 30 * 60_000;

export function shouldCheckForUpdate(lastCheck: number, now: number): boolean {
  return now - lastCheck >= UPDATE_CHECK_MIN_GAP_MS;
}
