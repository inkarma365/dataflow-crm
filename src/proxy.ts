import { getSessionCookie } from "better-auth/cookies";
import { answersUnauthorizedJson, isPublicPath, publicPostTooLarge } from "@/lib/public-paths";
import { loginUrl, NEXT_PATH_HEADER } from "@/lib/safe-next";
import { type NextRequest, NextResponse } from "next/server";

// Optimistic check only: real authorisation is requireUser()/requireAdmin().
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // unauthenticated sign action: refuse oversized bodies before they are read
  if (publicPostTooLarge(request.method, pathname, request.headers.get("content-length"))) {
    return new NextResponse("Richiesta troppo grande", { status: 413 });
  }
  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }
  // a QR label or a deep link while logged out comes back here after login
  if (!getSessionCookie(request)) {
    if (answersUnauthorizedJson(request.method, pathname)) {
      return NextResponse.json({ error: "Non autenticato" }, { status: 401 });
    }
    return NextResponse.redirect(new URL(loginUrl(pathname + search), request.url));
  }
  // lets requireUser() build the same `next` when the cookie exists but the session is gone
  const headers = new Headers(request.headers);
  headers.set(NEXT_PATH_HEADER, pathname + search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Skip static assets (anything with a file extension) and Next internals.
  matcher: ["/((?!_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)"],
};
