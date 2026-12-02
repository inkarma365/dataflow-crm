import { describe, expect, it } from "vitest";
import { answersUnauthorizedJson, isPublicPath, PUBLIC_SIGN_POST_MAX, publicPostTooLarge } from "@/lib/public-paths";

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

describe("publicPostTooLarge (proxy guard for the public sign action)", () => {
  it("refuses POSTs to /firma/* without a size or above the limit", () => {
    expect(publicPostTooLarge("POST", "/firma/abc", null)).toBe(true);
    expect(publicPostTooLarge("POST", "/firma/abc", "abc")).toBe(true);
    expect(publicPostTooLarge("POST", "/firma/abc", String(PUBLIC_SIGN_POST_MAX + 1))).toBe(true);
    expect(publicPostTooLarge("POST", "/firma/abc", String(420 * 1024))).toBe(false);
  });
  it("leaves every other request alone", () => {
    expect(publicPostTooLarge("GET", "/firma/abc", null)).toBe(false);
    expect(publicPostTooLarge("POST", "/pratiche/1", String(8 * 1024 * 1024))).toBe(false);
    // /s/ (quote answer) is capped too since Task 12b M8: see tests/unit/security.test.ts
    expect(publicPostTooLarge("POST", "/s/abc", null)).toBe(true);
  });
});

describe("answersUnauthorizedJson (API calls without a session cookie)", () => {
  it("API mutations get 401 JSON instead of a login redirect", () => {
    expect(answersUnauthorizedJson("POST", "/api/push/subscribe")).toBe(true);
    expect(answersUnauthorizedJson("DELETE", "/api/push/subscribe")).toBe(true);
  });
  it("GETs and pages keep the redirect to /login", () => {
    expect(answersUnauthorizedJson("GET", "/api/files/abc")).toBe(false);
    expect(answersUnauthorizedJson("HEAD", "/api/files/abc")).toBe(false);
    expect(answersUnauthorizedJson("POST", "/pratiche/1")).toBe(false);
    expect(answersUnauthorizedJson("POST", "/apix")).toBe(false);
  });
});
