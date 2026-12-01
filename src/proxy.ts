import { getSessionCookie } from "better-auth/cookies";
import { isPublicPath } from "@/lib/public-paths";
import { type NextRequest, NextResponse } from "next/server";

// Optimistic check only: real authorisation is requireUser()/requireAdmin().
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }
  if (!getSessionCookie(request)) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Skip static assets (anything with a file extension) and Next internals.
  matcher: ["/((?!_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)"],
};
