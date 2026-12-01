const EXACT_OR_CHILD = [
  "/login",
  "/api/auth",
  "/api/healthz",
  "/manifest.webmanifest",
  "/~offline",
];
const PREFIXES = [
  "/s/",
  "/firma/",
  "/api/calendar/",
  "/serwist/",
  "/icons/",
  "/_next/",
];

/** Paths the proxy lets through without a session cookie. */
export function isPublicPath(pathname: string): boolean {
  if (pathname === "/favicon.ico") return true;
  if (EXACT_OR_CHILD.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return true;
  }
  return PREFIXES.some((p) => pathname.startsWith(p));
}
