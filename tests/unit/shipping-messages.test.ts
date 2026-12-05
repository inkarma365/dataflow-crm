import { fakePriceCents } from "@/server/paccofacile/fake";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { returnHint, ShipmentPanel } from "@/components/public/shipment-panel";
import { customer, note, shipment, user } from "@/db/schema";
import { emptyAddressParts, type ShipmentParty } from "@/domain/address";
import { customerEmailKind } from "@/domain/shipping";
import { createCustomer, type CustomerInput } from "@/server/customers";
import { createJob, intakeInput } from "@/server/jobs";
import { loadPublicJob } from "@/server/public-job";
import { getSettings, updateSettings } from "@/server/settings";
import { confirmShipment, createDraft, CUSTOMER_WITHOUT_EMAIL, listJobShipments, NO_SHIPMENT_EMAIL, sendShipmentNotice } from "@/server/shipments";

const KEY = Buffer.alloc(32, 7).toString("base64");
let dataDir = "";
beforeAll(() => {
  process.env.SECRETS_KEY = KEY;
  dataDir = mkdtempSync(path.join(tmpdir(), "crm-shipping-messages-"));
  process.env.DATA_DIR = dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

/** Wednesday 2 December 2026: the first pickup is Thursday 3. */
const NOW = new Date("2026-12-02T09:00:00Z");
const INPOST = 110; // no printer
const GLS = 108; // the customer prints the label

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

function setup(c: Partial<CustomerInput> = {}) {
  const db = createTestDb();
  db.insert(user).values({ id: "u1", name: "Anna", email: "anna@x.it", role: "user" }).run();
  const cust = createCustomer(db, { name: "Mario Rossi", phone: "+39 347 123 4567", email: "mario@example.com", ...c });
  db.update(customer)
    .set({ addressParts: { ...emptyAddressParts(), street: "Via Roma", number: "12", postalCode: "00184", city: "Roma", province: "RM" } })
    .where(eq(customer.id, cust.id))
    .run();
  updateSettings(db, { shipping: { lab: LAB } });
  const t = testDeps();
  t.paccofacile.labelReadyAfter = 0; // the label is there at the first attempt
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
  return { db, job: j, ...t };
}

type Setup = ReturnType<typeof setup>;

async function bought(s: Setup, direction: "ritiro" | "ritorno", serviceId: number, notifyCustomer = true) {
  const d = createDraft(s.db, { jobId: s.job.id, direction }, "u1", s.deps);
  const r = await confirmShipment(s.db, { shipmentId: d.id, environment: "sandbox", serviceId, pricingMode: "libero", customerPriceCents: 1500, notifyCustomer, expectedCostCents: fakePriceCents(s.paccofacile, serviceId, d.parcels.map((p) => (p.type === "pacco" ? Math.max(1, p.weightGrams / 1000) : 1)), d.insuranceCents) }, "u1", s.deps);
  return r.shipment;
}

const waText = (url: string | null) => decodeURIComponent(url!.split("?text=")[1]);
const withAttachment = (s: Setup) => s.sent.filter((m) => m.attachments?.length);

describe("customer emails about shipments", () => {
  it("sends the label by email only when the customer has to print it, even with the switch off", async () => {
    const printer = setup();
    await bought(printer, "ritiro", GLS, false);
    expect(printer.sent).toHaveLength(1);
    expect(withAttachment(printer)).toHaveLength(1);

    const noPrinter = setup();
    await bought(noPrinter, "ritiro", INPOST);
    expect(noPrinter.sent).toHaveLength(1);
    expect(withAttachment(noPrinter)).toHaveLength(0);
  });

  it("sends again the email that fits, with the PDF only for the label", async () => {
    const s = setup();
    const v = await bought(s, "ritiro", GLS);
    expect(v.emailKind).toBe("etichetta");
    s.sent.length = 0;
    const r = await sendShipmentNotice(s.db, { shipmentId: v.id }, "u1", s.deps);
    expect(r.emailSent).toBe(true);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].to).toBe("mario@example.com");
    expect(s.sent[0].attachments![0].filename).toBe(`etichetta-${s.job.code}.pdf`);
    expect(r.shipment.customerLabelSentAt).toEqual(NOW);
    expect(s.db.select().from(note).where(eq(note.jobId, s.job.id)).all().map((n) => n.body)).toContain("Email «Ecco l'etichetta» inviata al cliente");

    const back = setup();
    const ret = await bought(back, "ritorno", GLS);
    expect(ret.emailKind).toBe("in_viaggio");
    back.sent.length = 0;
    await sendShipmentNotice(back.db, { shipmentId: ret.id }, "u1", back.deps);
    expect(back.sent[0].attachments).toBeUndefined();
    expect(back.sent[0].text).toContain(ret.trackingNumbers[0]);
    // never what the lab pays nor the margin
    for (const m of [...s.sent, ...back.sent]) expect(`${m.subject} ${m.text}`).not.toMatch(/6,79|margine|costo/i);
  });

  it("refuses without something to send or without an email", async () => {
    const s = setup();
    const d = createDraft(s.db, { jobId: s.job.id, direction: "ritiro" }, "u1", s.deps);
    await expect(sendShipmentNotice(s.db, { shipmentId: d.id }, "u1", s.deps)).rejects.toThrow(NO_SHIPMENT_EMAIL);
    const mute = setup({ email: "" });
    const v = await bought(mute, "ritiro", GLS);
    await expect(sendShipmentNotice(mute.db, { shipmentId: v.id }, "u1", mute.deps)).rejects.toThrow(CUSTOMER_WITHOUT_EMAIL);
    expect(mute.sent).toHaveLength(0);
  });

  it("picks the email by direction, printer and progress", () => {
    const base = { direction: "ritiro" as const, status: "etichetta_pronta" as const, pickupDate: "2026-12-03", trackingNumbers: ["X1"], printerRequired: true, hasLabel: true };
    expect(customerEmailKind(base, NOW)).toBe("etichetta");
    expect(customerEmailKind({ ...base, printerRequired: false }, NOW)).toBe("ritiro_prenotato");
    expect(customerEmailKind({ ...base, status: "pagata", hasLabel: false }, NOW)).toBe("ritiro_prenotato");
    expect(customerEmailKind({ ...base, pickupDate: "2026-12-01" }, NOW)).toBeNull(); // already picked up
    expect(customerEmailKind({ ...base, direction: "ritorno" }, NOW)).toBe("in_viaggio");
    expect(customerEmailKind({ ...base, direction: "ritorno", trackingNumbers: [] }, NOW)).toBeNull();
    expect(customerEmailKind({ ...base, status: "consegnata" }, NOW)).toBeNull();
  });
});

describe("WhatsApp", () => {
  it("tells date and time slot of a pickup, tracking of a return", async () => {
    const s = setup();
    const v = await bought(s, "ritiro", GLS);
    expect(v.whatsappUrl).toMatch(/^https:\/\/wa\.me\/393471234567\?text=/);
    expect(waText(v.whatsappUrl)).toContain("il corriere GLS passerà a ritirare il pacco giovedì 3 dicembre, in mattinata");

    const back = setup();
    const ret = await bought(back, "ritorno", GLS);
    expect(waText(ret.whatsappUrl)).toContain(`Tracking: ${ret.trackingNumbers[0]}.`);
    back.db.update(shipment).set({ trackingNumbers: [] }).where(eq(shipment.id, ret.id)).run();
    const [again] = listJobShipments(back.db, back.job.id, NOW, back.deps.baseUrl);
    expect(waText(again.whatsappUrl)).toContain("Tracking: in arrivo.");
    expect(waText(again.whatsappUrl)).toContain(`${back.deps.baseUrl}/s/${back.job.publicToken}`);
  });

  it("is editable, with known placeholders only", async () => {
    const s = setup();
    updateSettings(s.db, { shippingTemplates: { ritiro_prenotato: { whatsapp: "Passa {{corriere}} {{data_ritiro}}" } } });
    expect(getSettings(s.db).shippingTemplates.ritiro_prenotato.body).toContain("{{data_ritiro}}");
    expect(waText((await bought(s, "ritiro", GLS)).whatsappUrl)).toBe("Passa GLS giovedì 3 dicembre");
    expect(() => updateSettings(s.db, { shippingTemplates: { in_viaggio: { whatsapp: "{{costo}}" } } })).toThrow("{{costo}}");
  });
});

describe("public page", () => {
  it("shows booked shipments field by field: no address, contact, cost or label", async () => {
    const s = setup();
    createDraft(s.db, { jobId: s.job.id, direction: "ritorno" }, "u1", s.deps);
    expect(loadPublicJob(s.db, s.job.publicToken, NOW)!.shipments).toEqual([]);
    const v = await bought(s, "ritiro", GLS);
    const pub = loadPublicJob(s.db, s.job.publicToken, NOW)!;
    expect(pub.shipments).toHaveLength(1);
    expect(Object.keys(pub.shipments[0]).sort()).toEqual(
      ["carrier", "direction", "expectedDelivery", "labelByEmail", "pickupDate", "pickupRange", "state", "tracking"],
    );
    expect(pub.shipments[0]).toMatchObject({ direction: "ritiro", state: "prenotata", carrier: "GLS", pickupDate: "2026-12-03", labelByEmail: "inviata" });
    expect(pub.shipments[0].tracking[0].number).toBe(v.trackingNumbers[0]);

    const html = renderToStaticMarkup(createElement(ShipmentPanel, { shipments: pub.shipments, companyName: "Dataflow" }));
    expect(html).toContain("Ritiro: giovedì 3 dicembre, in mattinata, con GLS.");
    expect(html).toContain("che ti abbiamo inviato via email");
    for (const text of [JSON.stringify(pub.shipments), html]) {
      expect(text).not.toMatch(/Via Roma|00184|mario@|347 123|6,79|679|15,00|1500|\/api\/spedizioni|\.pdf/i);
    }
  });

  it("promises an email only to a customer who has one, and hides test purchases once live", async () => {
    const s = setup({ email: "" });
    await bought(s, "ritiro", GLS);
    expect(loadPublicJob(s.db, s.job.publicToken, NOW)!.shipments[0].labelByEmail).toBeNull();
    // the pickup day passed with a tracking number: on its way
    expect(loadPublicJob(s.db, s.job.publicToken, new Date("2026-12-04T09:00:00Z"))!.shipments[0].state).toBe("in_viaggio");
    updateSettings(s.db, { shipping: { environment: "live" } });
    expect(loadPublicJob(s.db, s.job.publicToken, NOW)!.shipments).toEqual([]);
  });

  it("says when a ready device leaves", async () => {
    const s = setup();
    await bought(s, "ritorno", GLS);
    const pub = loadPublicJob(s.db, s.job.publicToken, NOW)!;
    expect(returnHint(pub.shipments)).toBe("Il dispositivo è pronto e partirà con GLS giovedì 3 dicembre.");
    expect(returnHint([])).toBeNull();
  });
});
