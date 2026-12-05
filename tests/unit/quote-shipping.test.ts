import { fakePriceCents } from "@/server/paccofacile/fake";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { customer, job, user } from "@/db/schema";
import { emptyAddressParts, type ShipmentParty } from "@/domain/address";
import {
  linesFromRows,
  quotedReturnCents,
  quoteShippingRows,
  quoteShippingText,
  quoteTotal,
  RETURN_ESTIMATE_KEY,
  shipmentQuoteState,
  type QuotableShipment,
} from "@/domain/quote-shipping";
import { createCustomer } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { loadJobPage } from "@/server/job-page";
import { loadPublicJob } from "@/server/public-job";
import { QUOTE_SHIPPING_INVALID, QUOTE_SHIPPING_OVER, sendQuote } from "@/server/quote";
import { estimateReturnShipping } from "@/server/quote-shipping";
import { getSettings, updateSettings } from "@/server/settings";
import { confirmShipment, createDraft } from "@/server/shipments";

vi.mock("@/app/s/[token]/actions", () => ({ respondToQuoteAction: async () => ({ kind: "idle" }) }));

const KEY = Buffer.alloc(32, 7).toString("base64");
let dataDir = "";
beforeAll(() => {
  process.env.SECRETS_KEY = KEY;
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-quote-shipping-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

/** formatEuro uses a no-break space before "€". */
const sp = (x: string) => x.replace(/ /g, " ");

const LAB: ShipmentParty = {
  ...emptyAddressParts(),
  street: "Corso della Giovecca",
  number: "47/4",
  postalCode: "44121",
  city: "Ferrara",
  province: "FE",
  name: "Dataflow",
  phone: "+39 351 335 7923",
  email: "info@data-flow.pro",
};

function setup() {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  const c = createCustomer(db, { name: "Mario Rossi", phone: "+39 347 123 4567", email: "mario@example.com" });
  db.update(customer)
    .set({ addressParts: { ...emptyAddressParts(), street: "Via Roma", number: "12", postalCode: "00184", city: "Roma", province: "RM" } })
    .where(eq(customer.id, c.id))
    .run();
  updateSettings(db, { shipping: { lab: LAB } });
  const t = testDeps();
  const { job: j } = createJob(
    db,
    intakeInput.parse({
      workspace: "rd",
      customerId: c.id,
      devices: [{ type: "hdd", brand: "WD", model: "Blue", serial: "WD-AAA111" }],
      symptoms: [],
      description: "Disco non rilevato",
      intakeMode: "corriere",
      urgency: "standard",
    }),
    "u1",
    t.deps,
  );
  t.sent.length = 0;
  return { db, job: j, ...t };
}

async function boughtPickup(s: ReturnType<typeof setup>) {
  const d = createDraft(s.db, { jobId: s.job.id, direction: "ritiro" }, "u1", s.deps);
  const r = await confirmShipment(s.db, { shipmentId: d.id, environment: "sandbox", serviceId: 108, pricingMode: "libero", customerPriceCents: 1000, expectedCostCents: fakePriceCents(s.paccofacile, 108, d.parcels.map((p) => (p.type === "pacco" ? Math.max(1, p.weightGrams / 1000) : 1)), d.insuranceCents) }, "u1", s.deps);
  s.sent.length = 0;
  return r.shipment;
}

const ship = (over: Partial<QuotableShipment> & { id: string }): QuotableShipment => ({
  direction: "ritiro",
  status: "pagata",
  carrier: "GLS",
  customerPriceCents: 1000,
  ...over,
});

describe("quote shipping rows", () => {
  const base = { byCourier: true, canEstimate: true, current: null };

  it("the total is the intervention plus the checked rows", () => {
    const rows = quoteShippingRows({ ...base, shipments: [ship({ id: "a" }), ship({ id: "z", status: "annullata" })] });
    expect(rows.map((r) => [r.key, r.label, r.cents, r.checked])).toEqual([
      ["a", "Ritiro dal cliente (GLS)", 1000, true],
      [RETURN_ESTIMATE_KEY, "Spedizione al cliente (stima)", null, false],
    ]);
    rows[1] = { ...rows[1], cents: 800, checked: true };
    expect(quoteTotal(18_000, linesFromRows(rows))).toBe(19_800);
    rows[0] = { ...rows[0], checked: false };
    expect(quoteTotal(18_000, linesFromRows(rows))).toBe(18_800);
  });

  it("no estimate once a return is requested; free shipments have no row", () => {
    const rows = quoteShippingRows({
      ...base,
      shipments: [ship({ id: "a", customerPriceCents: 0 }), ship({ id: "r", direction: "ritorno", customerPriceCents: 0 })],
    });
    expect(rows).toEqual([]);
    expect(quoteShippingRows({ ...base, byCourier: false, shipments: [] })).toEqual([]);
  });

  it("a revision keeps what was quoted and adds only what was asked", () => {
    const shipments = [ship({ id: "a" }), ship({ id: "b", customerPriceCents: 500 })];
    const current = [{ shipmentId: "a", direction: "ritiro" as const, cents: 900 }];
    const rows = quoteShippingRows({ ...base, byCourier: false, shipments, current });
    expect(rows.map((r) => [r.key, r.cents, r.checked])).toEqual([
      ["a", 900, true],
      ["b", 500, false],
    ]);
    expect(quoteShippingRows({ ...base, byCourier: false, shipments, current, preselect: "b" })[1].checked).toBe(true);
  });

  it("the quoted estimate passes to the return requested later", () => {
    const current = [{ shipmentId: null, direction: "ritorno" as const, cents: 800 }];
    expect(quotedReturnCents([], current, null)).toBe(800);
    const ret = ship({ id: "r", direction: "ritorno", customerPriceCents: 800 });
    expect(quotedReturnCents([ret], current, null)).toBeNull();
    expect(shipmentQuoteState("r", [ret], current, false)).toEqual({ kind: "inclusa", cents: 800 });
    expect(quoteShippingRows({ ...base, shipments: [ret], current }).map((r) => [r.key, r.checked])).toEqual([["r", true]]);
    // the return cancelled and requested again keeps the quoted amount
    const cancelled = [ship({ id: "r", direction: "ritorno", status: "annullata" })];
    expect(quotedReturnCents(cancelled, [{ shipmentId: "r", direction: "ritorno", cents: 800 }], null)).toBe(800);
  });

  it("card state: addable only when priced, open and not yet quoted", () => {
    const shipments = [ship({ id: "a" }), ship({ id: "f", customerPriceCents: 0 })];
    expect(shipmentQuoteState("a", shipments, [], false)).toEqual({ kind: "aggiungibile" });
    expect(shipmentQuoteState("a", shipments, [], true)).toBeNull();
    expect(shipmentQuoteState("f", shipments, [], false)).toBeNull();
  });
});

describe("sendQuote with shipping", () => {
  it("stores the shipping share and says it in the email", async () => {
    const s = setup();
    const pickup = await boughtPickup(s);
    const lines = [
      { shipmentId: pickup.id, direction: "ritiro" as const, cents: 1000 },
      { shipmentId: null, direction: "ritorno" as const, cents: 800 },
    ];
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 19_800, shippingLines: lines, description: "Recupero", byUserId: "u1" }, s.deps);
    const j = s.db.select().from(job).where(eq(job.id, s.job.id)).get()!;
    expect(j.quoteShippingCents).toBe(1800);
    expect(j.quoteShippingLines).toEqual(lines);
    expect(sp(s.sent.at(-1)!.text)).toContain("è di 198,00 €, di cui spedizione 18,00 €.");
    expect(loadJobPage(s.db, s.job.id, s.deps.baseUrl)!.quote).toMatchObject({ shippingCents: 1800, shippingLines: lines });
  });

  it("without shipping the placeholder is empty and nothing is stored", async () => {
    const s = setup();
    await sendQuote(s.db, { jobId: s.job.id, amountCents: 25_000, shippingLines: [], description: "Recupero", byUserId: "u1" }, s.deps);
    expect(sp(s.sent.at(-1)!.text)).toContain("è di 250,00 €.\n");
    expect(s.db.select().from(job).where(eq(job.id, s.job.id)).get()!.quoteShippingCents).toBeNull();
    expect(quoteShippingText(0)).toBe("");
    expect(quoteShippingText(null)).toBe("");
    expect(getSettings(s.db).templates.preventivo_inviato.whatsapp).toContain("{{importo}}{{spedizione}}");
  });

  it("rejects shipping above the total, unknown shipments and an estimate for the pickup", async () => {
    const s = setup();
    const send = (extra: object) => sendQuote(s.db, { jobId: s.job.id, amountCents: 1000, description: "x", byUserId: "u1", ...extra }, s.deps);
    await expect(send({ shippingCents: 1001 })).rejects.toThrow(QUOTE_SHIPPING_OVER);
    await expect(send({ shippingLines: [{ shipmentId: null, direction: "ritorno", cents: 1001 }] })).rejects.toThrow(QUOTE_SHIPPING_OVER);
    await expect(send({ shippingLines: [{ shipmentId: "altra", direction: "ritiro", cents: 100 }] })).rejects.toThrow(QUOTE_SHIPPING_INVALID);
    await expect(send({ shippingLines: [{ shipmentId: null, direction: "ritiro", cents: 100 }] })).rejects.toThrow(QUOTE_SHIPPING_INVALID);
    await expect(send({ shippingCents: 5, shippingLines: [] })).rejects.toThrow(QUOTE_SHIPPING_INVALID);
    expect(s.db.select().from(job).where(eq(job.id, s.job.id)).get()!.quoteVersion).toBe(0);
    expect(s.sent).toHaveLength(0);
  });

  it("the customer page shows what is paid for shipping, never cost or margin", async () => {
    const s = setup();
    const pickup = await boughtPickup(s); // cost 6,79 €, customer 10,00 €, margin 3,21 €
    await sendQuote(
      s.db,
      {
        jobId: s.job.id,
        amountCents: 19_000,
        shippingLines: [{ shipmentId: pickup.id, direction: "ritiro", cents: 1000 }],
        description: "Recupero",
        byUserId: "u1",
      },
      s.deps,
    );
    const pub = loadPublicJob(s.db, s.job.publicToken)!;
    expect(pub.quote).toMatchObject({ amountCents: 19_000, shippingCents: 1000 });
    expect(JSON.stringify(pub)).not.toMatch(/cost|margin|679|321/i);
    const { QuotePanel } = await import("@/components/public/quote-panel");
    const html = sp(
      renderToStaticMarkup(
        createElement(QuotePanel, {
          token: s.job.publicToken,
          code: pub.code,
          quote: { amount: "190,00 €", shipping: "10,00 €", description: "Recupero", version: 1, sentAt: null, canRespond: true, response: null },
        }),
      ),
    );
    expect(html).toContain("di cui spedizione 10,00 €");
    expect(html).not.toMatch(/6,79|3,21|margine/i);
  });
});

describe("return estimate", () => {
  it("uses the cheapest service, or the preferred one", async () => {
    const s = setup();
    expect(await estimateReturnShipping(s.db, s.job.id, s.deps)).toEqual({ cents: 599, carrier: "INPOST" });
    updateSettings(s.db, { shipping: { preferredServiceId: 108 } });
    expect(await estimateReturnShipping(s.db, s.job.id, s.deps)).toEqual({ cents: 679, carrier: "GLS" });
  });
});
