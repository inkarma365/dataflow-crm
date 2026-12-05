import { describe, expect, it } from "vitest";
import { isExposedAuthRoute } from "@/lib/auth-routes";

describe("auth endpoints over HTTP", () => {
  it.each([
    ["POST", "/api/auth/sign-in/email"],
    ["POST", "/api/auth/sign-out"],
    ["GET", "/api/auth/get-session"],
  ])("%s %s is reachable", (method, path) => expect(isExposedAuthRoute(method, path)).toBe(true));

  it.each([
    ["POST", "/api/auth/admin/set-role"],
    ["POST", "/api/auth/admin/remove-user"],
    ["POST", "/api/auth/admin/impersonate-user"],
    ["GET", "/api/auth/admin/list-users"],
    ["POST", "/api/auth/update-user"],
    ["POST", "/api/auth/change-password"],
    ["POST", "/api/auth/sign-up/email"],
    ["GET", "/api/auth/sign-out"],
    ["POST", "/api/auth/sign-in/email/"],
    ["POST", "/api/auth"],
  ])("%s %s is not", (method, path) => expect(isExposedAuthRoute(method, path)).toBe(false));
});
