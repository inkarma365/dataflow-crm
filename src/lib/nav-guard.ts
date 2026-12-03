/**
 * App-wide hook for "unsaved changes" guards. Links are caught by UnsavedGuard itself (click
 * capture); programmatic navigations — the ⌘K palette, "Esci" — call `guardedNavigate`, so an
 * active guard can ask first. One guard at a time (the page that is being edited).
 */
type Guard = (proceed: () => void) => boolean;

let current: Guard | null = null;

/** Installs the guard; returns the uninstaller. `guard` returns true when it intercepted. */
export function setNavGuard(guard: Guard): () => void {
  current = guard;
  return () => {
    if (current === guard) current = null;
  };
}

/** Runs `proceed` now, or once the user confirms leaving the page with unsaved changes. */
export function guardedNavigate(proceed: () => void): void {
  if (current?.(proceed)) return;
  proceed();
}

/** Key on history.state of the extra entry that catches Back (see UnsavedGuard). */
export const HISTORY_SENTINEL = "__unsavedGuard";
