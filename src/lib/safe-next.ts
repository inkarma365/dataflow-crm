/** Where to go after login (`/login?next=…`). Pure: used by the proxy, requireUser and the login page. */

export const NEXT_PATH_HEADER = "x-crm-path";

/**
 * Accepts only a same-site path: starts with a single "/" (not "//" or "/\"), no scheme,
 * no backslashes or control characters, not the login page itself. Anything else → "/".
 */
export function safeNext(raw: string | null | undefined): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2000) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  // "\" is turned into "/" by browsers ("/\evil.com" == "//evil.com"); control chars are stripped by URL parsers
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return "/";
  try {
    const u = new URL(raw, "http://same.site");
    if (u.origin !== "http://same.site") return "/";
    if (u.pathname === "/login" || u.pathname.startsWith("/login/")) return "/";
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return "/";
  }
}

/** `/login`, plus `?next=` when the target is not the home page. */
export function loginUrl(next: string | null | undefined): string {
  const target = safeNext(next);
  return target === "/" ? "/login" : `/login?next=${encodeURIComponent(target)}`;
}
