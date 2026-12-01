import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

const PUBLIC_PREFIXES = [
  "/login",
  "/api/auth",
  "/api/healthz",
  "/s/",
  "/firma/",
  "/api/calendar/",
  "/serwist/",
  "/manifest.webmanifest",
  "/~offline",
  "/icons/",
  "/favicon.ico",
  "/_next/",
];

// Optimistic check only: real authorisation is requireUser()/requireAdmin().
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p))) {
    return NextResponse.next();
  }
  if (!getSessionCookie(request)) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Skip static assets (anything with a file extension) and Next internals.
  matcher: ["/((?!_next/static|_next/image|.*\.[a-zA-Z0-9]+$).*)"],
};
