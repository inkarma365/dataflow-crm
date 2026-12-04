import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { customer, job, setting, shipment } from "@/db/schema";
import { emptyAddressParts, type ShipmentParty } from "@/domain/address";
import { DEVICE_TYPES } from "@/domain/catalog";
import { DEFAULT_SETTINGS } from "@/domain/defaults";
import { getSettings, updateSettings } from "@/server/settings";
import {
  getShippingCredentials,
  getShippingSecretsView,
  setShippingSecrets,
  SHIPPING_SECRETS_KEY,
} from "@/server/shipping-settings";

beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 9).toString("base64");
});

const party = (name: string): ShipmentParty => ({
  ...emptyAddressParts(),
  street: "Corso della Giovecca",
  number: "47/4",
  postalCode: "44121",
  city: "Ferrara",
  province: "FE",
  name,
  phone: "+393513357923",
  email: null,
});

function seedJob(db: ReturnType<typeof createTestDb>) {
  const now = new Date("2026-12-04T09:00:00Z");
  db.insert(customer)
    .values({ id: "c1", kind: "privato", name: "Mario", createdAt: now, addressParts: { ...party("Mario") } })
    .run();
  db.insert(job)
    .values({
      id: "j1",
      code: "RD-2026-0001",
      workspace: "rd",
      customerId: "c1",
      status: "preso_in_carico",
      urgency: "standard",
      symptoms: [],
      description: "x",
      intakeMode: "corriere",
      publicToken: "tok",
      createdById: "u1",
      createdAt: now,
      updatedAt: now,
      statusChangedAt: now,
      quoteShippingCents: 800,
    })
    .run();
  return now;
}

describe("shipping migration", () => {
  it("is additive only (CREATE TABLE / CREATE INDEX / ADD COLUMN)", () => {
    const dir = path.join(process.cwd(), "drizzle");
    const folder = readdirSync(dir).find((d) => d.endsWith("_shipping"));
    expect(folder).toBeTruthy();
    const sql = readFileSync(path.join(dir, folder!, "migration.sql"), "utf8");
    const statements = sql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    expect(statements.length).toBeGreaterThan(0);
    for (const st of statements) {
      expect(st).toMatch(/^(CREATE TABLE|CREATE INDEX|ALTER TABLE `\w+` ADD `\w+`)/);
      expect(st).not.toMatch(/\bDROP\b|RENAME|__new_/i);
    }
  });

  it("stores and reads a shipment with nested json, defaults applied", () => {
    const db = createTestDb();
    const now = seedJob(db);
    db.insert(shipment)
      .values({
        id: "s1",
        jobId: "j1",
        direction: "ritiro",
        status: "bozza",
        environment: "sandbox",
        sender: party("Mario"),
        recipient: party("Dataflow"),
        parcels: [{ type: "pacco", weightGrams: 1000, lengthCm: 25, heightCm: 20, depthCm: 12 }, { type: "busta", size: "PICCOLA" }],
        pricingMode: "gratis",
        quoteSnapshot: { service_id: 108, price_total: { amount: "6.79" } },
        createdById: "u1",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const row = db.select().from(shipment).where(eq(shipment.id, "s1")).get()!;
    expect(row.sender.name).toBe("Mario");
    expect(row.recipient.province).toBe("FE");
    expect(row.parcels[1]).toEqual({ type: "busta", size: "PICCOLA" });
    expect(row.trackingNumbers).toEqual([]);
    expect(row.labelFiles).toEqual([]);
    expect(row.labelAttempts).toBe(0);
    expect(row.printerRequired).toBe(false);
    expect(row.customerPriceCents).toBe(0);
    expect(row.saveStartedAt).toBeNull();
    expect(row.buyStartedAt).toBeNull();
    expect(row.customerLabelSentAt).toBeNull();
    expect((row.quoteSnapshot as { service_id: number }).service_id).toBe(108);
    expect(db.select().from(customer).get()!.addressParts?.city).toBe("Ferrara");
    expect(db.select().from(job).get()!.quoteShippingCents).toBe(800);
  });
});

describe("shipping settings", () => {
  it("has defaults: sandbox, empty lab, ritiro gratis / ritorno al costo, no billing choice", () => {
    const s = getSettings(createTestDb()).shipping;
    expect(s.environment).toBe("sandbox");
    expect(s.lab.street).toBe("");
    expect(s.lab.name).toBe("");
    expect(s.defaultPricing).toEqual({ ritiro: "gratis", ritorno: "costo" });
    expect(s.billing).toEqual({ type: null, date: null });
    expect(s.preferredServiceId).toBeNull();
  });

  it("has a parcel preset for every device type of both workspaces", () => {
    const presets = DEFAULT_SETTINGS.shipping.parcelPresets;
    for (const t of Object.values(DEVICE_TYPES).flat()) expect(presets[t.key], t.key).toBeTruthy();
    expect(presets.nas.perDiskGrams).toBe(700);
    expect(presets.ssd.parcel).toEqual({ type: "busta", size: "PICCOLA" });
  });

  it("patches strictly and replaces a preset as a whole", () => {
    const db = createTestDb();
    updateSettings(db, { shipping: { parcelPresets: { hdd: { preset: "busta_media", parcel: { type: "busta", size: "MEDIA" }, perDiskGrams: null } } } });
    const s = getSettings(db).shipping;
    expect(s.parcelPresets.hdd.parcel).toEqual({ type: "busta", size: "MEDIA" });
    expect(s.parcelPresets.nas.perDiskGrams).toBe(700);
    expect(() => updateSettings(db, { shipping: { environment: "prod" as never } })).toThrow();
    expect(() => updateSettings(db, { shipping: { token: "x" } as never })).toThrow();
    expect(() =>
      updateSettings(db, { shipping: { parcelPresets: { lavatrice: { preset: "pacco_piccolo", parcel: { type: "busta", size: "MEDIA" }, perDiskGrams: null } } } }),
    ).toThrow();
    expect(() =>
      updateSettings(db, { shipping: { parcelPresets: { hdd: { preset: "pacco_piccolo", parcel: { type: "pacco", weightGrams: 500, lengthCm: 10, heightCm: 10, depthCm: 10 }, perDiskGrams: null } } } }),
    ).toThrow(); // below Paccofacile's 1 kg minimum
  });

  it("saves the lab normalized and as a whole", () => {
    const db = createTestDb();
    updateSettings(db, { shipping: { lab: { ...party("Dataflow"), province: "Provincia di Ferrara", email: "" } } });
    const lab = getSettings(db).shipping.lab;
    expect(lab.province).toBe("FE");
    expect(lab.email).toBeNull();
    updateSettings(db, { shipping: { billing: { type: 2, date: 1 }, environment: "live" } });
    const s = getSettings(db).shipping;
    expect(s.billing).toEqual({ type: 2, date: 1 });
    expect(s.lab.name).toBe("Dataflow");
  });
});

describe("shipping secrets", () => {
  it("round-trips encrypted, never in getSettings, last 4 only in the view", () => {
    const db = createTestDb();
    expect(getShippingCredentials(db)).toBeNull();
    expect(getShippingSecretsView(db).configured).toBe(false);
    const view = setShippingSecrets(db, { accountNumber: "102938", token: "tok-secret-3f9a", apiKey: "key-secret-77c2" });
    expect(view).toEqual({ accountNumber: "102938", tokenLast4: "3f9a", apiKeyLast4: "77c2", configured: true });
    expect(getShippingCredentials(db)).toEqual({ accountNumber: "102938", token: "tok-secret-3f9a", apiKey: "key-secret-77c2" });

    const raw = JSON.stringify(db.select().from(setting).where(eq(setting.key, SHIPPING_SECRETS_KEY)).get());
    expect(raw).not.toContain("tok-secret");
    expect(raw).not.toContain("key-secret");

    const settings = getSettings(db) as unknown as Record<string, unknown>;
    expect(settings[SHIPPING_SECRETS_KEY]).toBeUndefined();
    expect(JSON.stringify(settings)).not.toContain("102938");
  });

  it("replaces only the given values", () => {
    const db = createTestDb();
    setShippingSecrets(db, { accountNumber: "1", token: "aaaa1111", apiKey: "bbbb2222" });
    const view = setShippingSecrets(db, { apiKey: "cccc3333" });
    expect(view).toMatchObject({ accountNumber: "1", tokenLast4: "1111", apiKeyLast4: "3333" });
    expect(() => setShippingSecrets(db, { token: "  " })).toThrow();
  });

  it("binds each ciphertext to its own field (no swapping)", () => {
    const db = createTestDb();
    setShippingSecrets(db, { accountNumber: "1", token: "aaaa1111", apiKey: "bbbb2222" });
    const row = db.select().from(setting).where(eq(setting.key, SHIPPING_SECRETS_KEY)).get()!;
    const v = row.value as { accountNumber: string; tokenEnc: string; apiKeyEnc: string };
    db.update(setting)
      .set({ value: { ...v, tokenEnc: v.apiKeyEnc, apiKeyEnc: v.tokenEnc } })
      .where(eq(setting.key, SHIPPING_SECRETS_KEY))
      .run();
    expect(() => getShippingCredentials(db)).toThrow();
  });
});
