import { getSessionCookie } from "better-auth/cookies";
import { isPublicPath, publicPostTooLarge } from "@/lib/public-paths";
import { loginUrl, NEXT_PATH_HEADER } from "@/lib/safe-next";
import { type NextRequest, NextResponse } from "next/server";

// Optimistic check only: real authorisation is requireUser()/requireAdmin().
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // static files (public/, icons) are served as before; any other method still goes through the checks
  if ((request.method === "GET" || request.method === "HEAD") && STATIC_FILE.test(pathname)) {
    return NextResponse.next();
  }
  // unauthenticated public actions: refuse oversized bodies before they are read
  if (publicPostTooLarge(request.method, pathname, request.headers.get("content-length"))) {
    return new NextResponse("Richiesta troppo grande", { status: 413 });
  }
  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }
  // a QR label or a deep link while logged out comes back here after login
  if (!getSessionCookie(request)) {
    return NextResponse.redirect(new URL(loginUrl(pathname + search), request.url));
  }
  // lets requireUser() build the same `next` when the cookie exists but the session is gone
  const headers = new Headers(request.headers);
  headers.set(NEXT_PATH_HEADER, pathname + search);
  return NextResponse.next({ request: { headers } });
}

/** A path ending in a file extension (public/ assets). */
const STATIC_FILE = /\.[a-zA-Z0-9]+$/;

export const config = {
  // Skip only Next internals. Paths with a file extension are matched too, so a POST to
  // `/firma/x.png` (which reaches the /firma/[token] action) cannot bypass the body cap or the
  // session check; GET/HEAD for static files return early above.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
