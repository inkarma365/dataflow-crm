import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import type { Db } from "@/db/client";
import { setting } from "@/db/schema";
import { emptyAddressParts, parseFormattedAddress } from "@/domain/address";
import { billingComplete, describePreset, formatKg, parseKg } from "@/domain/parcel-presets";
import { creditLevel } from "@/domain/shipping";
import { PaccofacileError } from "@/server/paccofacile/errors";
import type { PaccofacileClient } from "@/server/paccofacile/types";
import { getSettings } from "@/server/settings";
import {
  BILLING_REQUIRED_FOR_LIVE,
  getShippingCredentials,
  getShippingSettingsView,
  nationalCarriers,
  NOT_CONFIGURED,
  readShippingCredit,
  saveShippingSettings,
  setShippingSecrets,
  SHIPPING_SECRETS_KEY,
  verifyShippingConnection,
} from "@/server/shipping-settings";

const TOKEN = "TOKEN-SECRET-abcdef-3f9a";
const API_KEY = "APIKEY-SECRET-123456-77c2";

beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
});

const noShipping = { shipping: () => null };

describe("shipping credentials", () => {
  it("round-trips encrypted: the row holds no plaintext, the client gets the values back", () => {
    const db = createTestDb();
    const view = setShippingSecrets(db, { accountNumber: "102938", token: TOKEN, apiKey: API_KEY });
    expect(view).toEqual({ accountNumber: "102938", tokenLast4: "3f9a", apiKeyLast4: "77c2", configured: true });
    const raw = JSON.stringify(db.select().from(setting).where(eq(setting.key, SHIPPING_SECRETS_KEY)).get());
    expect(raw).not.toContain(TOKEN);
    expect(raw).not.toContain(API_KEY);
    expect(getShippingCredentials(db)).toEqual({ accountNumber: "102938", token: TOKEN, apiKey: API_KEY });
  });

  it("replacing one secret keeps the other", () => {
    const db = createTestDb();
    setShippingSecrets(db, { accountNumber: "1", token: TOKEN, apiKey: API_KEY });
    setShippingSecrets(db, { token: "nuovo-token-0000" });
    expect(getShippingCredentials(db)).toEqual({ accountNumber: "1", token: "nuovo-token-0000", apiKey: API_KEY });
  });

  it("getSettings never contains shippingSecrets", () => {
    const db = createTestDb();
    setShippingSecrets(db, { accountNumber: "1", token: TOKEN, apiKey: API_KEY });
    const s = getSettings(db);
    expect("shippingSecrets" in s).toBe(false);
    expect(JSON.stringify(s)).not.toContain(TOKEN);
  });

  it("the page view never contains a secret", () => {
    const db = createTestDb();
    setShippingSecrets(db, { accountNumber: "1", token: TOKEN, apiKey: API_KEY });
    const json = JSON.stringify(getShippingSettingsView(db, {}));
    expect(json).not.toContain(TOKEN);
    expect(json).not.toContain(API_KEY);
    expect(json).toContain("3f9a");
  });
});

describe("saveShippingSettings", () => {
  const base = () => getSettings(createTestDb()).shipping;

  it("saves settings and secrets, returns only the safe view", () => {
    const db = createTestDb();
    const shipping = { ...base(), preferredServiceId: 108, defaultPricing: { ritiro: "costo" as const, ritorno: "libero" as const } };
    const view = saveShippingSettings(db, { shipping, secrets: { accountNumber: "1", token: TOKEN, apiKey: API_KEY } });
    expect(JSON.stringify(view)).not.toContain(TOKEN);
    expect(view.configured).toBe(true);
    expect(getSettings(db).shipping).toMatchObject({ preferredServiceId: 108, defaultPricing: { ritiro: "costo", ritorno: "libero" } });
  });

  it("Reale needs the purchase document first", () => {
    const db = createTestDb();
    const live = { ...base(), environment: "live" as const };
    expect(() => saveShippingSettings(db, { shipping: live })).toThrow(BILLING_REQUIRED_FOR_LIVE);
    expect(() => saveShippingSettings(db, { shipping: { ...live, billing: { type: 2, date: null } } })).toThrow(BILLING_REQUIRED_FOR_LIVE);
    saveShippingSettings(db, { shipping: { ...live, billing: { type: 2, date: 1 } } });
    expect(getSettings(db).shipping.environment).toBe("live");
  });

  it("a rejected save writes nothing, secrets included", () => {
    const db = createTestDb();
    const bad = { ...base(), lab: { ...base().lab, postalCode: "x".repeat(16) } };
    expect(() => saveShippingSettings(db, { shipping: bad, secrets: { accountNumber: "1", token: TOKEN, apiKey: API_KEY } })).toThrow();
    expect(getShippingCredentials(db)).toBeNull();
  });

  it("saves the lab with its normalized address (province name → code)", () => {
    const db = createTestDb();
    const lab = { ...emptyAddressParts(), street: "Corso della Giovecca", number: "47/4", postalCode: "44121", city: "Ferrara", province: "Ferrara", name: "Dataflow", phone: "+39 351 335 7923", email: "info@data-flow.pro" };
    saveShippingSettings(db, { shipping: { ...base(), lab } });
    expect(getSettings(db).shipping.lab).toMatchObject({ province: "FE", name: "Dataflow" });
  });
});

/** A client whose calls are stubbed (only what a test needs). */
function stub(over: Partial<PaccofacileClient>): Pick<import("@/server/deps").Deps, "shipping"> {
  const client = { environment: "sandbox", ...over } as PaccofacileClient;
  return { shipping: () => client };
}

describe("connection check, credit, carriers", () => {
  let db: Db;
  beforeEach(() => {
    db = createTestDb();
  });
  afterEach(() => vi.restoreAllMocks());

  it("verify: account name and credit from the fake", async () => {
    const { deps } = testDeps();
    expect(await verifyShippingConnection(db, deps)).toEqual({ ok: true, accountName: "Dataflow (prova)", creditCents: 5000, environment: "sandbox" });
  });

  it("verify without credentials asks to fill them in", async () => {
    expect(await verifyShippingConnection(db, noShipping)).toEqual({ ok: false, error: NOT_CONFIGURED });
  });

  it("maps the wrong-environment 500 to the UX text", async () => {
    const { deps, paccofacile } = testDeps();
    paccofacile.failures.push({ op: "account", status: 500, body: { header: { status: "ERROR" }, messages: [] } });
    expect(await verifyShippingConnection(db, deps)).toEqual({ ok: false, error: "Le credenziali non funzionano in Prova. Sono chiavi di Reale?" });
  });

  it("network failure: a plain Italian message, never the raw error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await verifyShippingConnection(db, stub({ account: () => Promise.reject(new PaccofacileError("rete", [])), credit: () => Promise.reject(new Error("x")) }));
    expect(r).toEqual({ ok: false, error: "Paccofacile non risponde. Riprova tra poco." });
  });

  it("credit is cached 60 s, `fresh` reads again", async () => {
    const { deps, paccofacile } = testDeps();
    const t = Date.now() + 1_000_000; // own cache key time, far from the other tests
    setShippingSecrets(db, { accountNumber: `cache-${Math.random()}`, token: TOKEN, apiKey: API_KEY });
    expect(await readShippingCredit(db, deps, { now: t })).toEqual({ ok: true, creditCents: 5000, environment: "sandbox" });
    paccofacile.creditCents = 100;
    expect((await readShippingCredit(db, deps, { now: t + 30_000 })).ok && paccofacile.calls.credit).toBe(1);
    expect(await readShippingCredit(db, deps, { now: t + 30_000, fresh: true })).toMatchObject({ creditCents: 100 });
    expect(paccofacile.calls.credit).toBe(2);
    paccofacile.creditCents = 50;
    expect(await readShippingCredit(db, deps, { now: t + 100_000 })).toMatchObject({ creditCents: 50 });
  });

  it("credit without configuration says so", async () => {
    expect(await readShippingCredit(db, noShipping, { fresh: true })).toEqual({ ok: false, error: NOT_CONFIGURED, notConfigured: true });
  });

  it("carriers: national services only (dove = 1), no duplicates, sorted", async () => {
    const carrier = (serviceId: number, carrierName: string, serviceName: string, dove: number | null) => ({
      serviceId,
      serviceName,
      carrierId: 1,
      carrierName,
      dove,
      boxType: null,
      pickupType: 1,
    });
    const r = await nationalCarriers(
      db,
      stub({
        carriers: async () => [carrier(108, "GLS", "EXPRESS", 1), carrier(200, "DHL", "WORLD", 2), carrier(105, "BRT", "EXPRESS", 1), carrier(108, "GLS", "EXPRESS", 1), carrier(9, "X", "?", null)],
      }),
    );
    expect(r).toEqual({ ok: true, carriers: [{ serviceId: 105, label: "BRT · EXPRESS" }, { serviceId: 108, label: "GLS · EXPRESS" }] });
  });
});

describe("settings form helpers", () => {
  it("parses the company one-liner back into parts", () => {
    expect(parseFormattedAddress("Corso della Giovecca 47/4, 44121 Ferrara (FE)")).toMatchObject({
      street: "Corso della Giovecca",
      number: "47/4",
      postalCode: "44121",
      city: "Ferrara",
      province: "FE",
    });
    expect(parseFormattedAddress("Via Roma snc, 00184 Roma")).toMatchObject({ number: "SNC", province: "RM" });
    expect(parseFormattedAddress("Ferrara")).toBeNull();
  });

  it("kg and preset text", () => {
    expect(parseKg("0,7")).toBe(700);
    expect(parseKg("2.5")).toBe(2500);
    expect(parseKg("")).toBeNull();
    expect(parseKg("abc")).toBeNull();
    expect(formatKg(700)).toBe("0,7 kg");
    expect(describePreset({ preset: "pacco_medio", parcel: { type: "pacco", weightGrams: 3000, lengthCm: 40, heightCm: 30, depthCm: 30 }, perDiskGrams: 700 })).toBe(
      "Pacco medio · 3 kg + 0,7 kg per disco · 40×30×30 cm",
    );
    expect(describePreset({ preset: "busta_piccola", parcel: { type: "busta", size: "PICCOLA" }, perDiskGrams: null })).toBe("Busta piccola");
    expect(billingComplete({ type: 1, date: null })).toBe(false);
    expect(billingComplete({ type: 1, date: 2 })).toBe(true);
  });

  it("credit levels (UX §5.7)", () => {
    expect(creditLevel(0)).toEqual({ level: "esaurito", shipmentsLeft: null });
    expect(creditLevel(1000)).toEqual({ level: "basso", shipmentsLeft: null });
    expect(creditLevel(5000)).toEqual({ level: "ok", shipmentsLeft: null });
    expect(creditLevel(2000, { cents: 700, samples: 2 })).toEqual({ level: "basso", shipmentsLeft: null });
    expect(creditLevel(2450, { cents: 700, samples: 10 })).toEqual({ level: "ok", shipmentsLeft: 3 });
  });
});
