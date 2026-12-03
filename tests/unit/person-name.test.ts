import { describe, expect, it } from "vitest";
import { cleanPersonName, displayPersonName, NAME_ERROR, personNameError } from "@/domain/person-name";

describe("cleanPersonName", () => {
  it.each([
    ["Mario\nRossi", "Mario Rossi"],
    ["Mario\r\nRossi", "Mario Rossi"],
    ["Mario\tRossi", "Mario Rossi"],
    ["  Mario \u200B Rossi\u0000 ", "Mario Rossi"],
    ["Ma\u200Brio", "Mario"],
  ])("%j → %j", (raw, out) => expect(cleanPersonName(raw)).toBe(out));
});

describe("personNameError", () => {
  it("accepts a real name split by a newline", () => expect(personNameError("Mario\nRossi")).toBeNull());
  it.each([
    ["Hangul filler U+3164", "\u3164\u3164"],
    ["Hangul choseong filler U+115F", "\u115F\u115F"],
    ["Hangul jungseong filler U+1160", "\u1160\u1160"],
    ["halfwidth Hangul filler U+FFA0", "\uFFA0\uFFA0"],
    ["one letter padded with fillers", "A\u3164\u3164"],
  ])("rejects %s", (_label, raw) => expect(personNameError(raw)).toBe(NAME_ERROR));
  it("still accepts real Hangul names", () => expect(personNameError("김민수")).toBeNull());
});

describe("displayPersonName", () => {
  it("keeps one line and treats Hangul fillers as spaces", () => {
    expect(displayPersonName("Mario\n\tRossi")).toBe("Mario Rossi");
    expect(displayPersonName("\u3164Mario\u3164Rossi\u200B")).toBe("Mario Rossi");
  });
});
