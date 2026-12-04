import { describe, expect, it } from "vitest";
import { MAX_PARCELS, parcelIssue, parcelLine, parcelsForQuote, parcelsSummary, presetOfParcel } from "@/domain/parcel-presets";
import { deliveryText, pricingLine, serviceSpokenName } from "@/domain/shipping";
import type { Parcel } from "@/domain/shipping-types";
import { longDay } from "@/domain/pickup-dates";
import { formatEuro as euroNbsp } from "@/lib/format";

const formatEuro = (c: number) => euroNbsp(c).replace(/\u00a0/g, " ");

const box = (weightGrams: number, l = 25, h = 20, d = 12): Parcel => ({ type: "pacco", weightGrams, lengthCm: l, heightCm: h, depthCm: d });

describe("parcels in the shipment sheet", () => {
  it("recognises presets and describes parcels", () => {
    expect(presetOfParcel(box(1000))).toBe("pacco_piccolo");
    expect(presetOfParcel(box(3000, 40, 30, 30))).toBe("pacco_medio");
    expect(presetOfParcel(box(1500))).toBe("su_misura");
    expect(presetOfParcel({ type: "busta", size: "MEDIA" })).toBe("busta_media");
    expect(parcelLine(box(1000))).toBe("Pacco piccolo, 1 kg");
    expect(parcelLine(box(2500, 30, 20, 10))).toBe("Su misura, 2,5 kg, 30×20×10 cm");
    expect(parcelLine({ type: "busta", size: "PICCOLA" })).toBe("Busta piccola");
    expect(parcelsSummary([box(1000), box(3000, 40, 30, 30)])).toBe("2 colli, 4 kg");
    expect(parcelsSummary([{ type: "busta", size: "PICCOLA" }, { type: "busta", size: "MEDIA" }])).toBe("2 colli");
  });

  it("applies the Paccofacile minimums: under 1 kg is a notice, under 2 cm blocks", () => {
    expect(parcelIssue(box(300))).toEqual({ message: "Minimo 1 kg: il corriere fattura comunque 1 kg.", blocking: false });
    expect(parcelIssue(box(1000, 1))?.blocking).toBe(true);
    expect(parcelIssue(box(0))?.blocking).toBe(true);
    expect(parcelIssue(box(1000))).toBeNull();
    expect(parcelsForQuote([box(300)])).toEqual([box(1000)]);
    expect(parcelsForQuote([box(1000, 1)])).toBeNull();
    expect(parcelsForQuote([])).toBeNull();
    expect(parcelsForQuote(Array.from({ length: MAX_PARCELS + 1 }, () => box(1000)))).toBeNull();
  });
});

describe("cost line and carrier names", () => {
  it("writes the operator cost line of UX §6.1", () => {
    expect(pricingLine("gratis", 679, 0, formatEuro).text).toBe("Costo 6,79 € a carico di Dataflow.");
    expect(pricingLine("costo", 679, 679, formatEuro).text).toBe("Costo 6,79 €, al cliente 6,79 €.");
    const free = pricingLine("libero", 679, 1000, formatEuro);
    expect(`${free.text} ${free.margin}.`).toBe("Costo 6,79 €, al cliente 10,00 €, margine +3,21 €.");
    expect(free.negative).toBe(false);
    const loss = pricingLine("libero", 679, 479, formatEuro);
    expect(loss.margin).toBe("−2,00 €");
    expect(loss.negative).toBe(true);
  });

  it("reads a carrier row in one sentence", () => {
    const s = { carrier: "GLS", name: "GLS", pickupDate: "2026-12-09", pickupRange: "AM" as const, deliveryDays: 2, priceTotalCents: 679, badge: "Più economico" };
    expect(serviceSpokenName(s, longDay)).toBe("GLS, ritiro mercoledì 9 dicembre mattina, consegna in 2 giorni, 6,79 euro, più economico");
    expect(serviceSpokenName({ ...s, name: "Express", priceTotalCents: 800, badge: null, deliveryDays: null }, longDay)).toBe(
      "GLS Express, ritiro mercoledì 9 dicembre mattina, 8 euro",
    );
    expect(deliveryText(1)).toBe("consegna in 1 giorno");
  });
});
