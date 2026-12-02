import { describe, expect, it } from "vitest";
import { staleQuoteBody } from "@/components/public/quote-messages";

describe("stale quote banner", () => {
  it("names the new amount when known", () => {
    expect(staleQuoteBody("1.250,50 €", true)).toBe(
      "Il nuovo importo è 1.250,50 €. Leggi il preventivo aggiornato qui sopra prima di rispondere.",
    );
    expect(staleQuoteBody("90,00 €", false)).toMatch(/^Il nuovo importo è 90,00 €\. Non è più in attesa/);
  });
  it("never reads 'Il nuovo importo è .' without an amount", () => {
    for (const canRespond of [true, false]) {
      const body = staleQuoteBody("", canRespond);
      expect(body).not.toMatch(/importo è\s*\./);
      expect(body).not.toMatch(/importo è/);
    }
    expect(staleQuoteBody("", true)).toBe("Leggi il preventivo aggiornato qui sopra prima di rispondere.");
  });
});
