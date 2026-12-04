import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { testDeps } from "../helpers/deps";
import { toCents } from "@/domain/money";
import { shippingClient } from "@/server/deps";
import {
  createPaccofacileClient,
  parseDetail,
  parseEnvelope,
  parseLabel,
  parseQuote,
  parseSave,
} from "@/server/paccofacile/client";
import { flattenMessages, PaccofacileError, paccofacileUserMessage } from "@/server/paccofacile/errors";
import { createFakePaccofacileClient, createFakeState } from "@/server/paccofacile/fake";
import type { QuoteBody, SaveBody, Transport } from "@/server/paccofacile/types";
import { updateSettings } from "@/server/settings";
import { setShippingSecrets } from "@/server/shipping-settings";

beforeAll(() => {
  process.env.SECRETS_KEY = Buffer.alloc(32, 5).toString("base64");
});
afterEach(() => vi.restoreAllMocks());

const CONFIG = { environment: "sandbox" as const, accountNumber: "102938", token: "TOKEN-SECRET-3f9a", apiKey: "APIKEY-SECRET-77c2" };
const envelope = (data: unknown) => JSON.stringify({ header: { status: "SUCCESS", notification: { code: 0, messages: "Success" } }, data });
const errorEnvelope = (code: number, messages: unknown) => JSON.stringify({ header: { status: "ERROR", notification: { code, messages } }, data: [] });

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };

/** Transport answering from a list of [status, text] (last one repeats). */
function scripted(responses: [number, string][]): { transport: Transport; calls: Call[] } {
  const calls: Call[] = [];
  const transport: Transport = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const [status, text] = responses[Math.min(calls.length - 1, responses.length - 1)];
    return { status, text: async () => text };
  };
  return { transport, calls };
}

const quiet = { log: () => {}, sleep: async () => {} };

// Real quote element (risposte-verificate.md §4), plus a cheaper one placed second to check the sort.
const GLS = {
  service_id: 108,
  carrier: "GLS",
  name: "EXPRESS",
  price_total: { amount: "6.79", currency: "EUR", vat_amount: "1.22", taxable_amount: 5.57 },
  price_service: { amount: "6.79", currency: "EUR", taxable_amount: "5.57", vat_amount: "1.22" },
  tax: { tax_name: "IVA_INCLUSA", tax_rate: 22, title: "IVA", description: "IVA (22 %)", inversione: 0, is_cliente_exp_imp: 0 },
  pickup_date: { first_date: "2026-12-09", first_date_range: "AM", first_day: "Mercoledì", first_giorno: "09", first_mese: "Dic", waiting_time: { days: 5, hours: 5, minutes: 51 } },
  delivery_date: { delivery_days: 2, first_delivery_date: "2026-12-11" },
  accessories: [{ accessory_id: 4, name: "CONTRASSEGNO", price: { amount: "1.83", currency: "EUR", vat_amount: 0, taxable_amount: 0 } }],
  customes_required: 0,
  available_for_private_individuals: 1,
  printer_required: 1,
  is_shipping_plus: 0,
  pdb_setting: [],
  service_description: "",
  favorite: 0,
};
const INPOST = { ...GLS, service_id: 110, carrier: "INPOST", name: "HOME TO HOME", price_total: { ...GLS.price_total, amount: "5.10" }, accessories: [], printer_required: 0 };

const QUOTE_BODY: QuoteBody = {
  shipment_service: { parcels: [{ shipment_type: 1, weight: 1, dim1: 25, dim2: 20, dim3: 12 }], accessories: [], package_content_type: "GOODS" },
  pickup: { iso_code: "IT", postal_code: "00135", city: "Roma", StateOrProvinceCode: "RM" },
  destination: { iso_code: "IT", postal_code: "44121", city: "Ferrara", StateOrProvinceCode: "FE" },
};

const address = (name: string, phone = "+393471234567") => ({
  ...QUOTE_BODY.pickup,
  header_name: name,
  address: "Via Roma",
  building_number: "12",
  phone,
  email: "mario@example.com",
  note: "",
});

const SAVE_BODY: SaveBody = {
  shipment_service: { ...QUOTE_BODY.shipment_service, service_id: 108, pickup_date: "2026-12-03", pickup_range: "AM" },
  pickup: address("Mario Rossi"),
  destination: { ...address("Dataflow"), postal_code: "44121", city: "Ferrara", StateOrProvinceCode: "FE" },
  additional_information: { reference: "s-1", note: "", content: "" },
};

describe("toCents", () => {
  it.each([
    ["6.79", 679],
    ["6.7", 670],
    ["6", 600],
    [5.57, 557],
    ["0.00", 0],
    ["-1.20", -120],
    [" 14.96 ", 1496],
    ["6.795", 680],
    ["6.794", 679],
    ["1234567.89", 123456789],
  ])("%s → %i", (input, cents) => expect(toCents(input)).toBe(cents));
  it.each(["6,79", "", "abc", "1e3", "1.2.3"])("rejects %j", (v) => expect(() => toCents(v)).toThrow());
  it("rejects non-finite numbers", () => expect(() => toCents(NaN)).toThrow());
  it("is exact where float arithmetic is not (0.29 * 100 = 28.999…)", () => expect(toCents("0.29")).toBe(29));
});

describe("envelope and errors", () => {
  it("flattens the four observed shapes of messages", () => {
    expect(flattenMessages("Success")).toEqual([]);
    expect(flattenMessages("Credito insufficiente")).toEqual(["Credito insufficiente"]);
    expect(flattenMessages(["ERROR_SHIPMENT_ID"])).toEqual(["ERROR_SHIPMENT_ID"]);
    expect(
      flattenMessages({ pickup: { "pickup.city": ["The pickup.city field is required."] }, shipment_service: { PACKAGE_CONTENT_TYPE_NOT_FOUND: [] } }),
    ).toEqual(["The pickup.city field is required.", "PACKAGE_CONTENT_TYPE_NOT_FOUND"]);
    expect(flattenMessages({ errors: { pickup: { "pickup.header_name": ["The pickup.header_name field is required."] } } })).toEqual([
      "The pickup.header_name field is required.",
    ]);
    expect(flattenMessages([])).toEqual([]);
  });

  const thrown = (fn: () => unknown): PaccofacileError => {
    try {
      fn();
    } catch (e) {
      if (e instanceof PaccofacileError) return e;
      throw e;
    }
    throw new Error("expected a PaccofacileError");
  };

  it("maps the observed errors to kinds", () => {
    const quote400 = thrown(() => parseEnvelope(400, errorEnvelope(4000, { pickup: { "pickup.city": ["The pickup.city field is required."] } })));
    expect(quote400.kind).toBe("validazione");
    expect(quote400.code).toBe(4000);
    expect(thrown(() => parseEnvelope(400, errorEnvelope(4000, ["ERROR_SHIPMENT_ID"]))).messages).toEqual(["ERROR_SHIPMENT_ID"]);
    const save400 = thrown(() =>
      parseEnvelope(400, errorEnvelope(5000, { errors: { pickup: { "pickup.phone": ["The pickup.phone field is required."] }, destination: { "destination.email": ["x"] } } })),
    );
    expect(save400.kind).toBe("validazione");
    expect(paccofacileUserMessage(save400)).toBe("Paccofacile chiede altri dati. telefono del mittente, x.");
    expect(thrown(() => parseEnvelope(500, errorEnvelope(1, []), { credentialsProbe: true })).kind).toBe("credenziali");
    expect(thrown(() => parseEnvelope(500, errorEnvelope(1, []))).kind).toBe("server");
    expect(thrown(() => parseEnvelope(200, errorEnvelope(4000, ["SOMETHING"]))).kind).toBe("validazione");
    expect(thrown(() => parseEnvelope(502, "<html>Bad gateway</html>")).kind).toBe("server");
    expect(thrown(() => parseEnvelope(400, errorEnvelope(4000, ["CREDIT_NOT_ENOUGH"]))).kind).toBe("credito");
    // a server error is never a definite refusal, even when it talks about credit (the charge may be done)
    expect(thrown(() => parseEnvelope(502, errorEnvelope(1, ["credit service unavailable"]))).kind).toBe("server");
    expect(thrown(() => parseEnvelope(401, errorEnvelope(0, "Unauthorized"))).kind).toBe("credenziali");
  });

  it("describes Laravel field messages in Italian", () => {
    const e = new PaccofacileError("validazione", ["The pickup.phone field is required.", "The destination.email field is required."]);
    expect(paccofacileUserMessage(e)).toBe("Paccofacile chiede altri dati. telefono del mittente, email del destinatario.");
    expect(paccofacileUserMessage(new PaccofacileError("rete", []))).toMatch(/non risponde/);
  });
});

describe("parsers", () => {
  it("parses the real quote into cents, sorted by price, with accessories", () => {
    const r = parseQuote({ services_available: [GLS, INPOST], info_regole_sconti: [], info_voluminoso: [] });
    expect(r.services.map((s) => s.serviceId)).toEqual([110, 108]);
    const gls = r.services[1];
    expect(gls).toMatchObject({
      carrier: "GLS",
      name: "EXPRESS",
      priceTotalCents: 679,
      priceServiceCents: 679,
      vatCents: 122,
      pickupDate: "2026-12-09",
      pickupRange: "AM",
      deliveryDays: 2,
      firstDeliveryDate: "2026-12-11",
      printerRequired: true,
      customsRequired: false,
      availableForPrivateIndividuals: true,
    });
    expect(gls.accessories).toEqual([{ accessoryId: 4, name: "CONTRASSEGNO", priceCents: 183 }]);
    expect(gls.raw).toBe(GLS);
    expect(parseQuote({}).services).toEqual([]);
  });

  it.each([
    [{ shipment_id: 5 }, 5],
    [{ id: "6" }, 6],
    [{ shipment: { id: 7 } }, 7],
    [8, 8],
    [{ shipments: [9] }, 9],
    [{ shipments: [{ shipment_id: 11 }] }, 11],
    [{ order: { detail: { shipment_id: "10" } } }, 10],
  ])("finds the shipment id of save in %j", (data, id) => expect(parseSave(data).pfShipmentId).toBe(id));
  it("refuses a save response without an id", () => expect(() => parseSave({ ok: true })).toThrow(PaccofacileError));

  it("finds base64 label documents anywhere", () => {
    const pdf = Buffer.from("%PDF-1.4 x").toString("base64");
    const arr = parseLabel([{ label: "LABEL_LDV", format: "PDF", content: pdf }]);
    expect(arr.ready).toBe(true);
    expect(arr.documents[0]).toMatchObject({ kind: "LABEL_LDV", format: "pdf" });
    expect(arr.documents[0].content.toString()).toBe("%PDF-1.4 x");
    expect(parseLabel({ labels: { a: { content: pdf } } }).documents[0].kind).toBe("documento");
    expect(parseLabel([]).ready).toBe(false);
    expect(parseLabel({ content: "" }).ready).toBe(false);
  });

  it("reads tracking numbers in several shapes", () => {
    expect(parseDetail({ tracking_numbers: ["A1", "B2"] }).trackingNumbers).toEqual(["A1", "B2"]);
    expect(parseDetail({ shipment: { tracking_numbers: [{ tracking_number: "C3" }] } }).trackingNumbers).toEqual(["C3"]);
    expect(parseDetail({ tracking_numbers: "D4, E5" }).trackingNumbers).toEqual(["D4", "E5"]);
    expect(parseDetail({ tracking_numbers: [] }).trackingNumbers).toEqual([]);
    expect(parseDetail({}).trackingNumbers).toEqual([]);
  });
});

describe("client", () => {
  it("sends the right URL and headers", async () => {
    const { transport, calls } = scripted([[200, envelope({ cashback: { total: 3 }, credit: { value: "12.50", currency: "EUR" } })]]);
    const c = createPaccofacileClient(CONFIG, transport, quiet);
    expect(await c.credit()).toEqual({ creditCents: 1250, currency: "EUR", pfcoin: 3 });
    expect(calls[0].url).toBe("https://paccofacile.tecnosogima.cloud/sandbox/v1/service/customers/credit");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].headers).toMatchObject({
      Authorization: "Bearer TOKEN-SECRET-3f9a",
      "Account-Number": "102938",
      "api-key": "APIKEY-SECRET-77c2",
      "Content-Type": "application/json",
    });
  });

  it("logs method, path, status and duration only: no secrets, no personal data", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { transport } = scripted([[400, errorEnvelope(5000, { errors: { pickup: { "pickup.phone": ["The pickup.phone field is required."] } } })]]);
    const c = createPaccofacileClient(CONFIG, transport, { sleep: async () => {} });
    await expect(c.save(SAVE_BODY)).rejects.toThrow(PaccofacileError);
    const logged = info.mock.calls.flat().join("\n");
    expect(logged).toMatch(/\[paccofacile\] POST service\/shipment\/save 400 \d+ms code=5000/);
    for (const secret of ["TOKEN-SECRET", "APIKEY-SECRET", "102938", "Mario", "+39347", "mario@example.com", "Via Roma"]) {
      expect(logged).not.toContain(secret);
    }
  });

  it("refuses live outside production unless allowed", () => {
    const live = { ...CONFIG, environment: "live" as const };
    const { transport } = scripted([[200, envelope({})]]);
    expect(() => createPaccofacileClient(live, transport, { env: { NODE_ENV: "development" } })).toThrow(/PACCOFACILE_ALLOW_LIVE_IN_DEV/);
    expect(() => createPaccofacileClient(live, transport, { env: { NODE_ENV: "test" } })).toThrow(PaccofacileError);
    expect(() => createPaccofacileClient(live, transport, { env: { NODE_ENV: "development", PACCOFACILE_ALLOW_LIVE_IN_DEV: "1" } })).not.toThrow();
    expect(() => createPaccofacileClient(live, transport, { env: { NODE_ENV: "production" } })).not.toThrow();
    expect(createPaccofacileClient(CONFIG, transport, { env: { NODE_ENV: "development" } }).environment).toBe("sandbox");
  });

  it("retries once after 2 s on 429/503 for reads, never for save and buy", async () => {
    const sleep = vi.fn(async () => {});
    const ok = envelope({ cashback: { total: 0 }, credit: { value: "1.00", currency: "EUR" } });
    const read = scripted([[503, "busy"], [200, ok]]);
    expect((await createPaccofacileClient(CONFIG, read.transport, { log: () => {}, sleep }).credit()).creditCents).toBe(100);
    expect(read.calls).toHaveLength(2);
    expect(sleep).toHaveBeenCalledWith(2000);

    const twice = scripted([[429, "slow"], [429, "slow"]]);
    await expect(createPaccofacileClient(CONFIG, twice.transport, quiet).credit()).rejects.toMatchObject({ kind: "server" });
    expect(twice.calls).toHaveLength(2);

    for (const op of ["save", "buy"] as const) {
      const w = scripted([[503, "busy"], [200, envelope({ shipment_id: 1 })]]);
      const c = createPaccofacileClient(CONFIG, w.transport, quiet);
      const p = op === "save" ? c.save(SAVE_BODY) : c.buy({ shipments: [1], billing_type: 2, billing_date: "1", payment_method: "CREDIT" });
      await expect(p).rejects.toMatchObject({ kind: "server" });
      expect(w.calls).toHaveLength(1);
    }
  });

  it("maps a timeout and a failed fetch to rete", async () => {
    const hanging: Transport = (_url, init) =>
      new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
    await expect(createPaccofacileClient(CONFIG, hanging, { ...quiet, timeoutMs: 10 }).credit()).rejects.toMatchObject({ kind: "rete" });
    const broken: Transport = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(createPaccofacileClient(CONFIG, broken, quiet).quote(QUOTE_BODY)).rejects.toMatchObject({ kind: "rete" });
  });

  it("caches quotes for 60 s per body", async () => {
    let t = 1_000_000;
    const { transport, calls } = scripted([[200, envelope({ services_available: [GLS] })]]);
    const c = createPaccofacileClient(CONFIG, transport, { ...quiet, now: () => t, quoteCache: new Map() });
    await c.quote(QUOTE_BODY);
    await c.quote(QUOTE_BODY);
    expect(calls).toHaveLength(1);
    await c.quote({ ...QUOTE_BODY, destination: { ...QUOTE_BODY.destination, postal_code: "44122" } });
    expect(calls).toHaveLength(2);
    t += 60_001;
    await c.quote(QUOTE_BODY);
    expect(calls).toHaveLength(3);
    // the check before save / buy never takes the cached answer
    await c.quote(QUOTE_BODY, { fresh: true });
    expect(calls).toHaveLength(4);
  });

  it("treats a label validation error as not ready, a wrong id as an error", async () => {
    const notReady = scripted([[400, errorEnvelope(4000, ["LABEL_NOT_AVAILABLE"])]]);
    expect(await createPaccofacileClient(CONFIG, notReady.transport, quiet).label(5)).toEqual({ ready: false, documents: [] });
    const wrong = scripted([[400, errorEnvelope(4000, ["ERROR_SHIPMENT_ID"])]]);
    await expect(createPaccofacileClient(CONFIG, wrong.transport, quiet).label(5)).rejects.toMatchObject({ kind: "validazione" });
  });

  it("validates a locality with CAP and city", async () => {
    const { transport, calls } = scripted([
      [200, envelope({ items: [{ cap: "44121", postal_code: "44121", locality: "FERRARA", StateOrProvinceCode: "fe", iso_code: "it", locality_id: 7 }] })],
    ]);
    const r = await createPaccofacileClient(CONFIG, transport, quiet).validateLocality({ isoCode: "IT", search: "Ferrara", postalCode: "44121" });
    expect(r).toEqual([{ postalCode: "44121", city: "FERRARA", province: "FE", isoCode: "IT", localityId: "7" }]);
    expect(JSON.parse(calls[0].body!)).toEqual({ iso_code: "IT", search: "Ferrara", postal_code: "44121" });
  });
});

describe("fake Paccofacile", () => {
  it("runs quote → save → buy → label (after N tries) → detail, counting calls", async () => {
    const state = createFakeState({ creditCents: 5000, labelReadyAfter: 2, now: () => new Date("2026-12-04T10:00:00Z") });
    const c = createFakePaccofacileClient(state);
    const q = await c.quote(QUOTE_BODY);
    expect(q.services.map((s) => s.carrier)).toEqual(["INPOST", "GLS", "SDA", "BRT"]);
    expect(q.services[0].pickupDate).toBe("2026-12-07"); // Friday → next Monday
    const { pfShipmentId } = await c.save(SAVE_BODY);
    await c.buy({ shipments: [pfShipmentId], billing_type: 2, billing_date: "1", payment_method: "CREDIT" });
    expect(state.creditCents).toBe(5000 - 679);
    expect((await c.label(pfShipmentId)).ready).toBe(false);
    expect((await c.label(pfShipmentId)).ready).toBe(false);
    const label = await c.label(pfShipmentId);
    expect(label.ready).toBe(true);
    expect(label.documents[0].content.subarray(0, 4).toString()).toBe("%PDF");
    expect((await c.detail(pfShipmentId)).trackingNumbers).toEqual([`FAKE${pfShipmentId}`]);
    expect(state.calls).toMatchObject({ quote: 1, save: 1, buy: 1, label: 3, detail: 1 });
  });

  it("refuses buy without enough credit (credito) and keeps the shipment unpaid", async () => {
    const state = createFakeState({ creditCents: 100 });
    const c = createFakePaccofacileClient(state);
    const { pfShipmentId } = await c.save(SAVE_BODY);
    await expect(c.buy({ shipments: [pfShipmentId], billing_type: 2, billing_date: "1", payment_method: "CREDIT" })).rejects.toMatchObject({ kind: "credito" });
    expect(state.shipments.get(pfShipmentId)!.paid).toBe(false);
    expect(state.creditCents).toBe(100);
  });

  it("drops the carriers that do not insure and prices the insurance", async () => {
    const c = createFakePaccofacileClient(createFakeState());
    const body: QuoteBody = {
      ...QUOTE_BODY,
      shipment_service: {
        ...QUOTE_BODY.shipment_service,
        parcels: [{ ...QUOTE_BODY.shipment_service.parcels[0], accessory_assurance_amount: { amount: 300, currency: "EUR" } } as QuoteBody["shipment_service"]["parcels"][0]],
        accessories: [{ service_id: 7, amount_total: { amount: 300, currency: "EUR" } }],
      },
    };
    const q = await c.quote(body);
    expect(q.services.map((s) => s.carrier)).toEqual(["GLS", "SDA"]);
    expect(q.services[0].accessories[0]).toMatchObject({ accessoryId: 7, priceCents: 300 });
    expect(q.services[0].priceTotalCents).toBe(679 + 300);
  });

  it("validates save like Paccofacile and serves injected failures", async () => {
    const state = createFakeState();
    const c = createFakePaccofacileClient(state);
    const err = await c.save({ ...SAVE_BODY, pickup: { ...SAVE_BODY.pickup, phone: "" } }).catch((e) => e);
    expect(err).toBeInstanceOf(PaccofacileError);
    expect(paccofacileUserMessage(err)).toBe("Paccofacile chiede altri dati. telefono del mittente.");
    state.failures.push({ op: "quote", network: true });
    await expect(c.quote(QUOTE_BODY)).rejects.toMatchObject({ kind: "rete" });
    expect(state.calls.save).toBe(1);
  });
});

describe("deps.shipping", () => {
  it("is null without credentials, a client with them, the fake with PACCOFACILE_TRANSPORT=fake", async () => {
    const db = createTestDb();
    expect(shippingClient(db, { NODE_ENV: "test" })).toBeNull();
    const fake = shippingClient(db, { NODE_ENV: "test", PACCOFACILE_TRANSPORT: "fake" });
    expect(fake).not.toBeNull();
    expect((await fake!.account()).customerId).toBe("FAKE");
    setShippingSecrets(db, { accountNumber: "1", token: "t", apiKey: "k" });
    expect(shippingClient(db, { NODE_ENV: "test" })?.environment).toBe("sandbox");
    updateSettings(db, { shipping: { environment: "live" } });
    expect(() => shippingClient(db, { NODE_ENV: "test" })).toThrow(PaccofacileError);
    expect(shippingClient(db, { NODE_ENV: "test", PACCOFACILE_TRANSPORT: "fake" })?.environment).toBe("live");
  });

  it("testDeps provides a fresh fake per call", async () => {
    const a = testDeps();
    const b = testDeps();
    await a.deps.shipping(createTestDb())!.credit();
    expect(a.paccofacile.calls.credit).toBe(1);
    expect(b.paccofacile.calls.credit).toBe(0);
  });
});
