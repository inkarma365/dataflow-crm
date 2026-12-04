import { toCents } from "@/domain/money";
import { addDaysKey, romeDateKey, weekdayIndex } from "@/domain/rome-time";
import type { ShippingEnvironment } from "@/domain/shipping-types";
import { createPaccofacileClient } from "./client";
import type { PaccofacileClient, Transport } from "./types";

/**
 * In-memory Paccofacile for tests and e2e (`PACCOFACILE_TRANSPORT=fake`). It is a fake *transport*:
 * the real client parses its envelopes, so parsing and error mapping are exercised too.
 * - quote: four deterministic services (two do not support insurance), price grows with weight;
 * - save / buy / label / detail: stateful, counted; the label is ready after `labelReadyAfter`
 *   not-ready answers; `buy` fails with a credit error when the credit is too low.
 * The success shapes of save, buy, label and detail are guesses until Task 0
 * (TODO(task0): allineare alle risposte reali).
 */

type Op = "account" | "credit" | "carriers" | "locality" | "quote" | "save" | "buy" | "label" | "detail";

export type FakeFailure = { op: Op; status: number; body: unknown } | { op: Op; network: true };

type FakeShipment = { id: number; serviceId: number; totalCents: number; reference: string; paid: boolean; labelCalls: number };

export type FakePaccofacileState = {
  creditCents: number;
  /** Not-ready label answers before the label is ready (per shipment). */
  labelReadyAfter: number;
  /** Calls per operation. */
  calls: Record<Op, number>;
  shipments: Map<number, FakeShipment>;
  nextId: number;
  /** Failures served (FIFO) by the next call of that operation. */
  failures: FakeFailure[];
  /** Services that appear in quotes; default FAKE_SERVICES. */
  services: FakeService[];
  now: () => Date;
  quoteCache: Map<string, { at: number; value: import("./types").QuoteResult }>;
};

export type FakeService = { serviceId: number; carrier: string; name: string; baseCents: number; insurance: boolean; printerRequired: boolean; deliveryDays: number };

export const FAKE_SERVICES: FakeService[] = [
  { serviceId: 110, carrier: "INPOST", name: "HOME TO HOME", baseCents: 599, insurance: false, printerRequired: false, deliveryDays: 3 },
  { serviceId: 108, carrier: "GLS", name: "EXPRESS", baseCents: 679, insurance: true, printerRequired: true, deliveryDays: 2 },
  { serviceId: 102, carrier: "SDA", name: "EXTRA LARGE", baseCents: 742, insurance: true, printerRequired: true, deliveryDays: 2 },
  { serviceId: 105, carrier: "BRT", name: "EXPRESS", baseCents: 810, insurance: false, printerRequired: false, deliveryDays: 1 },
];

const ops: Op[] = ["account", "credit", "carriers", "locality", "quote", "save", "buy", "label", "detail"];

export function createFakeState(init: Partial<Pick<FakePaccofacileState, "creditCents" | "labelReadyAfter" | "services" | "now">> = {}): FakePaccofacileState {
  return {
    creditCents: init.creditCents ?? 5000,
    labelReadyAfter: init.labelReadyAfter ?? 1,
    calls: Object.fromEntries(ops.map((o) => [o, 0])) as Record<Op, number>,
    shipments: new Map(),
    nextId: 900001,
    failures: [],
    services: init.services ?? FAKE_SERVICES,
    now: init.now ?? (() => new Date()),
    quoteCache: new Map(),
  };
}

/** Process-wide fake (e2e): credit from PACCOFACILE_FAKE_CREDIT (euro, "50.00"), label after PACCOFACILE_FAKE_LABEL_AFTER. */
export function getFakeState(env: Record<string, string | undefined> = process.env): FakePaccofacileState {
  const g = globalThis as { __paccofacileFake?: FakePaccofacileState };
  if (!g.__paccofacileFake) {
    const credit = env.PACCOFACILE_FAKE_CREDIT?.trim();
    const after = env.PACCOFACILE_FAKE_LABEL_AFTER?.trim();
    g.__paccofacileFake = createFakeState({
      creditCents: credit ? toCents(credit) : undefined,
      labelReadyAfter: after && /^\d+$/.test(after) ? Number(after) : undefined,
    });
  }
  return g.__paccofacileFake;
}

const euro = (c: number) => (c / 100).toFixed(2);
const ok = (data: unknown) => ({ status: 200, body: { header: { status: "SUCCESS", notification: { code: 0, messages: "Success" } }, data } });
const fail = (status: number, code: number, messages: unknown) => ({ status, body: { header: { status: "ERROR", notification: { code, messages } }, data: [] } });

/** Smallest valid-looking PDF (a label placeholder). */
const FAKE_PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n").toString("base64");

type Json = Record<string, unknown>;
const o = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});

/** Next working day (Mon–Fri) after `now`, Rome calendar. */
function firstPickup(now: Date): string {
  let k = addDaysKey(romeDateKey(now), 1);
  while (weekdayIndex(k) > 4) k = addDaysKey(k, 1);
  return k;
}

function missingLocality(section: string, a: Json): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const f of ["iso_code", "postal_code", "city", "StateOrProvinceCode"]) {
    if (!a[f]) out[`${section}.${f}`] = [`The ${section}.${f} field is required.`];
  }
  return out;
}

/** The fake's price: base, 50 cents per kg over 1 kg per parcel, insurance 1% (at least 2,10 €). */
function fakePrice(s: { baseCents: number }, weights: number[], insuredCents: number | null) {
  const kg = weights.reduce((sum, w) => sum + Math.max(1, Math.ceil(w)), 0);
  const service = s.baseCents + (kg - weights.length) * 50;
  const insurance = insuredCents != null ? Math.max(210, Math.round(insuredCents / 100)) : 0;
  return { service, insurance, total: service + insurance };
}

/** What the fake quotes for a service (tests: the price the sheet would show and send). */
export function fakePriceCents(state: FakePaccofacileState, serviceId: number, weights: number[], insuredCents: number | null): number | null {
  const s = state.services.find((x) => x.serviceId === serviceId);
  return s ? fakePrice(s, weights, insuredCents).total : null;
}

function quote(state: FakePaccofacileState, body: Json) {
  const svc = o(body.shipment_service);
  const parcels = Array.isArray(svc.parcels) ? svc.parcels.map(o) : [];
  const accessories = Array.isArray(svc.accessories) ? svc.accessories.map(o) : [];
  const pickup = missingLocality("pickup", o(body.pickup));
  const destination = missingLocality("destination", o(body.destination));
  if (Object.keys(pickup).length || Object.keys(destination).length || parcels.length === 0) {
    return fail(400, 4000, { pickup, destination, ...(parcels.length ? {} : { shipment_service: { PARCELS_REQUIRED: [] } }) });
  }
  const insured = accessories.find((a) => Number(a.service_id) === 7);
  const insuredCents = insured ? toCents(String(o(insured.amount_total).amount ?? 0)) : 0;
  const weights = parcels.map((p) => Number(p.weight ?? 1));
  const date = firstPickup(state.now());
  const services = state.services
    .filter((s) => !insured || s.insurance)
    .map((s) => {
      const { service, insurance, total } = fakePrice(s, weights, insured ? insuredCents : null);
      return {
        service_id: s.serviceId,
        carrier: s.carrier,
        name: s.name,
        price_total: { amount: euro(total), currency: "EUR", vat_amount: euro(Math.round((total * 22) / 122)), taxable_amount: Number(euro(total - Math.round((total * 22) / 122))) },
        price_service: { amount: euro(service), currency: "EUR", taxable_amount: euro(service), vat_amount: "0.00" },
        tax: { tax_name: "IVA_INCLUSA", tax_rate: 22 },
        pickup_date: { first_date: date, first_date_range: "AM", waiting_time: { days: 1, hours: 0, minutes: 0 } },
        delivery_date: { delivery_days: s.deliveryDays, first_delivery_date: addDaysKey(date, s.deliveryDays) },
        accessories: insured ? [{ accessory_id: 7, name: "ASSICURAZIONE", price: { amount: euro(insurance), currency: "EUR", vat_amount: 0, taxable_amount: 0 } }] : [],
        customes_required: 0,
        available_for_private_individuals: 1,
        printer_required: s.printerRequired ? 1 : 0,
        favorite: 0,
      };
    })
    .sort((a, b) => toCents(a.price_total.amount) - toCents(b.price_total.amount));
  return ok({ services_available: services, info_regole_sconti: [], info_voluminoso: [] });
}

function save(state: FakePaccofacileState, body: Json) {
  const errors: Record<string, Record<string, string[]>> = {};
  for (const section of ["pickup", "destination"]) {
    const a = o(body[section]);
    for (const f of ["header_name", "address", "phone"]) {
      if (!a[f]) (errors[section] ??= {})[`${section}.${f}`] = [`The ${section}.${f} field is required.`];
    }
    if (!a.building_number && !a.km_number) (errors[section] ??= {})[`${section}.building_number`] = [`The ${section}.building_number field is required when ${section}.km number is not present.`];
  }
  if (Object.keys(errors).length) return fail(400, 5000, { errors });
  const svc = o(body.shipment_service);
  const service = state.services.find((s) => s.serviceId === Number(svc.service_id));
  if (!service) return fail(400, 5000, { errors: { shipment_service: { "shipment_service.service_id": ["The selected shipment_service.service_id is invalid."] } } });
  const q = quote(state, body);
  const quoted = (o(q.body).data as Json | undefined)?.services_available as Json[] | undefined;
  const price = quoted?.find((s) => s.service_id === service.serviceId);
  const id = state.nextId++;
  state.shipments.set(id, {
    id,
    serviceId: service.serviceId,
    totalCents: price ? toCents(String(o(price.price_total).amount)) : service.baseCents,
    reference: String(o(body.additional_information).reference ?? ""),
    paid: false,
    labelCalls: 0,
  });
  // TODO(task0): forma reale della risposta di save
  return ok({ shipment_id: id });
}

function buy(state: FakePaccofacileState, body: Json) {
  const ids = Array.isArray(body.shipments) ? body.shipments.map(Number) : [];
  const list = ids.map((id) => state.shipments.get(id));
  if (!ids.length || list.some((s) => !s)) return fail(400, 4000, ["ERROR_SHIPMENT_ID"]);
  const total = list.reduce((sum, s) => sum + (s!.paid ? 0 : s!.totalCents), 0);
  // TODO(task0): errore reale di buy con credito insufficiente
  if (total > state.creditCents) return fail(400, 4000, ["CREDIT_NOT_ENOUGH"]);
  state.creditCents -= total;
  for (const s of list) s!.paid = true;
  return ok({ shipments: ids, payment_method: "CREDIT" });
}

function label(state: FakePaccofacileState, id: number) {
  const s = state.shipments.get(id);
  if (!s) return fail(400, 4000, ["ERROR_SHIPMENT_ID"]);
  if (!s.paid) return fail(400, 4000, ["LABEL_NOT_AVAILABLE"]);
  s.labelCalls++;
  if (s.labelCalls <= state.labelReadyAfter) return ok([]);
  return ok([{ label: "LABEL_LDV", format: "pdf", content: FAKE_PDF }]);
}

function detail(state: FakePaccofacileState, id: number) {
  const s = state.shipments.get(id);
  if (!s) return fail(400, 4000, ["ERROR_SHIPMENT_ID"]);
  const ready = s.paid && s.labelCalls > state.labelReadyAfter;
  return ok({ shipment_id: id, carrier_service_code: s.serviceId, tracking_numbers: ready ? [`FAKE${id}`] : [], note: s.reference });
}

/** Two-digit province from the first CAP digits, enough for the fake locality check. */
const CAP_PROVINCE: Record<string, string> = { "44": "FE", "00": "RM", "20": "MI", "04": "LT", "40": "BO", "10": "TO", "80": "NA" };

function locality(body: Json) {
  const search = String(body.search ?? "").trim();
  const cap = String(body.postal_code ?? "").trim();
  if (!search || search.toUpperCase() === "NONSERVITA") return ok({ items: [] });
  // the CAP as search lists its localities (live: 44029 → Lido degli Estensi, Lido di Spina, Porto Garibaldi)
  if (/^\d{5}$/.test(search)) {
    const names = search === "44029" ? ["LIDO DEGLI ESTENSI", "LIDO DI SPINA", "PORTO GARIBALDI"] : search === "00000" ? [] : ["FERRARA"];
    return ok({ items: names.map((n, i) => ({ cap: search, postal_code: search, locality: n, StateOrProvinceCode: CAP_PROVINCE[search.slice(0, 2)] ?? "FE", iso_code: "it", locality_id: String(i + 1) })) });
  }
  const province = CAP_PROVINCE[cap.slice(0, 2)] ?? "FE";
  return ok({
    items: [{ cap: cap || "44121", postal_code: cap || "44121", locality: search.toUpperCase(), StateOrProvinceCode: province, iso_code: String(body.iso_code ?? "it").toLowerCase(), locality_id: "1" }],
  });
}

function route(state: FakePaccofacileState, method: string, path: string, body: Json): { op: Op; run: () => { status: number; body: unknown } } {
  const m = /^service\/shipment\/(\d+)(\/label)?$/.exec(path);
  if (method === "GET" && m) {
    const id = Number(m[1]);
    return m[2] ? { op: "label", run: () => label(state, id) } : { op: "detail", run: () => detail(state, id) };
  }
  switch (`${method} ${path}`) {
    case "GET service/customers/account":
      return { op: "account", run: () => ok({ customer: { customer_id: "FAKE", firstname: "Prova", lastname: "Dataflow", contact: { email: "prova@example.com", telephone: "" }, account: { service: 1, company: "Dataflow (prova)" } } }) };
    case "GET service/customers/credit":
      return { op: "credit", run: () => ok({ cashback: { total: 0 }, credit: { value: euro(state.creditCents), currency: "EUR" } }) };
    case "GET service/carriers":
      return {
        op: "carriers",
        run: () => ok(state.services.map((s, i) => ({ service_id: s.serviceId, service_name: s.name, carrier_id: i + 1, carrier_name: s.carrier, dove: 1, box_type: s.name, pickup_type: 1 }))),
      };
    case "POST service/locality/validation":
      return { op: "locality", run: () => locality(body) };
    case "POST service/shipment/quote":
      return { op: "quote", run: () => quote(state, body) };
    case "POST service/shipment/save":
      return { op: "save", run: () => save(state, body) };
    case "POST service/shipment/buy":
      return { op: "buy", run: () => buy(state, body) };
  }
  throw new Error(`fake Paccofacile: ${method} ${path} non gestito`);
}

/** A `Transport` answering from `state`. */
export function fakeTransport(state: FakePaccofacileState): Transport {
  return async (url, init) => {
    const path = url.replace(/^.*\/v1\//, "");
    const body = init.body ? (JSON.parse(init.body) as Json) : {};
    const r = route(state, init.method, path, body);
    state.calls[r.op]++;
    const i = state.failures.findIndex((f) => f.op === r.op);
    if (i >= 0) {
      const f = state.failures.splice(i, 1)[0];
      if ("network" in f) throw new TypeError("fetch failed");
      return { status: f.status, text: async () => JSON.stringify(f.body) };
    }
    const res = r.run();
    return { status: res.status, text: async () => JSON.stringify(res.body) };
  };
}

/** Client over the fake transport; always configured, whatever the stored credentials. */
export function createFakePaccofacileClient(state: FakePaccofacileState, environment: ShippingEnvironment = "sandbox"): PaccofacileClient {
  return createPaccofacileClient({ environment, accountNumber: "FAKE", token: "fake-token", apiKey: "fake-key" }, fakeTransport(state), {
    skipLiveGuard: true,
    sleep: async () => {},
    log: () => {},
    now: () => state.now().getTime(),
    quoteCache: state.quoteCache,
  });
}
