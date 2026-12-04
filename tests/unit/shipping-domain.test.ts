import { describe, expect, it } from "vitest";
import { emptyAddressParts, type ShipmentParty } from "@/domain/address";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import {
  buildQuoteBody,
  buildSaveBody,
  customerPrice,
  displayStatus,
  margin,
  nextAction,
  parcelsForJob,
  partiesFor,
  rankServices,
  SHIPMENT_STATUSES,
  splitInsurance,
  type Parcel,
} from "@/domain/shipping";
import { trackingUrl } from "@/domain/tracking-links";
import type { QuoteService } from "@/server/paccofacile/types";

const presets = DEFAULT_SETTINGS.shipping.parcelPresets;

const customer: ShipmentParty = {
  ...emptyAddressParts(),
  street: "Via Roma",
  number: "12/A",
  postalCode: "00135",
  city: "Roma",
  province: "RM",
  intercom: "Rossi",
  name: "Mario Rossi",
  phone: "+39 347 123 4567",
  email: "mario@example.com",
};
const lab: ShipmentParty = {
  ...emptyAddressParts(),
  street: "Corso della Giovecca",
  number: "47/4",
  postalCode: "44121",
  city: "Ferrara",
  province: "FE",
  name: "Dataflow",
  phone: "0532 123456",
  email: null,
};
const box: Parcel = { type: "pacco", weightGrams: 1000, lengthCm: 25, heightCm: 20, depthCm: 12 };

describe("statuses", () => {
  it("has a label for every stored and derived status", () => {
    expect(SHIPMENT_STATUSES.creata.label).toBe("Da pagare");
    expect(SHIPMENT_STATUSES.in_transito).toEqual({ label: "In viaggio", tone: "indigo" });
    expect(SHIPMENT_STATUSES.errore.label).toBe("Da controllare");
  });

  const ready = { status: "etichetta_pronta" as const, pickupDate: "2026-12-08", trackingNumbers: ["1Z99"] };

  it("derives In viaggio at Rome midnight, not UTC midnight", () => {
    // 23:59:59 in Rome on the pickup day (22:59:59 UTC): still that day
    expect(displayStatus(ready, new Date("2026-12-08T22:59:59Z"))).toBe("etichetta_pronta");
    // 00:00:01 in Rome the next day, still 12-08 in UTC
    expect(displayStatus(ready, new Date("2026-12-08T23:00:01Z"))).toBe("in_transito");
  });

  it("needs a tracking number and the label-ready state", () => {
    const later = new Date("2026-12-10T10:00:00Z");
    expect(displayStatus({ ...ready, trackingNumbers: [] }, later)).toBe("etichetta_pronta");
    expect(displayStatus({ ...ready, status: "pagata" }, later)).toBe("pagata");
    expect(displayStatus({ ...ready, pickupDate: null }, later)).toBe("etichetta_pronta");
    expect(displayStatus({ ...ready, status: "consegnata" }, later)).toBe("consegnata");
  });

  it("proposes the next action", () => {
    const now = new Date("2026-12-04T10:00:00Z");
    const base = { pickupDate: "2026-12-09", trackingNumbers: [], costCents: 679 };
    expect(nextAction({ ...base, status: "bozza", direction: "ritiro" }, now)?.label).toBe("Completa la richiesta");
    expect(nextAction({ ...base, status: "creata", direction: "ritiro" }, now)?.label).toMatch(/^Paga 6,79\s€$/);
    expect(nextAction({ ...base, status: "creata", direction: "ritiro", costCents: null }, now)?.label).toBe("Paga");
    expect(nextAction({ ...base, status: "pagata", direction: "ritiro" }, now)?.key).toBe("riprova");
    expect(nextAction({ ...base, status: "etichetta_pronta", direction: "ritorno" }, now)?.key).toBe("stampa");
    expect(nextAction({ ...base, status: "etichetta_pronta", direction: "ritiro" }, now)?.key).toBe("invia_etichetta");
    expect(nextAction({ ...base, status: "etichetta_pronta", direction: "ritiro", trackingNumbers: ["X"] }, new Date("2026-12-10T10:00:00Z"))?.key).toBe("traccia");
    expect(nextAction({ ...base, status: "errore", direction: "ritiro" }, now)?.key).toBe("dettagli");
    expect(nextAction({ ...base, status: "consegnata", direction: "ritiro" }, now)).toBeNull();
    expect(nextAction({ ...base, status: "annullata", direction: "ritiro" }, now)).toBeNull();
  });
});

describe("parcelsForJob", () => {
  it("uses the preset of the device type", () => {
    expect(parcelsForJob([{ type: "hdd" }], presets)).toEqual([box]);
    expect(parcelsForJob([{ type: "ssd" }], presets)).toEqual([{ type: "busta", size: "PICCOLA" }]);
  });
  it("scales multi-disk types with the number of disks", () => {
    const nas = parcelsForJob([1, 2, 3, 4].map(() => ({ type: "nas" })), presets);
    expect(nas).toEqual([{ type: "pacco", weightGrams: 3000 + 4 * 700, lengthCm: 40, heightCm: 30, depthCm: 30 }]);
  });
  it("does not scale single-disk types", () => expect(parcelsForJob([{ type: "hdd" }, { type: "hdd" }], presets)[0]).toEqual(box));
  it("keeps one parcel, the biggest, for mixed devices", () => {
    const r = parcelsForJob([{ type: "ssd" }, { type: "console" }, { type: "hdd" }], presets);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ type: "pacco", weightGrams: 5000 });
  });
  it("falls back to altro for unknown types and no devices", () => {
    expect(parcelsForJob([{ type: "frigorifero" }], presets)[0]).toEqual(presets.altro.parcel);
    expect(parcelsForJob([], presets)[0]).toEqual(presets.altro.parcel);
    expect(parcelsForJob([{ type: "x" }], {})[0]).toMatchObject({ type: "pacco", weightGrams: 1000 });
  });
  it("never shares the preset object", () => {
    const r = parcelsForJob([{ type: "hdd" }], presets);
    expect(r[0]).not.toBe(presets.hdd.parcel);
  });
});

describe("request bodies", () => {
  it("ritiro: the customer sends to the lab; ritorno: the inverse", () => {
    expect(partiesFor("ritiro", "c", "l")).toEqual({ sender: "c", recipient: "l" });
    expect(partiesFor("ritorno", "c", "l")).toEqual({ sender: "l", recipient: "c" });
    const ritiro = buildQuoteBody({ direction: "ritiro", customer, lab, parcels: [box], insuranceCents: null });
    expect(ritiro.pickup).toEqual({ iso_code: "IT", postal_code: "00135", city: "Roma", StateOrProvinceCode: "RM" });
    expect(ritiro.destination.city).toBe("Ferrara");
    const ritorno = buildQuoteBody({ direction: "ritorno", customer, lab, parcels: [box], insuranceCents: null });
    expect(ritorno.pickup.city).toBe("Ferrara");
    expect(ritorno.destination.city).toBe("Roma");
  });

  it("quote has no personal data", () => {
    const json = JSON.stringify(buildQuoteBody({ direction: "ritiro", customer, lab, parcels: [box], insuranceCents: 30000 }));
    for (const s of ["Mario", "347", "mario@", "Via Roma", "Rossi", "Dataflow", "Giovecca"]) expect(json).not.toContain(s);
  });

  it("converts parcels: kg, dim1 length, dim2 height, dim3 depth; envelopes by size", () => {
    const b = buildQuoteBody({
      direction: "ritiro",
      customer,
      lab,
      parcels: [{ type: "pacco", weightGrams: 5800, lengthCm: 40, heightCm: 30, depthCm: 20 }, { type: "busta", size: "MEDIA" }],
      insuranceCents: null,
    });
    expect(b.shipment_service).toEqual({
      parcels: [
        { shipment_type: 1, weight: 5.8, dim1: 40, dim2: 30, dim3: 20 },
        { shipment_type: 5, default_size: "MEDIA" },
      ],
      accessories: [],
      package_content_type: "GOODS",
    });
  });

  it("uses the country code when there is no province", () => {
    const abroad = { ...customer, country: "CH", province: "", postalCode: "8001", city: "Zürich" };
    expect(buildQuoteBody({ direction: "ritorno", customer: abroad, lab, parcels: [box], insuranceCents: null }).destination.StateOrProvinceCode).toBe("CH");
  });

  it("splits insurance across parcels with the exact sum (service 7)", () => {
    expect(splitInsurance(10000, 3)).toEqual([3400, 3300, 3300]);
    expect(splitInsurance(9850, 2)).toEqual([4950, 4900]);
    expect(splitInsurance(30000, 1)).toEqual([30000]);
    for (const [total, n] of [[10001, 3], [99, 2], [123456, 7]]) {
      expect(splitInsurance(total, n).reduce((a, b) => a + b, 0)).toBe(total);
    }
    const b = buildQuoteBody({ direction: "ritiro", customer, lab, parcels: [box, box, box], insuranceCents: 10000 });
    const amounts = b.shipment_service.parcels.map((p) => p.accessory_assurance_amount?.amount);
    expect(amounts).toEqual([34, 33, 33]);
    expect(b.shipment_service.accessories).toEqual([{ service_id: 7, amount_total: { amount: 100, currency: "EUR" } }]);
    expect(amounts.reduce((a, c) => a! + c!, 0)).toBe(b.shipment_service.accessories[0].amount_total.amount);
  });

  it("no insurance accessory for 0 or null", () => {
    for (const insuranceCents of [0, null]) {
      const b = buildQuoteBody({ direction: "ritiro", customer, lab, parcels: [box], insuranceCents });
      expect(b.shipment_service.accessories).toEqual([]);
      expect(b.shipment_service.parcels[0]).not.toHaveProperty("accessory_assurance_amount");
    }
  });

  it("save repeats parcels and accessories, adds addresses and our id as reference", () => {
    const input = { direction: "ritiro" as const, customer, lab, parcels: [box], insuranceCents: 30000 };
    const save = buildSaveBody({ ...input, shipmentId: "8f3c-uuid", serviceId: 108, pickupDate: "2026-12-09", pickupRange: "AM" });
    const quote = buildQuoteBody(input);
    expect(save.shipment_service).toEqual({ ...quote.shipment_service, service_id: 108, pickup_date: "2026-12-09", pickup_range: "AM" });
    expect(save.additional_information.reference).toBe("8f3c-uuid");
    expect(save.pickup).toEqual({
      iso_code: "IT",
      postal_code: "00135",
      city: "Roma",
      StateOrProvinceCode: "RM",
      header_name: "Mario Rossi",
      address: "Via Roma",
      building_number: "12/A",
      phone: "+393471234567",
      email: "mario@example.com",
      note: "Citofono: Rossi",
    });
    expect(save.destination).toMatchObject({ header_name: "Dataflow", phone: "0532123456", email: "", building_number: "47/4" });
    const ritorno = buildSaveBody({ ...input, direction: "ritorno", shipmentId: "x", serviceId: 108, pickupDate: "2026-12-09", pickupRange: "PM" });
    expect(ritorno.pickup.header_name).toBe("Dataflow");
    expect(ritorno.destination.header_name).toBe("Mario Rossi");
  });

  it("sends km_number when there is no house number", () => {
    const km = { ...customer, number: null, kmNumber: "120" };
    const save = buildSaveBody({ direction: "ritiro", customer: km, lab, parcels: [box], insuranceCents: null, shipmentId: "x", serviceId: 1, pickupDate: "2026-12-09", pickupRange: "AM" });
    expect(save.pickup.km_number).toBe("120");
    expect(save.pickup).not.toHaveProperty("building_number");
  });
});

describe("costs", () => {
  it("prices for the customer", () => {
    expect(customerPrice("gratis", 679, null)).toBe(0);
    expect(customerPrice("costo", 679, 1000)).toBe(679);
    expect(customerPrice("libero", 679, 1000)).toBe(1000);
    expect(customerPrice("libero", 679, null)).toBe(0);
  });
  it("shows a negative margin without blocking it", () => {
    expect(margin(customerPrice("libero", 679, 500), 679)).toBe(-179);
    expect(margin(1000, 679)).toBe(321);
    expect(margin(0, 679)).toBe(-679);
    expect(margin(500, null)).toBeNull();
  });
});

describe("rankServices", () => {
  const svc = (serviceId: number, price: number, pickupDate: string, pickupRange: "AM" | "PM" = "AM"): QuoteService => ({
    serviceId,
    carrier: `C${serviceId}`,
    name: "X",
    priceTotalCents: price,
    priceServiceCents: price,
    vatCents: 0,
    pickupDate,
    pickupRange,
    deliveryDays: 2,
    firstDeliveryDate: null,
    accessories: [],
    printerRequired: false,
    customsRequired: false,
    availableForPrivateIndividuals: true,
    raw: {},
  });

  it("keeps the price order and tags one badge per row", () => {
    const r = rankServices([svc(3, 900, "2026-12-07"), svc(1, 600, "2026-12-09"), svc(2, 700, "2026-12-08")], 3);
    expect(r.map((s) => [s.serviceId, s.badge])).toEqual([
      [1, "Più economico"],
      [2, null],
      [3, "Preferito"],
    ]);
    expect(r[2].preferred).toBe(true);
  });
  it("tags Ritiro prima on the cheapest earlier pickup", () => {
    const r = rankServices([svc(1, 600, "2026-12-09"), svc(2, 700, "2026-12-08", "PM"), svc(3, 800, "2026-12-08", "AM")], null);
    expect(r.map((s) => s.badge)).toEqual(["Più economico", null, "Ritiro prima"]);
  });
  it("no Ritiro prima when the cheapest is also the first pickup", () => {
    const r = rankServices([svc(1, 600, "2026-12-08"), svc(2, 700, "2026-12-08")], null);
    expect(r.map((s) => s.badge)).toEqual(["Più economico", null]);
  });
  it("the preferred cheapest stays Preferito", () => {
    expect(rankServices([svc(1, 600, "2026-12-08")], 1)[0].badge).toBe("Preferito");
    expect(rankServices([], 1)).toEqual([]);
  });
});

describe("trackingUrl", () => {
  it("builds the carrier page with the encoded number", () => {
    expect(trackingUrl("UPS", "1Z 99")).toBe("https://www.ups.com/track?loc=it_IT&tracknum=1Z%2099");
    expect(trackingUrl("Poste Italiane", "AB1")).toBe("https://www.poste.it/cerca/index.html#/risultati-spedizioni/AB1");
    expect(trackingUrl("InPost", "7")).toBe("https://inpost.it/trova-il-tuo-pacco?number=7");
  });
  it.each([
    ["gls", "gls-group.com/IT/"],
    ["GLS Italy", "gls-group.com/IT/"],
    ["Poste Delivery", "poste.it/cerca/"],
    ["SDA", "poste.it/cerca/"],
    ["SDA Express Courier", "poste.it/cerca/"],
    ["UPS", "ups.com/track"],
    ["DHL Express", "dhl.com/it-it/"],
    ["FedEx", "fedex.com/apps/fedextrack/"],
    ["TNT", "tnt.com/track?cons="],
    ["BRT Bartolini", "vas.brt.it/vas/"],
    ["INPOST", "inpost.it/"],
  ])("knows %s", (carrier, part) => {
    const url = trackingUrl(carrier, "AB123")!;
    expect(url).toContain(part);
    expect(url).toContain("AB123");
  });
  it("BRT: a BRTcode and a shipment number go to their own search", () => {
    expect(trackingUrl("BRT", "12345678901234")).toContain("sped_det_show.htm?referer=sped_numspe_par.htm&brtCode=12345678901234");
    expect(trackingUrl("BRT", "123456789012")).toContain("sped_det_show.hsm?referer=sped_numspe_par.htm&Nspediz=123456789012");
  });
  it("carriers without a verified page show the number only", () => {
    expect(trackingUrl("DPD", "1")).toBeNull();
    expect(trackingUrl("Nexive", "1")).toBeNull();
  });
  it("is null for an unknown carrier or an empty number", () => {
    expect(trackingUrl("Piccione", "1")).toBeNull();
    expect(trackingUrl("UPS", " ")).toBeNull();
    expect(trackingUrl(null, "1")).toBeNull();
  });
});
