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

/**
 * True for API mutations (fetch POST/PUT/PATCH/DELETE under /api/) without a session cookie: the
 * proxy answers 401 JSON, since a redirect to the login page means nothing to a fetch call.
 * GETs (file links, PDFs opened in a tab) keep the redirect to /login.
 */
export function answersUnauthorizedJson(method: string, pathname: string): boolean {
  return pathname.startsWith("/api/") && method !== "GET" && method !== "HEAD";
}

/**
 * Largest POST accepted on the public signature page. The only POST there is the sign action: a
 * PNG data URL of at most ~410 KB plus token and name. Next has no per-action body limit (the
 * global serverActions.bodySizeLimit is 9 MB for scan uploads), so the proxy refuses bigger or
 * unsized bodies before Next buffers them.
 */
export const PUBLIC_SIGN_POST_MAX = 512 * 1024;

/** True when a POST to /firma/* must be refused with 413 (no Content-Length, or too large). */
export function publicPostTooLarge(method: string, pathname: string, contentLength: string | null): boolean {
  if (method !== "POST" || !pathname.startsWith("/firma/")) return false;
  if (contentLength === null || !/^\d+$/.test(contentLength)) return true;
  return Number(contentLength) > PUBLIC_SIGN_POST_MAX;
}
