import { describe, expect, it } from "vitest";
import { normalizeSerial, isNoSerial } from "@/domain/serial";
import { formatJobCode, formatDeviceCode } from "@/domain/codes";
import { DEVICE_TYPES, WORKSPACES, symptomsFor } from "@/domain/catalog";
import { suggestedNext, isTerminal, STATUSES } from "@/domain/status";
import { toWhatsAppNumber, buildWhatsAppUrl } from "@/domain/phone";
import { renderTemplate } from "@/domain/templates";
import { encryptSecret, decryptSecret } from "@/domain/crypto";

const KEY = Buffer.alloc(32, 7).toString("base64");

describe("serial", () => {
  it("normalizes", () => expect(normalizeSerial("  wd-wx41 a123 ")).toBe("WD-WX41A123"));
  it.each([
    ["zero-width space", "WD\u200BWX41", "WDWX41"],
    ["zero-width joiner / BOM / word joiner", "\uFEFFWD\u200DWX\u206041", "WDWX41"],
    ["bidi marks", "\u200EWD-WX41\u200F", "WD-WX41"],
    ["hyphen U+2010", "WD\u2010WX41", "WD-WX41"],
    ["non-breaking hyphen U+2011", "WD\u2011WX41", "WD-WX41"],
    ["figure dash U+2012", "WD\u2012WX41", "WD-WX41"],
    ["en dash", "WD\u2013WX41", "WD-WX41"],
    ["em dash", "WD\u2014WX41", "WD-WX41"],
    ["minus sign", "WD\u2212WX41", "WD-WX41"],
    ["fullwidth letters and digits", "\uFF57\uFF44\uFF0D\uFF37\uFF38\uFF14\uFF11", "WD-WX41"],
    ["ideographic and no-break spaces", "WD\u3000WX\u00A041", "WDWX41"],
    ["NFD to NFC", "Se\u0301RIE1", "S\u00C9RIE1"],
  ])("%s", (_label, raw, out) => expect(normalizeSerial(raw)).toBe(out));
  it("is idempotent, also when upper-casing leaves a decomposed sequence (ΐ)", () => {
    for (const raw of ["\u0390-x", "\u03901", "wd\u2013\u0390", "\uFF57\uFF44\u200Bab"]) {
      const once = normalizeSerial(raw);
      expect(normalizeSerial(once)).toBe(once);
      expect(once).toBe(once.normalize("NFC"));
    }
    expect(normalizeSerial("\u0390")).toBe("\u03AA\u0301");
  });
  it("fullwidth zeros still mean no serial", () => expect(isNoSerial(normalizeSerial("\uFF10\uFF10\uFF10\uFF10"))).toBe(true));
  it("detects no-serial", () => {
    expect(isNoSerial("0000")).toBe(true);
    expect(isNoSerial("000")).toBe(true);
    expect(isNoSerial("0A00")).toBe(false);
  });
});

describe("codes", () => {
  it("formats", () => {
    expect(formatJobCode("rd", 2026, 1)).toBe("RD-2026-0001");
    expect(formatJobCode("re", 2026, 12345)).toBe("RE-2026-12345");
    expect(formatDeviceCode(123)).toBe("DF-000123");
  });
});

describe("catalog", () => {
  it("has workspaces", () => expect(WORKSPACES.rd.prefix).toBe("RD"));
  it("each device type has >=4 symptoms", () => {
    for (const list of Object.values(DEVICE_TYPES))
      for (const t of list) expect(symptomsFor(t.key).length).toBeGreaterThanOrEqual(4);
    expect(symptomsFor("zzz")).toEqual([]);
  });
});

describe("status", () => {
  it("suggests next", () => {
    expect(suggestedNext("rifiutato")).toBe("pronto");
    expect(suggestedNext("riconsegnato")).toBeNull();
    expect(suggestedNext("preso_in_carico")).toBe("in_diagnosi");
  });
  it("terminal", () => {
    expect(isTerminal("annullato")).toBe(true);
    expect(isTerminal("pronto")).toBe(false);
    expect(STATUSES).toHaveLength(9);
  });
});

describe("phone", () => {
  it.each([
    ["347 123 4567", "393471234567"],
    ["+39 347-123.4567", "393471234567"],
    ["0039 3471234567", "393471234567"],
    ["0532 123456", "390532123456"],
    ["+41 79 123 45 67", "41791234567"],
    ["12", null],
    [null, null],
    ["abc", null],
    // already carrying 39 without "+": 39 + 9/10-digit national number (11-12 digits in all)
    ["39 347 123 4567", "393471234567"],
    ["393471234567", "393471234567"],
    ["39 347 123456", "39347123456"],
    ["39 0532 123456", "390532123456"],
    // 10-digit mobiles that merely start with 393 are national numbers, not prefixed
    ["3931234567", "393931234567"],
    ["393 123 4567", "393931234567"],
    // international forms, landline keeps its leading 0
    ["0039 0532 123456", "390532123456"],
    ["0039-347-123-4567", "393471234567"],
    ["+39 0532 123456", "390532123456"],
    ["+390532123456", "390532123456"],
    ["02 1234 5678", "390212345678"],
    ["06 123456", "3906123456"],
    // extension text is dropped, not appended
    ["0532 123456 int. 12", "390532123456"],
    ["0532 123456 interno 12", "390532123456"],
    ["0532/123456 Int 3", "390532123456"],
    ["+39 02 1234567 ext. 204", "39021234567"],
    ["int. 12", null],
    // fix round 1: a bare 39 followed by the landline's 0 is already prefixed, whatever the length
    ["39 06 12345", "390612345"],
    ["39 02 123456", "3902123456"], // first group exactly "39": a country code
    ["39-02-123456", "3902123456"],
    ["3902123456", "393902123456"], // 10 digits, no grouping: ambiguous, read as a 390 mobile
    ["39 0532 12345678", "39053212345678"],
    ["390612345", "390612345"],
    // ...but a 10-digit 390… is a national mobile (390 is a mobile prefix): it gets 39
    ["390 123 4567", "393901234567"],
    ["391 234 5678", "393912345678"],
    ["3912345678", "393912345678"],
    // more extension spellings
    ["0532 123456 x12", "390532123456"],
    ["0532 123456x12", "390532123456"],
    ["0532 123456 #12", "390532123456"],
    ["0532 123456 ext 12", "390532123456"],
    ["0532 123456 EXT. 12", "390532123456"],
  ])("%s", (raw, out) => expect(toWhatsAppNumber(raw)).toBe(out));
  it("buildWhatsAppUrl returns null for invalid input", () => {
    expect(buildWhatsAppUrl("12", "x")).toBeNull();
    expect(buildWhatsAppUrl(null, "x")).toBeNull();
    expect(buildWhatsAppUrl("interno 12", "x")).toBeNull();
    expect(buildWhatsAppUrl("39 347 123 4567", "x")).toBe("https://wa.me/393471234567?text=x");
  });
  it("builds url", () =>
    expect(buildWhatsAppUrl("3471234567", "Ciao è pronto")).toBe(
      "https://wa.me/393471234567?text=Ciao%20%C3%A8%20pronto",
    ));
});

describe("templates", () => {
  it("renders", () =>
    expect(renderTemplate("Ciao {{cliente}} {{x}}", { cliente: "Anna" })).toBe("Ciao Anna "));
});

describe("crypto", () => {
  it("roundtrips", () => expect(decryptSecret(encryptSecret("pässword", KEY), KEY)).toBe("pässword"));
  it("random iv", () => expect(encryptSecret("a", KEY)).not.toBe(encryptSecret("a", KEY)));
  it("tamper throws", () => {
    const t = encryptSecret("segreto", KEY).split(".");
    t[3] = (t[3][0] === "A" ? "B" : "A") + t[3].slice(1);
    expect(() => decryptSecret(t.join("."), KEY)).toThrow();
  });
  it("rejects malformed/unknown/bad key", () => {
    expect(() => decryptSecret("v2.a.b.c", KEY)).toThrow();
    expect(() => decryptSecret("junk", KEY)).toThrow();
    expect(() => encryptSecret("a", "AAAA")).toThrow(/32/);
  });
});
