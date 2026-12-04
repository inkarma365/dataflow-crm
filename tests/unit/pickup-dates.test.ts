import { describe, expect, it } from "vitest";
import { easterKey, isItalianHoliday, isWorkingDay, longDay, pickupChoices, pickupNeedsCheck, pickupStillValid, shortDay } from "@/domain/pickup-dates";
import { arrivedProposal, errorResolutions, returnsByCourier, routeStage } from "@/domain/shipping";

describe("pickup days", () => {
  it("Easter and the national holidays", () => {
    expect(easterKey(2026)).toBe("2026-04-05");
    expect(easterKey(2027)).toBe("2027-03-28");
    expect(isItalianHoliday("2026-04-06")).toBe(true); // Pasquetta
    expect(isItalianHoliday("2026-12-08")).toBe(true);
    expect(isItalianHoliday("2026-10-04")).toBe(true);
    expect(isItalianHoliday("2025-10-04")).toBe(false);
    expect(isWorkingDay("2026-12-05")).toBe(false); // Saturday
    expect(isWorkingDay("2026-12-09")).toBe(true);
  });

  it("'Cambia data': 5 working days from the first pickup, morning and afternoon, holidays skipped", () => {
    const chips = pickupChoices({ date: "2026-12-04", range: "AM" });
    expect([...new Set(chips.map((c) => c.date))]).toEqual(["2026-12-04", "2026-12-07", "2026-12-09", "2026-12-10", "2026-12-11"]);
    expect(chips).toHaveLength(10);
    const pm = pickupChoices({ date: "2026-12-04", range: "PM" }, 2);
    expect(pm).toEqual([
      { date: "2026-12-04", range: "PM" },
      { date: "2026-12-07", range: "AM" },
      { date: "2026-12-07", range: "PM" },
    ]);
  });

  it("a chosen pickup is valid only from today and not before the first slot offered", () => {
    const now = new Date("2026-12-04T09:00:00Z");
    const first = { date: "2026-12-07", range: "AM" as const };
    expect(pickupStillValid({ date: "2026-12-03", range: "PM" }, null, now)).toBe(false);
    expect(pickupStillValid({ date: "2026-12-07", range: "AM" }, first, now)).toBe(true);
    expect(pickupStillValid({ date: "2026-12-07", range: "PM" }, { date: "2026-12-07", range: "PM" }, now)).toBe(true);
    expect(pickupStillValid({ date: "2026-12-07", range: "AM" }, { date: "2026-12-07", range: "PM" }, now)).toBe(false);
    expect(pickupNeedsCheck("2026-12-04", now)).toBe(true);
    expect(pickupNeedsCheck("2026-12-05", now)).toBe(false);
    // just after midnight in Rome it is already the next day
    expect(pickupNeedsCheck("2026-12-04", new Date("2026-12-03T23:30:00Z"))).toBe(true);
  });

  it("labels: 'mer 9 dic' in lists, 'mercoledì 9 dicembre' in sentences", () => {
    expect(shortDay("2026-12-09")).toBe("mer 9 dic");
    expect(longDay("2026-12-09")).toBe("mercoledì 9 dicembre");
  });
});

describe("job page helpers", () => {
  it("route stage per status", () => {
    expect(routeStage("bozza").stage).toBe(0);
    expect(routeStage("etichetta_pronta").stage).toBe(1);
    expect(routeStage("in_transito").stage).toBe(2);
    expect(routeStage("consegnata").stage).toBe(3);
    expect(routeStage("errore", true)).toEqual({ stage: 1, error: true, cancelled: false });
    expect(routeStage("annullata").cancelled).toBe(true);
  });

  it("'Pacco arrivato' proposed from diagnosis on, for a paid pickup not delivered", () => {
    const pickup = { id: "a", direction: "ritiro" as const, status: "etichetta_pronta" as const };
    expect(arrivedProposal("preso_in_carico", [pickup])).toBeNull();
    expect(arrivedProposal("in_diagnosi", [pickup])).toBe("a");
    expect(arrivedProposal("annullato", [pickup])).toBeNull();
    expect(arrivedProposal("in_diagnosi", [{ ...pickup, status: "consegnata" }])).toBeNull();
    expect(arrivedProposal("pronto", [{ ...pickup, direction: "ritorno" }])).toBeNull();
  });

  it("return by courier when the job came by courier", () => {
    expect(returnsByCourier("corriere", [])).toBe(true);
    expect(returnsByCourier("banco", [])).toBe(false);
    expect(returnsByCourier("banco", [{ direction: "ritiro", status: "consegnata" }])).toBe(true);
    expect(returnsByCourier("banco", [{ direction: "ritiro", status: "annullata" }])).toBe(false);
  });

  it("ways out of errore depend on the Paccofacile id", () => {
    expect(errorResolutions({ status: "errore", pfShipmentId: null })).toEqual(["non_creata"]);
    expect(errorResolutions({ status: "errore", pfShipmentId: 9 })).toEqual(["non_pagata", "pagata"]);
    expect(errorResolutions({ status: "creata", pfShipmentId: 9 })).toEqual([]);
  });
});
