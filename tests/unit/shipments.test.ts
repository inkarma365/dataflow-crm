import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { customer, event, eventAssignee, job, jobAssignee, note, shipment, user } from "@/db/schema";
import { emptyAddressParts, type ShipmentParty } from "@/domain/address";
import { uploadsDir } from "@/server/attachments";
import { createCustomer, type CustomerInput } from "@/server/customers";
import type { Deps } from "@/server/deps";
import { createJob, intakeInput } from "@/server/jobs";
import { loadJobPage } from "@/server/job-page";
import { PaccofacileError } from "@/server/paccofacile/errors";
import { createFakePaccofacileClient, fakePriceCents } from "@/server/paccofacile/fake";
import type { QuoteResult } from "@/server/paccofacile/types";
import { getSettings, updateSettings } from "@/server/settings";
import {
  BILLING_MISSING,
  BUY_UNCERTAIN,
  type ConfirmShipmentInput,
  LOCALITY_MISMATCH,
  PAY_CHANGED,
  PICKUP_EXPIRED_BEFORE_BUY,
  PICKUP_GONE_NO_SERVICE,
  REBOOK_FAILED,
  cancelShipment,
  confirmShipment as confirmShipmentRaw,
  createDraft,
  labelAbsPath,
  listJobShipments,
  markDelivered,
  nextLabelAttempt,
  payShipment,
  quotePreview,
  quoteShipment,
  OTHER_ACCOUNT,
  refreshLabel,
  resolveShipmentError,
  ALREADY_ACTIVE,
  SAVE_UNCERTAIN,
  SAVED_DIFFERENT,
  SHIPMENT_BUSY,
  ShipmentAddressError,
  shipmentFailure,
  shippingVars,
} from "@/server/shipments";
import { shippingTick } from "@/server/shipping-worker";
import { changeStatus } from "@/server/status";

const KEY = Buffer.alloc(32, 7).toString("base64");
let dataDir = "";
beforeAll(() => {
  process.env.SECRETS_KEY = KEY;
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-shipments-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

const START = new Date("2026-12-02T09:00:00Z");
const MIN = 60_000;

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

const CUSTOMER_ADDRESS = {
  ...emptyAddressParts(),
  street: "Via Roma",
  number: "12",
  postalCode: "00184",
  city: "Roma",
  province: "RM",
};

const fakeStates = new WeakMap<object, Parameters<typeof fakePriceCents>[0]>();

function setup(c: Partial<CustomerInput> = {}, opts: { address?: typeof CUSTOMER_ADDRESS | null } = {}) {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  db.insert(user).values({ id: "u2", name: "Bruno", email: "bruno@x.it", role: "user" }).run();
  const cust = createCustomer(db, { name: "Mario Rossi", phone: "+39 347 123 4567", email: "mario@example.com", ...c });
  const address = opts.address === undefined ? CUSTOMER_ADDRESS : opts.address;
  if (address) db.update(customer).set({ addressParts: address }).where(eq(customer.id, cust.id)).run();
  updateSettings(db, { shipping: { lab: LAB } });
  let now = START;
  const t = testDeps({ now: () => now });
  fakeStates.set(db, t.paccofacile);
  const { job: j } = createJob(
    db,
    intakeInput.parse({
      workspace: "rd",
      customerId: cust.id,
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
  t.notified.length = 0;
  return {
    db,
    job: j,
    customerId: cust.id,
    ...t,
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
    get now() {
      return now;
    },
  };
}

type Setup = ReturnType<typeof setup>;

const row = (s: Setup, id: string) => s.db.select().from(shipment).where(eq(shipment.id, id)).get()!;
/** formatEuro uses a no-break space before "€". */
const sp = (x: string) => x.replace(/\u00a0/g, " ");
const notes = (s: Setup) => s.db.select().from(note).where(eq(note.jobId, s.job.id)).all().map((n) => sp(n.body));
/**
 * The sheet always sends the environment and the price on its button: here, unless the test sets
 * them, the current environment and the price the fake quotes (a payment without it is refused).
 */
type SheetInput = Omit<ConfirmShipmentInput, "environment"> & { environment?: ConfirmShipmentInput["environment"] };
function confirmShipment(db: Setup["db"], values: SheetInput, userId: string, deps: Deps) {
  const input: ConfirmShipmentInput = { ...values, environment: values.environment ?? deps.shipping(db)?.environment ?? "sandbox" };
  if (input.expectedCostCents !== undefined || input.payLater === true) return confirmShipmentRaw(db, input, userId, deps);
  const saved = db.select().from(shipment).where(eq(shipment.id, input.shipmentId)).get();
  const parcels = input.parcels ?? saved?.parcels ?? [];
  const insured = input.insuranceCents !== undefined ? input.insuranceCents || null : (saved?.insuranceCents ?? null);
  const state = fakeStates.get(db);
  const expected = state ? fakePriceCents(state, input.serviceId, parcels.map((p) => (p.type === "pacco" ? Math.max(1, p.weightGrams / 1000) : 1)), insured) : null;
  return confirmShipmentRaw(db, { ...input, expectedCostCents: expected ?? undefined }, userId, deps);
}

const draft = (s: Setup, direction: "ritiro" | "ritorno" = "ritiro") => createDraft(s.db, { jobId: s.job.id, direction }, "u1", s.deps);

async function bought(s: Setup, opts: { serviceId?: number; direction?: "ritiro" | "ritorno"; notifyCustomer?: boolean } = {}) {
  const d = draft(s, opts.direction);
  const r = await confirmShipment(
    s.db,
    { shipmentId: d.id, serviceId: opts.serviceId ?? 108, pricingMode: "gratis", notifyCustomer: opts.notifyCustomer },
    "u1",
    s.deps,
  );
  return r.shipment;
}

describe("quotes", () => {
  it("quoteShipment returns the services ranked by price with their badges", async () => {
    const s = setup();
    const q = await quoteShipment(s.db, { jobId: s.job.id, direction: "ritiro", parcels: draft(s).parcels }, s.deps);
    expect(q.services.map((x) => x.serviceId)).toEqual([110, 108, 102, 105]);
    expect(q.services[0].badge).toBe("Più economico");
    expect(q.services[1].priceTotalCents).toBe(679);
    expect(q.services[0]).not.toHaveProperty("raw");
    expect(q.from).toEqual({ name: "Mario Rossi", city: "Roma" });
    expect(q.to).toEqual({ name: "Dataflow", city: "Ferrara" });
    expect(s.paccofacile.calls.locality).toBe(1);
  });

  it("sender without a phone → field error in Italian, no quote", async () => {
    const s = setup({ phone: undefined });
    const e = await quoteShipment(s.db, { jobId: s.job.id, direction: "ritiro", parcels: draft(s).parcels }, s.deps).catch((x) => x);
    expect(e).toBeInstanceOf(ShipmentAddressError);
    expect(e.message).toBe("Il corriere ha bisogno di un telefono del cliente.");
    expect(e.fields.customer.phone).toBe("Il corriere ha bisogno di un numero di telefono.");
    expect(e.fields.lab).toBeUndefined();
    expect(s.paccofacile.calls.quote).toBe(0);
  });

  it("customer without a structured address → field errors, lab incomplete → lab errors", async () => {
    const s = setup({}, { address: null });
    const e = await quoteShipment(s.db, { jobId: s.job.id, direction: "ritiro", parcels: draft(s).parcels }, s.deps).catch((x) => x);
    expect(e.message).toBe("Serve l'indirizzo completo per richiedere il ritiro.");
    expect(Object.keys(e.fields.customer)).toEqual(expect.arrayContaining(["street", "number", "postalCode", "city"]));
    updateSettings(s.db, { shipping: { lab: { ...LAB, phone: "" } } });
    s.db.update(customer).set({ addressParts: CUSTOMER_ADDRESS }).where(eq(customer.id, s.customerId)).run();
    const e2 = await quoteShipment(s.db, { jobId: s.job.id, direction: "ritorno", parcels: draft(s).parcels }, s.deps).catch((x) => x);
    expect(e2.message).toBe("Completa i dati del laboratorio in Impostazioni › Spedizioni.");
    expect(e2.fields.lab.phone).toBeTruthy();
  });

  it("locality not served → Italian error on CAP and city", async () => {
    const s = setup({}, { address: { ...CUSTOMER_ADDRESS, city: "NONSERVITA" } });
    const e = await quoteShipment(s.db, { jobId: s.job.id, direction: "ritiro", parcels: draft(s).parcels }, s.deps).catch((x) => x);
    expect(e).toBeInstanceOf(ShipmentAddressError);
    expect(e.message).toBe("CAP e città del cliente non corrispondono. Per il CAP 00184 il corriere conosce: Ferrara. Correggi la città.");
    expect(s.paccofacile.calls.quote).toBe(0);
  });

  it("CAP of a frazione with the comune as city → the CAP's localities in the message", async () => {
    const s = setup({}, { address: { ...CUSTOMER_ADDRESS, city: "NONSERVITA", postalCode: "44029" } });
    const e = await quoteShipment(s.db, { jobId: s.job.id, direction: "ritiro", parcels: draft(s).parcels }, s.deps).catch((x) => x);
    expect(e.message).toBe("CAP e città del cliente non corrispondono. Per il CAP 44029 il corriere conosce: Lido degli Estensi, Lido di Spina, Porto Garibaldi. Correggi la città.");
    expect(e.fields.customer.city).toBe("Per il CAP 44029: Lido degli Estensi, Lido di Spina, Porto Garibaldi.");
    const s2 = setup({}, { address: { ...CUSTOMER_ADDRESS, city: "NONSERVITA", postalCode: "00000" } });
    const e2 = await quoteShipment(s2.db, { jobId: s2.job.id, direction: "ritiro", parcels: draft(s2).parcels }, s2.deps).catch((x) => x);
    expect(e2.message).toBe(LOCALITY_MISMATCH);
  });

  it("quotePreview needs no job: localities and parcels only, to the lab by default", async () => {
    const s = setup();
    const r = await quotePreview(
      s.db,
      { fromLocality: { postalCode: "00184", city: "Roma", province: "RM" }, parcels: [{ type: "busta", size: "PICCOLA" }] },
      s.deps,
    );
    expect(r.services.length).toBe(4);
    expect(r.environment).toBe("sandbox");
    expect(s.paccofacile.calls.save).toBe(0);
  });

  it("not configured → Italian message", async () => {
    const s = setup();
    const deps: Deps = { ...s.deps, shipping: () => null };
    await expect(quoteShipment(s.db, { jobId: s.job.id, direction: "ritiro", parcels: draft(s).parcels }, deps)).rejects.toThrow(
      "Spedizioni non configurate",
    );
  });
});

describe("createDraft", () => {
  it("bozza with the device parcel and the default pricing; a second call reuses it", () => {
    const s = setup();
    const a = draft(s);
    expect(a).toMatchObject({ status: "bozza", direction: "ritiro", pricingMode: "gratis", environment: "sandbox" });
    expect(a.parcels).toEqual([{ type: "pacco", weightGrams: 1000, lengthCm: 25, heightCm: 20, depthCm: 12 }]);
    expect(a.sender.name).toBe("Mario Rossi");
    expect(a.recipient.name).toBe("Dataflow");
    const b = draft(s);
    expect(b.id).toBe(a.id);
    const back = draft(s, "ritorno");
    expect(back.pricingMode).toBe("costo");
    expect(back.sender.name).toBe("Dataflow");
  });
});

describe("confirmShipment", () => {
  it("save + buy: pagata, cost fixed from price_total, timeline note, 'Ritiro prenotato' email", async () => {
    const s = setup();
    const v = await bought(s);
    expect(v.status).toBe("pagata");
    expect(v.costCents).toBe(679);
    expect(v.customerPriceCents).toBe(0);
    expect(v.marginCents).toBe(-679);
    expect(v).toMatchObject({ carrier: "GLS", pickupDate: "2026-12-03", pickupRange: "AM", printerRequired: true, environment: "sandbox" });
    expect(s.paccofacile.calls).toMatchObject({ save: 1, buy: 1, label: 1 });
    const r = row(s, v.id);
    expect(r.saveStartedAt).not.toBeNull();
    expect(r.buyStartedAt).not.toBeNull();
    expect(r.purchasedAt).not.toBeNull();
    expect(r.customerNotifiedAt).not.toBeNull();
    expect(r.labelNextAttemptAt!.getTime()).toBe(START.getTime() + MIN);
    expect(notes(s)).toContain("Ritiro prenotato: GLS, 03/12 mattina, costo 6,79 €, al cliente gratis");
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].subject).toBe(`Ritiro del suo dispositivo — pratica ${s.job.code}`);
    expect(s.sent[0].text).toContain("passerà a ritirare il pacco giovedì 3 dicembre, in mattinata");
    expect(s.sent[0].text).not.toContain("6,79");
    expect(s.sent[0].attachments).toBeUndefined();
  });

  it("two concurrent confirmations → one save, one buy; the second is 'Richiesta già in corso'", async () => {
    const s = setup();
    const d = draft(s);
    const input = { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" as const };
    const results = await Promise.allSettled([confirmShipment(s.db, input, "u1", s.deps), confirmShipment(s.db, input, "u2", s.deps)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason.message).toBe(SHIPMENT_BUSY);
    expect(s.paccofacile.calls.save).toBe(1);
    expect(s.paccofacile.calls.buy).toBe(1);
    // and once paid, a later confirmation never saves again
    await expect(confirmShipment(s.db, input, "u1", s.deps)).rejects.toThrow("La spedizione è già pagata.");
    expect(s.paccofacile.calls.save).toBe(1);
  });

  it("credit 0 → save only (creata, Da pagare); payShipment buys without a second save", async () => {
    const s = setup();
    s.paccofacile.creditCents = 0;
    const d = draft(s);
    const r = await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "costo" }, "u1", s.deps);
    expect(r.shipment.status).toBe("creata");
    expect(r.shipment.nextAction?.key).toBe("paga");
    expect(sp(r.shipment.nextAction!.label)).toBe("Paga 6,79 €");
    expect(sp(r.shipment.lastError!)).toBe("Credito insufficiente: hai 0,00 €, servono 6,79 €.");
    expect(r.shipment.customerPriceCents).toBe(679);
    expect(s.paccofacile.calls).toMatchObject({ save: 1, buy: 0 });
    expect(s.sent).toHaveLength(0);

    await expect(payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents }, "u1", s.deps)).rejects.toThrow("Credito insufficiente");
    expect(s.paccofacile.calls.buy).toBe(0);

    s.paccofacile.creditCents = 2000;
    const paid = await payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents }, "u1", s.deps);
    expect(paid.shipment.status).toBe("pagata");
    expect(paid.shipment.lastError).toBeNull();
    expect(s.paccofacile.calls).toMatchObject({ save: 1, buy: 1 });
    expect(s.paccofacile.creditCents).toBe(2000 - 679);
  });

  it("confirm on a creata shipment pays it without saving again", async () => {
    const s = setup();
    s.paccofacile.creditCents = 0;
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps);
    s.paccofacile.creditCents = 1000;
    const r = await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "libero", customerPriceCents: 1000 }, "u1", s.deps);
    expect(r.shipment).toMatchObject({ status: "pagata", customerPriceCents: 1000, marginCents: 321 });
    expect(s.paccofacile.calls).toMatchObject({ save: 1, buy: 1 });
  });

  it("'Salva e paga dopo' saves without buying", async () => {
    const s = setup();
    const d = draft(s);
    const r = await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", payLater: true }, "u1", s.deps);
    expect(r.shipment.status).toBe("creata");
    expect(r.shipment.lastError).toBeNull();
    expect(s.paccofacile.calls).toMatchObject({ save: 1, buy: 0, credit: 0 });
  });

  it("save refused (validation) → bozza with lastError in Italian, marker cleared", async () => {
    const s = setup();
    const d = draft(s);
    s.paccofacile.failures.push({
      op: "save",
      status: 400,
      body: { header: { status: "ERROR", notification: { code: 5000, messages: { errors: { pickup: { "pickup.phone": ["The pickup.phone field is required."] } } } } }, data: [] },
    });
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps)).rejects.toThrow(
      "Paccofacile chiede altri dati. telefono del mittente.",
    );
    const r = row(s, d.id);
    expect(r).toMatchObject({ status: "bozza", lastError: "Paccofacile chiede altri dati. telefono del mittente.", saveStartedAt: null, pfShipmentId: null });
    // fixed and retried: a new save is fine (the first one was refused)
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps);
    expect(row(s, d.id).status).toBe("pagata");
    expect(s.paccofacile.calls.save).toBe(2);
  });

  it("save without an answer (network) → errore 'Verifica su Paccofacile', never saved again", async () => {
    const s = setup();
    const d = draft(s);
    s.paccofacile.failures.push({ op: "save", network: true });
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps)).rejects.toThrow(SAVE_UNCERTAIN);
    expect(row(s, d.id)).toMatchObject({ status: "errore", lastError: SAVE_UNCERTAIN });
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps)).rejects.toThrow(SAVE_UNCERTAIN);
    expect(s.paccofacile.calls.save).toBe(1);
  });

  it("crash after saveStartedAt (no pfShipmentId) → errore on the next request, no save", async () => {
    const s = setup();
    const d = draft(s);
    s.db.update(shipment).set({ saveStartedAt: START }).where(eq(shipment.id, d.id)).run();
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps)).rejects.toThrow(SAVE_UNCERTAIN);
    expect(row(s, d.id).status).toBe("errore");
    expect(s.paccofacile.calls.save).toBe(0);
  });

  it("crash after buyStartedAt → errore 'Pagamento da verificare', no second buy", async () => {
    const s = setup();
    s.paccofacile.creditCents = 0;
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps);
    s.paccofacile.creditCents = 5000;
    s.db.update(shipment).set({ buyStartedAt: START }).where(eq(shipment.id, d.id)).run(); // the process died during buy
    await expect(payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents }, "u1", s.deps)).rejects.toThrow("Pagamento da verificare");
    expect(row(s, d.id)).toMatchObject({ status: "errore", lastError: BUY_UNCERTAIN });
    expect(s.paccofacile.calls.buy).toBe(0);
    await expect(payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents }, "u1", s.deps)).rejects.toThrow("Pagamento da verificare");
    expect(s.paccofacile.calls.buy).toBe(0);
    expect(notes(s)).toContain(`Ritiro da controllare: ${BUY_UNCERTAIN}`);
  });

  it("buy refused → creata with lastError; buy without an answer → errore", async () => {
    const s = setup();
    const d = draft(s);
    s.paccofacile.failures.push({ op: "buy", status: 400, body: { header: { status: "ERROR", notification: { code: 4000, messages: ["ERROR_X"] } }, data: [] } });
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps)).rejects.toThrow(
      "Spedizione creata ma non pagata. Il credito non è stato scalato.",
    );
    expect(row(s, d.id)).toMatchObject({ status: "creata", buyStartedAt: null });
    s.paccofacile.failures.push({ op: "buy", network: true });
    await expect(payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents }, "u1", s.deps)).rejects.toThrow(BUY_UNCERTAIN);
    expect(row(s, d.id).status).toBe("errore");
    expect(s.paccofacile.calls).toMatchObject({ save: 1, buy: 2 });
  });

  it("price changed since the sheet was shown → nothing saved", async () => {
    const s = setup();
    const d = draft(s);
    const e = await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", expectedCostCents: 600 }, "u1", s.deps).catch(
      (x: Error) => x,
    );
    expect(sp((e as Error).message)).toBe("Il prezzo è cambiato: ora 6,79 € (prima 6,00 €).");
    expect(s.paccofacile.calls.save).toBe(0);
  });

  it("live without billing settings → clear Italian error before any write", async () => {
    const s = setup();
    const deps: Deps = { ...s.deps, shipping: () => createFakePaccofacileClient(s.paccofacile, "live") };
    const d = draft(s);
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", deps)).rejects.toThrow(BILLING_MISSING);
    expect(s.paccofacile.calls.save).toBe(0);
    updateSettings(s.db, { shipping: { billing: { type: 2, date: 1 } } });
    const r = await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", deps);
    expect(r.shipment.environment).toBe("live");
  });

  it("sheet quoted in Prova, settings now Reale, same price → nothing saved or paid", async () => {
    const s = setup();
    const d = draft(s);
    updateSettings(s.db, { shipping: { billing: { type: 2, date: 1 } } });
    const deps: Deps = { ...s.deps, shipping: () => createFakePaccofacileClient(s.paccofacile, "live") };
    const credit = s.paccofacile.creditCents;
    await expect(confirmShipment(s.db, { shipmentId: d.id, environment: "sandbox", serviceId: 108, pricingMode: "gratis" }, "u1", deps)).rejects.toThrow(
      "da Prova a Reale",
    );
    expect(s.paccofacile.calls).toMatchObject({ save: 0, buy: 0 });
    expect(s.paccofacile.creditCents).toBe(credit);
    expect(row(s, d.id)).toMatchObject({ status: "bozza", environment: "sandbox", pfShipmentId: null });
  });

  it("sheet quoted in Reale, settings now Prova: 'Salva e paga dopo' saves nothing", async () => {
    const s = setup();
    const d = draft(s);
    await expect(
      confirmShipment(s.db, { shipmentId: d.id, environment: "live", serviceId: 108, pricingMode: "gratis", payLater: true }, "u1", s.deps),
    ).rejects.toThrow("da Reale a Prova");
    expect(s.paccofacile.calls.save).toBe(0);
  });

  it("'Ritiro prenotato' also without printer; no email when the switch is off", async () => {
    const s = setup();
    const v = await bought(s, { serviceId: 110 });
    expect(v.printerRequired).toBe(false);
    expect(s.sent.map((m) => m.subject)).toEqual([`Ritiro del suo dispositivo — pratica ${s.job.code}`]);

    const s2 = setup();
    const v2 = await bought(s2, { notifyCustomer: false });
    expect(v2.status).toBe("pagata");
    expect(s2.sent).toHaveLength(0);
    expect(row(s2, v2.id).customerNotifiedAt).toBeNull();
  });

  it("closed job → no shipment changes", async () => {
    const s = setup();
    const d = draft(s);
    await changeStatus(s.db, { jobId: s.job.id, to: "riconsegnato", byUserId: "u1", sendEmail: false }, s.deps);
    expect(() => draft(s)).toThrow("La pratica è chiusa");
    void d;
  });
});

describe("labels", () => {
  it("backoff 1, 2, 5, 10, 30, 30 minutes, none after 24 h", () => {
    const p = START;
    const mins = [1, 2, 3, 4, 5, 6].map((n) => (nextLabelAttempt(n, p, START)!.getTime() - START.getTime()) / MIN);
    expect(mins).toEqual([1, 2, 5, 10, 30, 30]);
    expect(nextLabelAttempt(9, p, new Date(START.getTime() + 24 * 60 * MIN))).toBeNull();
  });

  it("label ready at the 4th attempt → etichetta_pronta, PDF stored, label email once even with two concurrent ticks", async () => {
    const s = setup();
    s.paccofacile.labelReadyAfter = 3;
    const v = await bought(s); // attempt 1 (not ready), GLS: the customer prints
    expect(v.status).toBe("pagata");
    s.advance(1 * MIN);
    await shippingTick(s.db, s.deps); // attempt 2
    expect(row(s, v.id).labelNextAttemptAt!.getTime()).toBe(s.now.getTime() + 2 * MIN);
    s.advance(2 * MIN);
    await shippingTick(s.db, s.deps); // attempt 3
    expect(row(s, v.id)).toMatchObject({ status: "pagata", labelAttempts: 3, lastError: null });
    expect(row(s, v.id).labelNextAttemptAt!.getTime()).toBe(s.now.getTime() + 5 * MIN);
    s.advance(4 * MIN);
    await shippingTick(s.db, s.deps); // not due yet
    expect(s.paccofacile.calls.label).toBe(3);
    s.advance(1 * MIN);
    await Promise.all([shippingTick(s.db, s.deps), shippingTick(s.db, s.deps)]); // attempt 4, twice
    const r = row(s, v.id);
    expect(r.status).toBe("etichetta_pronta");
    expect(s.paccofacile.calls.label).toBe(4);
    expect(r.trackingNumbers).toEqual([`FAKE${r.pfShipmentId}`]);
    expect(r.labelFiles).toHaveLength(1);
    expect(r.labelFiles[0].path).toMatch(new RegExp(`^${s.job.id}/spedizioni/${r.id}-1-label-ldv\\.pdf$`));
    expect(existsSync(path.join(uploadsDir(), r.labelFiles[0].path))).toBe(true);
    expect(r.labelNextAttemptAt).toBeNull();
    expect(r.customerLabelSentAt).not.toBeNull();
    await shippingTick(s.db, s.deps);
    s.advance(60 * MIN);
    await shippingTick(s.db, s.deps);
    await refreshLabel(s.db, { shipmentId: v.id }, "u1", s.deps);
    const labelMails = s.sent.filter((m) => m.subject.startsWith("Ecco l'etichetta"));
    expect(labelMails).toHaveLength(1);
    expect(labelMails[0].attachments).toHaveLength(1);
    expect(labelMails[0].attachments![0].filename).toBe(`etichetta-${s.job.code}.pdf`);
    expect(labelMails[0].attachments![0].content.toString("latin1", 0, 5)).toBe("%PDF-");
    expect(labelMails[0].text).not.toContain("6,79");
    expect(s.paccofacile.calls.label).toBe(4);
    expect(notes(s).filter((n) => n.startsWith("Etichetta pronta"))).toHaveLength(1);
  });

  it("label never ready: stays pagata (no error), stops after 24 h with a UI flag", async () => {
    const s = setup();
    s.paccofacile.labelReadyAfter = 1000;
    const v = await bought(s);
    s.paccofacile.failures.push({ op: "label", network: true });
    s.advance(MIN);
    await shippingTick(s.db, s.deps);
    expect(row(s, v.id)).toMatchObject({ status: "pagata", lastError: null });
    s.advance(24 * 60 * MIN);
    await shippingTick(s.db, s.deps);
    const r = row(s, v.id);
    expect(r.status).toBe("pagata");
    expect(r.labelNextAttemptAt).toBeNull();
    expect(listJobShipments(s.db, s.job.id, s.now)[0].labelStalled).toBe(true);
    const calls = s.paccofacile.calls.label;
    s.advance(60 * MIN);
    await shippingTick(s.db, s.deps);
    expect(s.paccofacile.calls.label).toBe(calls);
    expect(notes(s)).toContain("Paccofacile non ha ancora preparato l'etichetta dopo 24 ore: aprila da Paccofacile.");
  });

  it("cancelled job → the worker neither downloads nor writes", async () => {
    const s = setup();
    const v = await bought(s);
    await changeStatus(s.db, { jobId: s.job.id, to: "annullato", byUserId: "u1", sendEmail: false }, s.deps);
    const before = row(s, v.id);
    const notesBefore = notes(s).length;
    const mails = s.sent.length;
    s.advance(10 * MIN);
    await shippingTick(s.db, s.deps);
    expect(s.paccofacile.calls.label).toBe(1);
    expect(s.paccofacile.calls.detail).toBe(0);
    expect(row(s, v.id)).toEqual(before);
    expect(notes(s)).toHaveLength(notesBefore);
    expect(s.sent).toHaveLength(mails);
    expect(existsSync(path.join(uploadsDir(), s.job.id, "spedizioni"))).toBe(false);
  });

  it("return: label + first tracking → 'In viaggio' email once, calendar event for the assignees", async () => {
    const s = setup();
    s.db.delete(jobAssignee).where(eq(jobAssignee.jobId, s.job.id)).run();
    s.db.insert(jobAssignee).values({ jobId: s.job.id, userId: "u2" }).run();
    const v = await bought(s, { direction: "ritorno" });
    expect(v.status).toBe("pagata");
    expect(s.sent).toHaveLength(0); // no "Ritiro prenotato" for a return
    const ev = s.db.select().from(event).where(eq(event.jobId, s.job.id)).get()!;
    expect(ev).toMatchObject({ kind: "consegna", allDay: true, title: "Corriere GLS in laboratorio, mattina" });
    expect(s.db.select().from(eventAssignee).where(eq(eventAssignee.eventId, ev.id)).all().map((a) => a.userId)).toEqual(["u2"]);
    expect(notes(s)).toContain("Spedizione al cliente prenotata: GLS, 03/12 mattina, costo 6,79 €, al cliente gratis");

    s.advance(MIN);
    await shippingTick(s.db, s.deps);
    await shippingTick(s.db, s.deps);
    const r = row(s, v.id);
    expect(r.status).toBe("etichetta_pronta");
    expect(r.customerNotifiedAt).not.toBeNull();
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].subject).toBe(`Il suo dispositivo è in partenza — pratica ${s.job.code}`);
    expect(s.sent[0].text).toContain(`Tracking: FAKE${r.pfShipmentId}`);
    expect(s.sent[0].text).toContain("https://gls-group.com/");
    expect(s.sent[0].attachments).toBeUndefined();
  });

  it("label route paths stay inside the uploads dir", () => {
    expect(labelAbsPath({ kind: "x", path: "../../etc/passwd" })).toBeNull();
    expect(labelAbsPath({ kind: "x", path: "j/spedizioni/a.pdf" })).toBe(path.join(uploadsDir(), "j/spedizioni/a.pdf"));
  });

  it("retention: label PDFs removed 90 days after delivery", async () => {
    const s = setup();
    const v = await bought(s);
    s.advance(MIN);
    await shippingTick(s.db, s.deps);
    const file = path.join(uploadsDir(), row(s, v.id).labelFiles[0].path);
    expect(existsSync(file)).toBe(true);
    await markDelivered(s.db, { shipmentId: v.id }, "u1", s.deps);
    s.advance(89 * 24 * 60 * MIN);
    await shippingTick(s.db, s.deps);
    expect(existsSync(file)).toBe(true);
    s.advance(2 * 24 * 60 * MIN);
    const res = await shippingTick(s.db, s.deps);
    expect(res.purged).toBe(1);
    expect(existsSync(file)).toBe(false);
    const r = row(s, v.id);
    expect(r.labelPurgedAt).not.toBeNull();
    expect(r.labelFiles).toEqual([]);
    expect(listJobShipments(s.db, s.job.id, s.now)[0]).toMatchObject({ labelUrl: null, labelPurged: true });
  });

  it("worker recovers interrupted purchases not running in this process", async () => {
    const s = setup();
    const d = draft(s);
    s.db.update(shipment).set({ saveStartedAt: START }).where(eq(shipment.id, d.id)).run();
    const res = await shippingTick(s.db, s.deps);
    expect(res.recovered).toBe(1);
    expect(row(s, d.id)).toMatchObject({ status: "errore", lastError: SAVE_UNCERTAIN });
  });
});

describe("job status hooks, delivery, cancellation", () => {
  it("riconsegnato → the paid return becomes consegnata", async () => {
    const s = setup();
    const v = await bought(s, { direction: "ritorno" });
    const pickup = draft(s, "ritiro");
    await changeStatus(s.db, { jobId: s.job.id, to: "riconsegnato", byUserId: "u1", sendEmail: false }, s.deps);
    expect(row(s, v.id)).toMatchObject({ status: "consegnata", labelNextAttemptAt: null });
    expect(row(s, v.id).deliveredAt).not.toBeNull();
    expect(row(s, pickup.id).status).toBe("bozza");
    expect(notes(s)).toContain("Spedizione al cliente segnata come consegnata");
  });

  it("annullato → drafts become annullata, paid shipments stay", async () => {
    const s = setup();
    const paid = await bought(s);
    const back = draft(s, "ritorno");
    await changeStatus(s.db, { jobId: s.job.id, to: "annullato", byUserId: "u1", sendEmail: false }, s.deps);
    expect(row(s, back.id).status).toBe("annullata");
    expect(row(s, paid.id).status).toBe("pagata");
  });

  it("markDelivered only after the purchase", async () => {
    const s = setup();
    const d = draft(s);
    await expect(markDelivered(s.db, { shipmentId: d.id }, "u1", s.deps)).rejects.toThrow("solo una spedizione pagata");
    const v = await bought(s, { direction: "ritorno" });
    const r = await markDelivered(s.db, { shipmentId: v.id }, "u1", s.deps);
    expect(r.status).toBe("consegnata");
  });

  it("cancel before payment is local; after payment it points to Paccofacile for the refund", async () => {
    const s = setup();
    const d = draft(s);
    const a = await cancelShipment(s.db, { shipmentId: d.id }, "u1", s.deps);
    expect(a).toMatchObject({ refundOnPaccofacile: false, shipment: { status: "annullata" } });
    const v = await bought(s, { direction: "ritorno" });
    const b = await cancelShipment(s.db, { shipmentId: v.id }, "u1", s.deps);
    expect(b.refundOnPaccofacile).toBe(true);
    expect(notes(s)).toContain("Spedizione al cliente annullata qui: per il rimborso chiedi l'annullamento su Paccofacile");
    await expect(cancelShipment(s.db, { shipmentId: v.id }, "u1", s.deps)).rejects.toThrow("La spedizione è conclusa.");
  });
});

describe("job page and templates", () => {
  it("JobPageData.shipments: cost and margin, no raw quote or file paths", async () => {
    const s = setup();
    const v = await bought(s);
    s.advance(MIN);
    await shippingTick(s.db, s.deps);
    const page = loadJobPage(s.db, s.job.id, "http://localhost:3000", s.now)!;
    expect(page.shipments).toHaveLength(1);
    const sh = page.shipments[0];
    expect(sh).toMatchObject({ id: v.id, costCents: 679, customerPriceCents: 0, marginCents: -679, labelUrl: `/api/spedizioni/${v.id}/etichetta` });
    const json = JSON.stringify(sh);
    expect(json).not.toContain("spedizioni/" + v.id + "-1");
    expect(json).not.toContain("quoteSnapshot");
    expect(json).not.toContain("saveStartedAt");
    expect(page.timeline.some((t) => t.kind === "note" && t.author === "Sistema")).toBe(true);
  });

  it("shipping templates: defaults, editable, placeholders validated", () => {
    const s = setup();
    const t = getSettings(s.db).shippingTemplates;
    expect(Object.keys(t)).toEqual(["ritiro_prenotato", "etichetta", "in_viaggio"]);
    updateSettings(s.db, { shippingTemplates: { in_viaggio: { subject: "Parte! {{tracking}}" } } });
    expect(getSettings(s.db).shippingTemplates.in_viaggio.subject).toBe("Parte! {{tracking}}");
    expect(getSettings(s.db).shippingTemplates.in_viaggio.body).toContain("{{link_tracking}}");
    expect(() => updateSettings(s.db, { shippingTemplates: { etichetta: { body: "{{costo}}" } } })).toThrow("{{costo}}");
    for (const tpl of Object.values(t)) expect(`${tpl.subject} ${tpl.body}`).not.toMatch(/costo|margine/i);
  });

  it("shippingVars: long date, time slot, tracking link with fallback", () => {
    const v = shippingVars({ carrier: "GLS", pickupDate: "2026-12-09", pickupRange: "PM", trackingNumbers: ["A1", "B2"] }, "http://x/s/t");
    expect(v).toEqual({
      corriere: "GLS",
      data_ritiro: "mercoledì 9 dicembre",
      fascia: "nel pomeriggio",
      tracking: "A1, B2",
      link_tracking: "https://gls-group.com/IT/it/servizi-online/ricerca-spedizioni/?match=A1",
    });
    expect(shippingVars({ carrier: "Sconosciuto", pickupDate: null, pickupRange: null, trackingNumbers: [] }, "http://x/s/t").link_tracking).toBe("http://x/s/t");
  });
});

void job;

describe("shipmentFailure (server actions)", () => {
  it("maps Paccofacile errors to Italian, keeps field errors, hides unknown errors", () => {
    expect(shipmentFailure(new PaccofacileError("rete", []), "t")).toEqual({ error: "Paccofacile non risponde. Riprova tra poco." });
    expect(shipmentFailure(new PaccofacileError("credito", ["CREDIT_NOT_ENOUGH"]), "t").error).toBe(
      "Credito Paccofacile insufficiente. Ricarica il conto e riprova.",
    );
    const f = shipmentFailure(new ShipmentAddressError("Manca", { customer: { phone: "Serve" } }), "t");
    expect(f).toEqual({ error: "Manca", fieldErrors: { customer: { phone: "Serve" } } });
    const orig = console.error;
    console.error = () => {};
    try {
      expect(shipmentFailure(new Error("boom /secret/path"), "t").error).toBe("Operazione non riuscita. Riprova tra poco.");
    } finally {
      console.error = orig;
    }
  });
});

describe("open points: expired pickup day and the way out of errore", () => {
  const DAY = 24 * 60 * MIN;

  it("pay after the pickup day passed → requote, nothing paid; accepted → new save with the new day, one buy", async () => {
    const s = setup();
    s.paccofacile.creditCents = 0;
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "costo" }, "u1", s.deps);
    const oldPf = row(s, d.id).pfShipmentId!;
    expect(row(s, d.id)).toMatchObject({ status: "creata", pickupDate: "2026-12-03" });
    s.paccofacile.creditCents = 5000;
    s.advance(2 * DAY); // Friday 4 December: Thursday's pickup is gone

    const r = await payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents }, "u1", s.deps);
    expect(r.requote).toEqual({
      previous: { pickupDate: "2026-12-03", pickupRange: "AM", costCents: 679 },
      next: { serviceId: 108, carrier: "GLS", pickupDate: "2026-12-07", pickupRange: "AM", costCents: 679 },
    });
    expect(row(s, d.id)).toMatchObject({ status: "creata", pfShipmentId: oldPf });
    expect(s.paccofacile.calls).toMatchObject({ save: 1, buy: 0 });

    // an accept that does not match the fresh quote is not paid either
    const stale = await payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents, accept: { pickupDate: "2026-12-03", pickupRange: "AM", costCents: 679 } }, "u1", s.deps);
    expect(stale.requote?.next.pickupDate).toBe("2026-12-07");
    expect(s.paccofacile.calls.buy).toBe(0);

    const paid = await payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents, accept: { pickupDate: "2026-12-07", pickupRange: "AM", costCents: 679 } }, "u1", s.deps);
    expect(paid.requote).toBeUndefined();
    expect(paid.shipment).toMatchObject({ status: "pagata", pickupDate: "2026-12-07", costCents: 679, customerPriceCents: 679 });
    expect(paid.shipment.pfShipmentId).not.toBe(oldPf);
    expect(s.paccofacile.calls).toMatchObject({ save: 2, buy: 1 });
    expect(notes(s).some((n) => n.startsWith("Data di ritiro passata: nuova richiesta a Paccofacile per lunedì 7 dicembre in mattinata.") && n.includes(`n. ${oldPf}, mai pagata`))).toBe(true);
  });

  /** A saved, unpaid shipment whose pickup day is gone; `second` changes the quote asked by the rebooking `save`. */
  async function expired() {
    const s = setup();
    s.paccofacile.creditCents = 0;
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "costo" }, "u1", s.deps);
    s.paccofacile.creditCents = 5000;
    s.advance(2 * DAY);
    const oldPf = row(s, d.id).pfShipmentId!;
    const accept = { pickupDate: "2026-12-07", pickupRange: "AM" as const, costCents: 679 };
    const second = (change: (q: QuoteResult) => QuoteResult | Promise<QuoteResult>) => {
      const base = s.deps.shipping(s.db)!;
      let n = 0;
      s.deps.shipping = () => ({ ...base, quote: async (body) => (++n === 2 ? change(await base.quote(body)) : base.quote(body)) });
    };
    const pay = () => payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents, accept }, "u1", s.deps);
    return { s, id: d.id, oldPf, pay, second };
  }
  const change108 = (set: Partial<QuoteResult["services"][number]>) => (q: QuoteResult) => ({
    ...q,
    services: q.services.map((x) => (x.serviceId === 108 ? { ...x, ...set } : x)),
  });

  it.each([
    ["price", { priceTotalCents: 720 }, { pickupDate: "2026-12-07", costCents: 720 }],
    ["pickup day", { pickupDate: "2026-12-08" }, { pickupDate: "2026-12-08", costCents: 679 }],
  ])("rebooking: the %s moves again → new proposal, still creata, nothing saved or paid", async (_, set, next) => {
    const t = await expired();
    t.second(change108(set));
    const r = await t.pay();
    expect(r.requote).toMatchObject({ previous: { pickupDate: "2026-12-03", costCents: 679 }, next });
    expect(r.shipment.status).toBe("creata");
    expect(row(t.s, t.id)).toMatchObject({ status: "creata", pfShipmentId: t.oldPf, pickupDate: "2026-12-03", costCents: 679 });
    expect(t.s.paccofacile.calls).toMatchObject({ save: 1, buy: 0 });
    expect(notes(t.s).some((n) => n.startsWith("Data di ritiro passata: nuova richiesta"))).toBe(false);
  });

  it("rebooking: an address error on the second check → clear message on the row, still payable later", async () => {
    const t = await expired();
    t.second(() => {
      throw new ShipmentAddressError("CAP e città del cliente non corrispondono, o la località non è servita. Controllali.", { customer: { city: "Controlla la città." } });
    });
    const e = await t.pay().catch((x) => x);
    expect(e).toBeInstanceOf(ShipmentAddressError);
    expect(e.message).toBe(`${REBOOK_FAILED} CAP e città del cliente non corrispondono, o la località non è servita. Controllali.`);
    expect(e.fields.customer.city).toBeTruthy();
    expect(row(t.s, t.id)).toMatchObject({ status: "creata", pfShipmentId: t.oldPf, lastError: e.message });
    expect(t.s.paccofacile.calls).toMatchObject({ save: 1, buy: 0 });
    const again = await t.pay();
    expect(again.shipment).toMatchObject({ status: "pagata", pickupDate: "2026-12-07", lastError: null });
  });

  it("rebooking: Paccofacile does not answer before the new save → nothing changes but the reason", async () => {
    const t = await expired();
    t.s.paccofacile.failures.push({ op: "credit", network: true }, { op: "credit", network: true }, { op: "credit", network: true });
    await expect(t.pay()).rejects.toThrow(REBOOK_FAILED);
    expect(row(t.s, t.id)).toMatchObject({ status: "creata", pfShipmentId: t.oldPf });
    expect(t.s.paccofacile.calls).toMatchObject({ save: 1, buy: 0 });
  });

  it("rebooking: the carrier keeps the price but offers no pickup day → bozza, nothing saved or paid", async () => {
    const t = await expired();
    t.second(change108({ pickupDate: null, pickupRange: null }));
    await expect(t.pay()).rejects.toThrow(PICKUP_GONE_NO_SERVICE);
    expect(row(t.s, t.id)).toMatchObject({ status: "bozza", pfShipmentId: null });
    expect(t.s.paccofacile.calls).toMatchObject({ save: 1, buy: 0 });
  });

  it("rebooking: the carrier disappears on the second quote → bozza with the reason, and 'Paga' repeats it", async () => {
    const t = await expired();
    t.second((q) => ({ ...q, services: q.services.filter((x) => x.serviceId !== 108) }));
    await expect(t.pay()).rejects.toThrow(PICKUP_GONE_NO_SERVICE);
    expect(row(t.s, t.id)).toMatchObject({ status: "bozza", pfShipmentId: null, saveStartedAt: null, lastError: PICKUP_GONE_NO_SERVICE });
    await expect(t.pay()).rejects.toThrow(`La spedizione è tornata in bozza, da richiedere di nuovo. ${PICKUP_GONE_NO_SERVICE}`);
    expect(t.s.paccofacile.calls).toMatchObject({ save: 1, buy: 0 });
  });

  it("confirm with a chosen day that is past or earlier than the first one offered → requote, no save", async () => {
    const s = setup();
    const d = draft(s);
    const past = await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", pickupDate: "2026-12-01", pickupRange: "AM" }, "u1", s.deps);
    expect(past.requote?.next).toMatchObject({ pickupDate: "2026-12-03", pickupRange: "AM", costCents: 679 });
    const early = await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", pickupDate: "2026-12-02", pickupRange: "PM" }, "u1", s.deps);
    expect(early.requote).toBeDefined();
    expect(s.paccofacile.calls.save).toBe(0);
    expect(row(s, d.id).status).toBe("bozza");
    const later = await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", pickupDate: "2026-12-04", pickupRange: "PM" }, "u1", s.deps);
    expect(later.shipment).toMatchObject({ status: "pagata", pickupDate: "2026-12-04", pickupRange: "PM" });
  });

  it("errore without a Paccofacile id: 'Non risulta creata' → bozza and the request can be sent again", async () => {
    const s = setup();
    const d = draft(s);
    s.paccofacile.failures.push({ op: "save", network: true });
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps)).rejects.toThrow(SAVE_UNCERTAIN);
    await expect(resolveShipmentError(s.db, { shipmentId: d.id, outcome: "pagata" }, "u1", s.deps)).rejects.toThrow("non ha un numero Paccofacile");
    const r = await resolveShipmentError(s.db, { shipmentId: d.id, outcome: "non_creata" }, "u1", s.deps);
    expect(r.shipment).toMatchObject({ status: "bozza", lastError: null });
    expect(row(s, d.id).saveStartedAt).toBeNull();
    expect(notes(s)).toContain("Verificato su Paccofacile: ritiro non creato. Torna in bozza: si può richiedere di nuovo.");
    const again = await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps);
    expect(again.shipment.status).toBe("pagata");
    expect(s.paccofacile.calls).toMatchObject({ save: 2, buy: 1 });
  });

  it("payment uncertain: 'Non risulta pagata' → creata and Paga buys without saving again", async () => {
    const s = setup();
    const d = draft(s, "ritorno");
    s.paccofacile.failures.push({ op: "buy", network: true });
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps)).rejects.toThrow(BUY_UNCERTAIN);
    await expect(resolveShipmentError(s.db, { shipmentId: d.id, outcome: "non_creata" }, "u1", s.deps)).rejects.toThrow("già un numero Paccofacile");
    const r = await resolveShipmentError(s.db, { shipmentId: d.id, outcome: "non_pagata" }, "u1", s.deps);
    expect(r.shipment).toMatchObject({ status: "creata", lastError: null });
    expect(notes(s)).toContain("Verificato su Paccofacile: spedizione al cliente creata ma non pagata. Da pagare.");
    const paid = await payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents }, "u1", s.deps);
    expect(paid.shipment.status).toBe("pagata");
    expect(s.paccofacile.calls).toMatchObject({ save: 1, buy: 2 });
  });

  it("payment uncertain: 'Risulta pagata' → pagata, label fetched, never a second buy", async () => {
    const s = setup();
    s.paccofacile.labelReadyAfter = 0;
    const d = draft(s);
    s.paccofacile.failures.push({ op: "buy", network: true });
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps)).rejects.toThrow(BUY_UNCERTAIN);
    const r = await resolveShipmentError(s.db, { shipmentId: d.id, outcome: "pagata" }, "u1", s.deps);
    expect(r.shipment.purchasedAt).not.toBeNull();
    expect(["pagata", "etichetta_pronta"]).toContain(r.shipment.status);
    expect(s.paccofacile.calls.buy).toBe(1);
    expect(s.paccofacile.calls.label).toBeGreaterThanOrEqual(1);
    expect(notes(s)).toContain("Verificato su Paccofacile: ritiro pagato. Recupero l'etichetta.");
    await expect(resolveShipmentError(s.db, { shipmentId: d.id, outcome: "pagata" }, "u1", s.deps)).rejects.toThrow("non è più da controllare");
  });
});

describe("intake: Salva e richiedi ritiro", () => {
  function intake(s: Setup, pickup: unknown) {
    return createJob(
      s.db,
      intakeInput.parse({
        workspace: "rd",
        customerId: s.customerId,
        devices: [{ type: "hdd", brand: "WD", model: "Blue", serial: "WD-BBB222" }],
        symptoms: [],
        description: "Disco non rilevato",
        intakeMode: "corriere",
        urgency: "standard",
        pickup,
      }),
      "u1",
      s.deps,
    ).job;
  }

  it("creates the pickup bozza and saves the address completed inline, in the job transaction", () => {
    const s = setup({}, { address: null });
    const address = { ...CUSTOMER_ADDRESS, street: "Via Appia", number: "3" };
    const j = intake(s, { serviceId: 108, insuranceCents: 20000, address });
    const rows = s.db.select().from(shipment).where(eq(shipment.jobId, j.id)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: "ritiro", status: "bozza", serviceId: 108, insuranceCents: 20000, pricingMode: getSettings(s.db).shipping.defaultPricing.ritiro });
    expect(rows[0].parcels.length).toBe(1);
    expect(rows[0].sender).toMatchObject({ street: "Via Appia", number: "3", name: "Mario Rossi" });
    const c = s.db.select().from(customer).where(eq(customer.id, s.customerId)).get()!;
    expect(c.addressParts).toMatchObject({ street: "Via Appia", number: "3", city: "Roma" });
    expect(c.address).toContain("Via Appia 3");
    // the sheet opens on that draft with the carrier preselected
    const page = loadJobPage(s.db, j.id, "http://x", s.now)!;
    expect(page.shipments[0]).toMatchObject({ status: "bozza", serviceId: 108, nextAction: { key: "completa" } });
  });

  it("saves the job even when Paccofacile is down (no call at intake) and skips the pickup for counter jobs", () => {
    const s = setup();
    const down = { ...s.deps, shipping: () => { throw new PaccofacileError("rete", []); } } as Deps;
    const j = createJob(
      s.db,
      intakeInput.parse({
        workspace: "rd",
        customerId: s.customerId,
        devices: [{ type: "hdd", serial: "WD-CCC333" }],
        symptoms: [],
        description: "Disco non rilevato",
        intakeMode: "corriere",
        urgency: "standard",
        pickup: {},
      }),
      "u1",
      down,
    ).job;
    expect(s.db.select().from(shipment).where(eq(shipment.jobId, j.id)).all().map((r) => r.status)).toEqual(["bozza"]);
    const counter = createJob(
      s.db,
      intakeInput.parse({
        workspace: "rd",
        customerId: s.customerId,
        devices: [{ type: "hdd", serial: "WD-DDD444" }],
        symptoms: [],
        description: "Disco non rilevato",
        intakeMode: "banco",
        urgency: "standard",
        pickup: {},
      }),
      "u1",
      s.deps,
    ).job;
    expect(s.db.select().from(shipment).where(eq(shipment.jobId, counter.id)).all()).toHaveLength(0);
  });
});

describe("review regressions", () => {
  it("a job cancelled while `save` runs: the shipment is saved but never bought", async () => {
    const s = setup();
    const d = draft(s);
    const base = s.deps.shipping(s.db)!;
    const deps = {
      ...s.deps,
      shipping: () => ({
        ...base,
        save: async (body: Parameters<typeof base.save>[0]) => {
          await changeStatus(s.db, { jobId: s.job.id, to: "annullato", byUserId: "u2", sendEmail: false }, s.deps);
          expect(row(s, d.id).status).toBe("bozza"); // the cancel hook leaves an in-flight draft alone
          return base.save(body);
        },
      }),
    } as Deps;
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", deps)).rejects.toThrow();
    expect(row(s, d.id).status).toBe("creata");
    expect(s.paccofacile.calls.buy ?? 0).toBe(0);
  });

  it("confirm on a `creata` shipment with another service is refused, nothing bought", async () => {
    const s = setup();
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "costo", payLater: true }, "u1", s.deps);
    const saved = row(s, d.id);
    const q = await quoteShipment(s.db, { jobId: s.job.id, direction: "ritiro", parcels: saved.parcels }, s.deps);
    const other = q.services.find((x) => x.serviceId !== 108)!;
    await expect(
      confirmShipment(s.db, { shipmentId: d.id, serviceId: other.serviceId, pricingMode: "costo", expectedCostCents: other.priceTotalCents }, "u1", s.deps),
    ).rejects.toThrow(SAVED_DIFFERENT);
    expect(row(s, d.id).status).toBe("creata");
    expect(s.paccofacile.calls.buy ?? 0).toBe(0);
  });

  it("a second active shipment in the same direction is refused", async () => {
    const s = setup();
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", s.deps);
    expect(() => draft(s)).toThrow(ALREADY_ACTIVE.ritiro);
    // the other direction is still free
    expect(draft(s, "ritorno").status).toBe("bozza");
  });

  it("a cancelled shipment does not block a new one", async () => {
    const s = setup();
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", payLater: true }, "u1", s.deps);
    await cancelShipment(s.db, { shipmentId: d.id }, "u1", s.deps);
    expect(draft(s).status).toBe("bozza");
  });

  it("a past pickup day is never sent to Paccofacile, with or without a first slot", async () => {
    for (const noSlot of [false, true]) {
      const s = setup();
      const d = draft(s);
      const base = s.deps.shipping(s.db)!;
      const deps = noSlot
        ? ({
            ...s.deps,
            shipping: () => ({
              ...base,
              quote: async (body: Parameters<typeof base.quote>[0]) => {
                const q = await base.quote(body);
                return { ...q, services: q.services.map((x) => ({ ...x, pickupDate: null, pickupRange: null })) };
              },
            }),
          } as Deps)
        : s.deps;
      const run = confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", pickupDate: "2026-11-30", pickupRange: "AM" }, "u1", deps);
      if (noSlot) await expect(run).rejects.toThrow("La data di ritiro scelta è passata");
      else expect((await run).requote).toBeDefined();
      expect(s.paccofacile.calls.save).toBe(0);
      expect(row(s, d.id).status).toBe("bozza");
    }
  });

  it("pickup today still bookable, then the payment fails → the reason, not 'date passed'", async () => {
    const s = setup();
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", payLater: true }, "u1", s.deps);
    const day = row(s, d.id).pickupDate!;
    s.advance(new Date(`${day}T07:00:00Z`).getTime() - s.now.getTime()); // 8:00 in Rome, that day
    const base = s.deps.shipping(s.db)!;
    s.deps.shipping = () => ({
      ...base,
      // the carrier still picks up today, but Paccofacile does not answer on the credit
      quote: async (body) => {
        const q = await base.quote(body);
        return { ...q, services: q.services.map((x) => (x.serviceId === 108 ? { ...x, pickupDate: day, pickupRange: "AM" as const } : x)) };
      },
      credit: async () => {
        throw new PaccofacileError("rete", []);
      },
    });
    const e = await payShipment(s.db, { shipmentId: d.id, expectedCostCents: row(s, d.id).costCents }, "u1", s.deps).catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e.message).not.toContain(REBOOK_FAILED);
    expect(row(s, d.id).lastError ?? "").not.toContain(REBOOK_FAILED);
    expect(row(s, d.id).status).toBe("creata");
    expect(s.paccofacile.calls.buy ?? 0).toBe(0);
  });

  it("paying needs the price the operator saw; a shipment changed elsewhere is not paid", async () => {
    const s = setup();
    const d = draft(s);
    await expect(confirmShipmentRaw(s.db, { shipmentId: d.id, environment: "sandbox", serviceId: 108, pricingMode: "gratis" }, "u1", s.deps)).rejects.toThrow("Aggiorna la pagina prima di pagare.");
    expect(s.paccofacile.calls.save ?? 0).toBe(0);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", payLater: true }, "u1", s.deps);
    await expect(payShipment(s.db, { shipmentId: d.id, expectedCostCents: 500 }, "u1", s.deps)).rejects.toThrow(PAY_CHANGED);
    expect(s.paccofacile.calls.buy ?? 0).toBe(0);
  });

  it("cancel after a restart during buy (worker not passed yet) → counts as paid, refund on Paccofacile", async () => {
    const s = setup();
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", payLater: true }, "u1", s.deps);
    s.db.update(shipment).set({ buyStartedAt: START }).where(eq(shipment.id, d.id)).run(); // the process died during buy
    const r = await cancelShipment(s.db, { shipmentId: d.id }, "u1", s.deps);
    expect(r.refundOnPaccofacile).toBe(true);
  });

  it("label worker: a shipment of the other environment is never asked for its detail", async () => {
    const s = setup();
    const paid = await bought(s);
    s.db.update(shipment).set({ status: "etichetta_pronta", trackingNumbers: [], environment: "live" }).where(eq(shipment.id, paid.id)).run();
    const before = s.paccofacile.calls.detail ?? 0;
    await refreshLabel(s.db, { shipmentId: paid.id }, "u1", s.deps).catch(() => null);
    expect(s.paccofacile.calls.detail ?? 0).toBe(before);
  });

  it("saved by another Paccofacile account → never paid, its label never asked", async () => {
    const s = setup();
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis", payLater: true }, "u1", s.deps);
    expect(row(s, d.id).pfAccount).toBe("FAKE");
    const base = s.deps.shipping(s.db)!;
    const deps = { ...s.deps, shipping: () => ({ ...base, accountNumber: "OTHER" }) } as Deps;
    const cost = row(s, d.id).costCents;
    await expect(payShipment(s.db, { shipmentId: d.id, expectedCostCents: cost }, "u1", deps)).rejects.toThrow(OTHER_ACCOUNT);
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", deps)).rejects.toThrow(OTHER_ACCOUNT);
    expect(s.paccofacile.calls.buy ?? 0).toBe(0);

    const s2 = setup();
    s2.paccofacile.labelReadyAfter = 99;
    const paid = await bought(s2);
    const calls = () => [s2.paccofacile.calls.label ?? 0, s2.paccofacile.calls.detail ?? 0];
    const before = calls();
    const other = s2.deps.shipping(s2.db)!;
    await refreshLabel(s2.db, { shipmentId: paid.id }, "u1", { ...s2.deps, shipping: () => ({ ...other, accountNumber: "OTHER" }) } as Deps);
    expect(calls()).toEqual(before);
    expect(row(s2, paid.id).status).toBe("pagata");
  });

  it("label download: a shipment delivered meanwhile stays consegnata", async () => {
    const s = setup();
    s.paccofacile.labelReadyAfter = 99;
    const paid = await bought(s);
    s.paccofacile.labelReadyAfter = 0;
    const base = s.deps.shipping(s.db)!;
    s.deps.shipping = () => ({
      ...base,
      label: async (id: number) => {
        s.db.update(shipment).set({ status: "consegnata" }).where(eq(shipment.id, paid.id)).run(); // riconsegnato meanwhile
        return base.label(id);
      },
    });
    await refreshLabel(s.db, { shipmentId: paid.id }, "u1", s.deps);
    expect(row(s, paid.id).status).toBe("consegnata");
  });

  it("the pickup day passes between save and buy → nothing paid, the next 'Paga' rebooks", async () => {
    const s = setup();
    const d = draft(s);
    const base = s.deps.shipping(s.db)!;
    const deps = {
      ...s.deps,
      shipping: () => ({
        ...base,
        save: async (body: Parameters<typeof base.save>[0]) => {
          const r = await base.save(body);
          s.advance(2 * 24 * 60 * 60_000);
          return r;
        },
      }),
    } as Deps;
    await expect(confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "gratis" }, "u1", deps)).rejects.toThrow(PICKUP_EXPIRED_BEFORE_BUY);
    expect(row(s, d.id).status).toBe("creata");
    expect(s.paccofacile.calls.buy ?? 0).toBe(0);
  });

  /** A `creata` shipment on its pickup day, with the saved slot still offered by a fresh quote. */
  async function savedForToday() {
    const s = setup();
    const d = draft(s);
    await confirmShipment(s.db, { shipmentId: d.id, serviceId: 108, pricingMode: "costo", payLater: true }, "u1", s.deps);
    const saved = row(s, d.id);
    const day = saved.pickupDate!;
    s.advance(new Date(`${day}T07:00:00Z`).getTime() - s.now.getTime());
    const base = s.deps.shipping(s.db)!;
    const deps = {
      ...s.deps,
      shipping: () => ({
        ...base,
        quote: async (body: Parameters<typeof base.quote>[0]) => {
          const q = await base.quote(body);
          return { ...q, services: q.services.map((x) => (x.serviceId === 108 ? { ...x, pickupDate: day, pickupRange: "AM" as const } : x)) };
        },
      }),
    } as Deps;
    return { s, id: d.id, day, cost: saved.costCents!, deps };
  }

  it("pickup today, still bookable: a stale sheet showing another price pays nothing", async () => {
    const { s, id, day, cost, deps } = await savedForToday();
    const stale = { shipmentId: id, serviceId: 108, pricingMode: "costo" as const, pickupDate: day, pickupRange: "AM" as const, expectedCostCents: 1 };
    await expect(confirmShipment(s.db, stale, "u1", deps)).rejects.toThrow(PAY_CHANGED);
    expect(s.paccofacile.calls.buy ?? 0).toBe(0);
    expect(row(s, id).status).toBe("creata");
    const r = await confirmShipment(s.db, { ...stale, expectedCostCents: cost }, "u1", deps);
    expect(r.shipment.status).toBe("pagata");
    expect(s.paccofacile.calls.buy).toBe(1);
  });

  it("pickup today, still bookable: an accepted new price that is not the saved one pays nothing", async () => {
    const { s, id, day, cost, deps } = await savedForToday();
    const accept = { pickupDate: day, pickupRange: "AM" as const, costCents: cost + 100 };
    await expect(payShipment(s.db, { shipmentId: id, expectedCostCents: cost, accept }, "u1", deps)).rejects.toThrow(PAY_CHANGED);
    expect(s.paccofacile.calls.buy ?? 0).toBe(0);
    expect(row(s, id).status).toBe("creata");
    await payShipment(s.db, { shipmentId: id, expectedCostCents: cost }, "u1", deps);
    expect(s.paccofacile.calls.buy).toBe(1);
  });
});
