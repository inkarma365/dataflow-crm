import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/lib/public-paths";

describe("isPublicPath", () => {
  it.each([
    "/login",
    "/api/auth/sign-in/email",
    "/api/auth",
    "/api/healthz",
    "/s/abc",
    "/firma/abc",
    "/api/calendar/tok.ics",
    "/serwist/sw.js",
    "/manifest.webmanifest",
    "/~offline",
    "/icons/a.png",
    "/favicon.ico",
  ])("%s is public", (p) => expect(isPublicPath(p)).toBe(true));

  it.each(["/", "/loginx", "/login-x", "/api/authx", "/api/healthzz", "/clienti", "/pratiche/1", "/s", "/impostazioni"])(
    "%s is protected",
    (p) => expect(isPublicPath(p)).toBe(false),
  );
});
