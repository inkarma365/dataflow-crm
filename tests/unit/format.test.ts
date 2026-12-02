import { describe, expect, it } from "vitest";
import { formatEuro } from "@/lib/format";

// Intl puts a narrow/normal no-break space before "€": compare on plain spaces.
const euro = (cents: number) => formatEuro(cents).replace(/[\u00A0\u202F]/g, " ");

describe("formatEuro (Node ICU)", () => {
  it.each([
    [0, "0,00 €"],
    [5, "0,05 €"],
    [99_950, "999,50 €"],
    [125_050, "1.250,50 €"],
    [999_999, "9.999,99 €"],
    [1_000_000, "10.000,00 €"],
    [123_456_789, "1.234.567,89 €"],
    [-125_050, "-1.250,50 €"],
  ])("%i cents → %s", (cents, out) => expect(euro(cents)).toBe(out));
});
