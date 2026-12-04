import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { shipment, user } from "@/db/schema";
import { rankTodo, type TodoJob } from "@/domain/priority";
import { romeToUtc } from "@/domain/rome-time";
import {
  addWorkingDays,
  CHORE_CHECK,
  CHORE_COURIER,
  CHORE_PRINT,
  CSV_HEADER,
  dayGroup,
  expectedDelivery,
  parseMonth,
  shipmentChores,
  shipmentFlags,
  shipmentsCsv,
  type ListedShipment,
} from "@/domain/shipment-list";
import { createCustomer } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { searchAll } from "@/server/search";
import { averageCost, listShipments, monthCsv, monthSummary, SHIPMENT_PAGE_SIZE, shipmentChoresByJob } from "@/server/shipment-list";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";

/** Wednesday 9 December 2026, 10:00 in Rome. */
const NOW = new Date("2026-12-09T09:00:00Z");
const delivery = (days: number) => ({ delivery_date: { delivery_days: days } });

const listed = (patch: Partial<ListedShipment> = {}): ListedShipment => ({
  direction: "ritorno",
  status: "etichetta_pronta",
  pickupDate: "2026-12-10",
  trackingNumbers: ["BRT123456"],
  quoteSnapshot: delivery(1),
  purchasedAt: new Date("2026-12-08T09:00:00Z"),
  printerRequired: true,
  customerLabelSentAt: null,
  ...patch,
});

describe("expected delivery and classification", () => {
  it("counts working days from the pickup, falling back to the quoted day", () => {
    // Friday + 1 working day = Monday
    expect(addWorkingDays("2026-12-11", 1)).toBe("2026-12-14");
    expect(expectedDelivery("2026-12-11", delivery(2))).toBe("2026-12-15");
    expect(expectedDelivery(null, { delivery_date: { first_delivery_date: "2026-12-12" } })).toBe("2026-12-12");
    expect(expectedDelivery("2026-12-11", null)).toBeNull();
    expect(expectedDelivery("2026-12-11", { delivery_date: { delivery_days: "boh" } })).toBeNull();
  });

  it("puts drafts, unpaid, labels and the courier due in Da fare", () => {
    expect(shipmentFlags(listed({ status: "bozza" }), NOW).todo).toBe("Richiesta da completare");
    expect(shipmentFlags(listed({ status: "creata" }), NOW).todo).toBe("Da pagare");
    // a closed job asks nothing about its drafts
    expect(shipmentFlags(listed({ status: "bozza" }), NOW, true).todo).toBeNull();
    expect(shipmentFlags(listed(), NOW).todo).toBe("Corriere in laboratorio domani");
    expect(shipmentFlags(listed({ pickupDate: "2026-12-15" }), NOW).todo).toBe("Etichetta da stampare");
    // pickup at the customer: only while the label they must print has not been sent
    const pickup = listed({ direction: "ritiro" });
    expect(shipmentFlags(pickup, NOW).todo).toBe("Etichetta da inviare al cliente");
    expect(shipmentFlags({ ...pickup, customerLabelSentAt: NOW }, NOW).todo).toBeNull();
    expect(shipmentFlags({ ...pickup, printerRequired: false }, NOW).todo).toBeNull();
  });

  it("derives in transit, delays and problems", () => {
    // picked up fri 4: expected mon 7 (8 December is a holiday)
    const moving = listed({ pickupDate: "2026-12-04" });
    expect(shipmentFlags(moving, new Date("2026-12-08T09:00:00Z"))).toMatchObject({ inTransit: true, todo: null, late: "Consegna prevista ieri" });
    expect(shipmentFlags(moving, NOW)).toMatchObject({ late: "Consegna prevista 2 giorni fa", problem: null });
    // two working days past the expected one: thu 10
    expect(shipmentFlags(moving, new Date("2026-12-10T09:00:00Z")).problem).toBe("Consegna in ritardo");
    const paid = listed({ status: "pagata", pickupDate: "2026-12-15", purchasedAt: new Date(NOW.getTime() - 31 * 60_000) });
    expect(shipmentFlags(paid, NOW).problem).toBe("Etichetta non ancora arrivata");
    expect(shipmentFlags({ ...paid, purchasedAt: new Date(NOW.getTime() - 5 * 60_000) }, NOW).problem).toBeNull();
    expect(shipmentFlags(listed({ status: "errore" }), NOW).problem).toBe("Da controllare su Paccofacile");
  });

  it("lists the day's chores", () => {
    expect(shipmentChores(listed({ pickupDate: "2026-12-09" }), NOW)).toEqual([CHORE_COURIER, CHORE_PRINT]);
    expect(shipmentChores(listed({ pickupDate: "2026-12-15" }), NOW)).toEqual([CHORE_PRINT]);
    expect(shipmentChores(listed({ status: "errore" }), NOW)).toEqual([CHORE_CHECK]);
    // pickup at the customer asks nothing of the lab; parcels already gone either
    expect(shipmentChores(listed({ direction: "ritiro" }), NOW)).toEqual([]);
    expect(shipmentChores(listed({ pickupDate: "2026-12-08" }), NOW)).toEqual([]);
  });

  it("groups by pickup day", () => {
    expect(dayGroup("2026-12-08", NOW)).toBe("Oggi");
    expect(dayGroup("2026-12-10", NOW)).toBe("Domani");
    expect(dayGroup("2026-12-13", NOW)).toBe("Questa settimana");
    expect(dayGroup("2026-12-14", NOW)).toBe("Più avanti");
    expect(dayGroup(null, NOW)).toBe("Senza data");
  });
});

describe("CSV", () => {
  it("uses ; and decimal commas, quotes and disarms text cells", () => {
    const csv = shipmentsCsv([
      { date: "09/12/2026", jobCode: "RE-2026-0001", direction: "Spedizione al cliente", carrier: "=BRT;\"x\"", pfShipmentId: 42, costCents: 810, customerPriceCents: 500, status: "Consegnata" },
      { date: "09/12/2026", jobCode: "RE-2026-0002", direction: "Ritiro dal cliente", carrier: null, pfShipmentId: null, costCents: null, customerPriceCents: 123456, status: "Annullata" },
    ]);
    const [head, a, b, end] = csv.split("\r\n");
    expect(head).toBe(CSV_HEADER.join(";"));
    expect(a).toBe(`09/12/2026;RE-2026-0001;Spedizione al cliente;"'=BRT;""x""";42;8,10;5,00;-3,10;Consegnata`);
    expect(b).toBe("09/12/2026;RE-2026-0002;Ritiro dal cliente;;;;1234,56;;Annullata");
    expect(end).toBe("");
  });

  it("accepts only real months", () => {
    expect(parseMonth("2026-12")).toBe("2026-12");
    for (const bad of ["2026-13", "2026-1", "12-2026", "", undefined, ["2026-12"]]) expect(parseMonth(bad)).toBeNull();
  });
});

describe("shipments list (db)", () => {
  let db: Db;
  let dir: string;
  let jobId: string;
  let code: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "dfcrm-list-"));
    process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
    process.env.DATA_DIR = dir;
    db = createTestDb();
    db.insert(user).values({ id: "u1", name: "Marco Bianchi", email: "marco@example.test" }).run();
    const c = createCustomer(db, { kind: "azienda", name: "Anna Verdi", companyName: "Studio Verdi", phone: "3331234567" });
    const created = createJob(
      db,
      intakeInput.parse({
        workspace: "rd",
        customerId: c.id,
        devices: [{ type: "hdd", brand: "WD", model: "Blue", serial: "WD-LIST-1" }],
        symptoms: [],
        description: "Non si accende",
        intakeMode: "banco",
        urgency: "standard",
      }),
      "u1",
      testDeps().deps,
    );
    jobId = created.job.id;
    code = created.job.code;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  let seq = 0;
  function add(patch: Partial<typeof shipment.$inferInsert> = {}): string {
    const id = `s${++seq}`;
    db.insert(shipment)
      .values({
        id,
        jobId,
        direction: "ritorno",
        status: "etichetta_pronta",
        environment: "sandbox",
        sender: {} as never,
        recipient: {} as never,
        parcels: [],
        carrier: "BRT",
        serviceId: 105,
        pickupDate: "2026-12-09",
        pickupRange: "PM",
        trackingNumbers: [],
        quoteSnapshot: delivery(1) as never,
        costCents: 810,
        customerPriceCents: 1000,
        printerRequired: true,
        labelFiles: [],
        pricingMode: "libero",
        createdById: "u1",
        createdAt: NOW,
        updatedAt: NOW,
        purchasedAt: romeToUtc("2026-12-08", "11:00"),
        ...patch,
      })
      .run();
    return id;
  }

  it("fills the tabs and their counts, ordered by day", () => {
    const later = add({ pickupDate: "2026-12-15" });
    const today = add({});
    const unpaid = add({ status: "creata", pickupDate: null, purchasedAt: null });
    const moving = add({ pickupDate: "2026-12-01", trackingNumbers: ["GLS 99887766"] });
    const broken = add({ status: "errore" });
    add({ status: "consegnata" });
    add({ status: "annullata" });

    const todo = listShipments(db, { tab: "da-fare" }, NOW);
    expect(todo.rows.map((r) => r.id)).toEqual([today, later, unpaid]);
    expect(todo.rows.map((r) => r.group)).toEqual(["Oggi", "Più avanti", "Senza data"]);
    expect(todo.counts).toEqual({ "da-fare": 3, "in-viaggio": 1, problemi: 2 });
    expect(todo.rows[0]).toMatchObject({ customer: "Studio Verdi", reason: "Corriere in laboratorio oggi", printUrl: null });

    expect(listShipments(db, { tab: "in-viaggio" }, NOW).rows.map((r) => r.id)).toEqual([moving]);
    // a parcel two working days late is a problem too
    expect(listShipments(db, { tab: "problemi" }, NOW).rows.map((r) => r.id).sort()).toEqual([moving, broken].sort());
    expect(listShipments(db, { tab: "tutte" }, NOW).rows).toHaveLength(7);
  });

  it("offers the label to print only on a return that has one", () => {
    const id = add({ pickupDate: "2026-12-15", labelFiles: [{ kind: "ldv", path: "a.pdf" }] });
    expect(listShipments(db, { tab: "da-fare" }, NOW).rows[0].printUrl).toBe(`/api/spedizioni/${id}/etichetta`);
  });

  it("searches by tracking, code and customer, and paginates Tutte", () => {
    const hit = add({ trackingNumbers: ["GLS99887766"], pickupDate: "2026-12-04" });
    for (let i = 0; i < SHIPMENT_PAGE_SIZE; i++) add({ status: "consegnata" });
    for (const tab of ["in-viaggio", "tutte"] as const) {
      expect(listShipments(db, { tab, q: "gls 9988" }, NOW).rows.map((r) => r.id)).toEqual([hit]);
      expect(listShipments(db, { tab, q: "nessuno" }, NOW).rows).toEqual([]);
    }
    expect(listShipments(db, { tab: "tutte", q: "studio" }, NOW).pages).toBe(2);
    expect(listShipments(db, { tab: "tutte", q: code }, NOW).rows).toHaveLength(SHIPMENT_PAGE_SIZE);
    // wildcards are literal
    expect(listShipments(db, { tab: "tutte", q: "%" }, NOW).rows).toEqual([]);
    const second = listShipments(db, { tab: "tutte", page: 2 }, NOW);
    expect(second).toMatchObject({ page: 2, pages: 2 });
    expect(second.rows).toHaveLength(1);
    expect(listShipments(db, { tab: "tutte", page: 99 }, NOW).page).toBe(2);
  });

  it("finds the job from a tracking number in the global search", () => {
    add({ trackingNumbers: ["GLS99887766"] });
    expect(searchAll(db, "99887766").jobs.map((j) => j.id)).toEqual([jobId]);
    expect(searchAll(db, "GLS 998877").jobs.map((j) => j.id)).toEqual([jobId]);
    expect(searchAll(db, "55555555").jobs).toEqual([]);
  });

  it("totals the Rome month of the purchase, in one environment", () => {
    add({ costCents: 810, customerPriceCents: 1000 });
    add({ costCents: 679, customerPriceCents: 0, status: "consegnata" });
    add({ costCents: 599, status: "annullata" });
    // 23:30 UTC of 30 November is 1 December in Rome
    add({ costCents: 100, customerPriceCents: 100, purchasedAt: new Date("2026-11-30T23:30:00Z") });
    add({ purchasedAt: new Date("2026-11-30T22:30:00Z") }); // still November
    add({ purchasedAt: null, status: "creata" });
    add({ environment: "live" });

    expect(monthSummary(db, "2026-12", "sandbox")).toEqual({
      count: 3,
      costCents: 1589,
      chargedCents: 1100,
      marginCents: -489,
      cancelled: { count: 1, costCents: 599 },
    });
    const lines = monthCsv(db, "2026-12", "sandbox").trim().split("\r\n");
    expect(lines).toHaveLength(5); // header + 3 + the cancelled one
    expect(lines[1].startsWith("01/12/2026;" + code)).toBe(true);
    expect(monthSummary(db, "2026-12", "live").count).toBe(1);
  });

  it("averages the last ten real costs", () => {
    expect(averageCost(db, "sandbox")).toBeNull();
    for (let i = 0; i < 12; i++) add({ costCents: i < 2 ? 10_000 : 500, purchasedAt: new Date(Date.UTC(2026, 11, 1, i)) });
    add({ costCents: 99_999, status: "annullata" });
    expect(averageCost(db, "sandbox")).toEqual({ cents: 500, samples: 10 });
  });

  it("brings the shipment chores into Oggi", () => {
    const id = add({});
    expect(shipmentChoresByJob(db, [jobId], NOW).get(jobId)).toEqual([CHORE_COURIER, CHORE_PRINT]);
    db.update(shipment).set({ status: "consegnata" }).where(eq(shipment.id, id)).run();
    expect(shipmentChoresByJob(db, [jobId], NOW).size).toBe(0);

    const job: TodoJob = {
      kind: "job",
      id: "j",
      code,
      workspace: "re",
      status: "pronto",
      urgency: "standard",
      statusChangedAt: NOW,
      dueDay: null,
      customer: "Studio Verdi",
      devices: "HP",
      next: null,
      openTasks: 0,
    };
    expect(rankTodo([job], [], NOW).waiting).toHaveLength(1);
    // with a courier coming the job is something to do, badge included
    const ranked = rankTodo([{ ...job, shipping: [CHORE_COURIER, CHORE_PRINT] }], [], NOW);
    expect(ranked.waiting).toEqual([]);
    expect(ranked.todo[0]).toMatchObject({ alert: true, reasons: [CHORE_COURIER, CHORE_PRINT] });
  });
});
