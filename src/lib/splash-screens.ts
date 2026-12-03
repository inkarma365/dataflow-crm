/**
 * iOS launch screens (apple-touch-startup-image) for the installed app: every iPhone screen size
 * from the SE to the 16 Pro Max (iPhone 13 onwards, plus the SE and the X/11 Pro size), plus the
 * 10.9" iPad, light and dark. A size without its image opens on a plain background. Rendered by scripts/render-icons.mjs into public/splash/
 * (not precached: iOS fetches them once, when the app is added to the Home screen).
 * Without them the iOS PWA opens on a blank white screen.
 */
export type SplashDevice = { name: string; width: number; height: number; ratio: number };

/** CSS size in portrait, device pixel ratio. */
export const SPLASH_DEVICES: SplashDevice[] = [
  { name: "iphone-440x956", width: 440, height: 956, ratio: 3 }, // 16 Pro Max
  { name: "iphone-430x932", width: 430, height: 932, ratio: 3 }, // 14 Pro Max, 15 Pro Max, 15/16 Plus
  { name: "iphone-428x926", width: 428, height: 926, ratio: 3 }, // 12/13 Pro Max, 14 Plus
  { name: "iphone-402x874", width: 402, height: 874, ratio: 3 }, // 16 Pro
  { name: "iphone-393x852", width: 393, height: 852, ratio: 3 }, // 14 Pro, 15, 15 Pro, 16
  { name: "iphone-390x844", width: 390, height: 844, ratio: 3 }, // 12, 13, 13 Pro, 14, 16e
  { name: "iphone-375x812", width: 375, height: 812, ratio: 3 }, // 12/13 mini, X, XS, 11 Pro
  { name: "iphone-375x667", width: 375, height: 667, ratio: 2 }, // SE (2nd/3rd gen), 8
  { name: "ipad-820x1180", width: 820, height: 1180, ratio: 2 }, // iPad Air 10.9", iPad 10th gen
];

export const SPLASH_SCHEMES = ["light", "dark"] as const;
export type SplashScheme = (typeof SPLASH_SCHEMES)[number];

export function splashFile(d: SplashDevice, scheme: SplashScheme): string {
  return `${d.name}-${scheme}.png`;
}

/** `metadata.appleWebApp.startupImage` entries (one per device and color scheme). */
export function splashStartupImages(): { url: string; media: string }[] {
  return SPLASH_DEVICES.flatMap((d) =>
    SPLASH_SCHEMES.map((scheme) => ({
      url: `/splash/${splashFile(d, scheme)}`,
      media:
        `screen and (device-width: ${d.width}px) and (device-height: ${d.height}px) and ` +
        `(-webkit-device-pixel-ratio: ${d.ratio}) and (orientation: portrait) and (prefers-color-scheme: ${scheme})`,
    })),
  );
}
