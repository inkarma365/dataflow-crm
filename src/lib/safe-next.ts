/** Where to go after login (`/login?next=…`). Pure: used by the proxy, requireUser and the login page. */

export const NEXT_PATH_HEADER = "x-crm-path";

const BASE = "http://same.site";

/**
 * A path that stays on this site: one leading "/" (not "//" or "/\": browsers read "\" as "/"),
 * no backslashes or control characters (URL parsers strip them), and resolving to our origin.
 */
function isSameSitePath(p: string): boolean {
  if (!p.startsWith("/") || p.startsWith("//") || p.startsWith("/\\")) return false;
  if (/[\\\u0000-\u001f\u007f]/.test(p)) return false;
  try {
    return new URL(p, BASE).origin === BASE;
  } catch {
    return false;
  }
}

/**
 * Accepts only a same-site path, not the login page itself; anything else → "/".
 * Both the input and the normalized output are checked: dot segments can turn an innocent
 * looking input ("/.//evil.com", "/%2e//evil.com") into the protocol-relative "//evil.com".
 */
export function safeNext(raw: string | null | undefined): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2000) return "/";
  if (!isSameSitePath(raw)) return "/";
  const u = new URL(raw, BASE);
  if (u.pathname === "/login" || u.pathname.startsWith("/login/")) return "/";
  const out = `${u.pathname}${u.search}${u.hash}`;
  return isSameSitePath(out) ? out : "/";
}

/** `/login`, plus `?next=` when the target is not the home page. */
export function loginUrl(next: string | null | undefined): string {
  const target = safeNext(next);
  return target === "/" ? "/login" : `/login?next=${encodeURIComponent(target)}`;
}
