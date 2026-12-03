/**
 * App icon badge (Badging API: installed PWA on Chromium desktop/Android, iOS 16.4+ home-screen
 * apps). `setBadge(0)` clears it. A no-op where unsupported; never throws.
 * The service worker sets the same badge from the push payload's `badge` field.
 */
export async function setBadge(n: number): Promise<void> {
  if (typeof navigator === "undefined") return;
  const nav = navigator as Navigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (n > 0) await nav.setAppBadge?.(Math.floor(n));
    else await nav.clearAppBadge?.();
  } catch {
    // permission not granted / not installed: ignore
  }
}
