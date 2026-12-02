import { describe, expect, it } from "vitest";
import { loginUrl, safeNext } from "@/lib/safe-next";

describe("safeNext", () => {
  it.each([
    ["/pratiche/abc", "/pratiche/abc"],
    ["/w/rd?stato=pronto&urgenza=emergenza", "/w/rd?stato=pronto&urgenza=emergenza"],
    ["/clienti/x#pratiche", "/clienti/x#pratiche"],
    ["/", "/"],
  ])("keeps same-site path %s", (raw, out) => expect(safeNext(raw)).toBe(out));

  it.each([
    null,
    undefined,
    "",
    "pratiche/abc",
    "//evil.com",
    "//evil.com/pratiche",
    "/\\evil.com",
    "/\\/evil.com",
    "\\\\evil.com",
    "https://evil.com",
    "javascript:alert(1)",
    "http:/evil.com",
    "/\t/evil.com",
    "/%0a/x\n",
    "/login",
    "/login?next=/x",
    `/${"a".repeat(2100)}`,
  ])("rejects %j → /", (raw) => expect(safeNext(raw as string)).toBe("/"));

  it("loginUrl adds next only for a real target", () => {
    expect(loginUrl("/")).toBe("/login");
    expect(loginUrl(null)).toBe("/login");
    expect(loginUrl("//evil.com")).toBe("/login");
    expect(loginUrl("/pratiche/abc?stampa=1")).toBe("/login?next=%2Fpratiche%2Fabc%3Fstampa%3D1");
  });
});
