import { createHash } from "node:crypto";
import { toCents } from "@/domain/money";
import { classify, flattenMessages, PaccofacileError } from "./errors";
import type {
  Account,
  BuyBody,
  BuyResult,
  Carrier,
  Credit,
  DetailResult,
  LabelDocument,
  LabelResult,
  Locality,
  LocalityQuery,
  PaccofacileClient,
  PaccofacileConfig,
  QuoteBody,
  QuoteResult,
  QuoteService,
  SaveBody,
  SaveResult,
  Transport,
} from "./types";

export const PACCOFACILE_BASE_URL = "https://paccofacile.tecnosogima.cloud";
const VERSION = "v1";
const TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 2_000;
const QUOTE_TTL_MS = 60_000;

type Env = Record<string, string | undefined>;
type Json = Record<string, unknown>;

export type ClientOptions = {
  /** Environment variables for the live guard (default process.env). */
  env?: Env;
  /** One line per call: method, path, status, duration, notification code. Never bodies or keys. */
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
  /** Quote cache (default: one shared per process). */
  quoteCache?: Map<string, { at: number; value: QuoteResult }>;
  /** Only for the in-memory fake: no request ever leaves the process. */
  skipLiveGuard?: boolean;
};

const sharedQuoteCache = new Map<string, { at: number; value: QuoteResult }>();

export const LIVE_BLOCKED_MESSAGE =
  "Ambiente Reale bloccato fuori dalla produzione: usa Prova, oppure imposta PACCOFACILE_ALLOW_LIVE_IN_DEV=1.";

/** Live calls spend real credit: outside production they need PACCOFACILE_ALLOW_LIVE_IN_DEV=1. */
export function liveAllowed(env: Env): boolean {
  return env.NODE_ENV === "production" || env.PACCOFACILE_ALLOW_LIVE_IN_DEV === "1";
}

// ---------------------------------------------------------------------------
// Defensive readers
// ---------------------------------------------------------------------------

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Json => (isObj(v) ? v : {});
const str = (v: unknown): string | null => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);
const int = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isSafeInteger(n) ? n : null;
};
const cents = (v: unknown): number => (typeof v === "string" || typeof v === "number" ? toCents(v) : 0);

/**
 * Envelope `{header:{status, notification:{code, messages}}, data}`: checks both the HTTP status and
 * `header.status`, returns `data` or throws a PaccofacileError.
 */
export function parseEnvelope(httpStatus: number, text: string, opts: { credentialsProbe?: boolean } = {}): unknown {
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    throw new PaccofacileError(httpStatus >= 500 || httpStatus === 429 ? "server" : "validazione", [], {
      httpStatus,
      message: `Paccofacile: risposta non JSON (HTTP ${httpStatus})`,
    });
  }
  const header = obj(obj(payload).header);
  const notification = obj(header.notification);
  const code = int(notification.code);
  const status = str(header.status);
  const ok = httpStatus >= 200 && httpStatus < 300 && (status === null || status.toUpperCase() === "SUCCESS");
  if (!ok) {
    const messages = flattenMessages(notification.messages);
    throw new PaccofacileError(classify(httpStatus, messages, opts), messages, { httpStatus, code });
  }
  return isObj(payload) && "data" in payload ? payload.data : payload;
}

function parseService(s: unknown): QuoteService {
  const o = obj(s);
  const total = obj(o.price_total);
  const service = obj(o.price_service);
  const pickup = obj(o.pickup_date);
  const delivery = obj(o.delivery_date);
  const range = str(pickup.first_date_range);
  return {
    serviceId: int(o.service_id) ?? 0,
    carrier: str(o.carrier) ?? "",
    name: str(o.name) ?? "",
    priceTotalCents: cents(total.amount),
    priceServiceCents: cents(service.amount ?? total.amount),
    vatCents: cents(total.vat_amount),
    pickupDate: str(pickup.first_date),
    pickupRange: range === "AM" || range === "PM" ? range : null,
    deliveryDays: int(delivery.delivery_days),
    firstDeliveryDate: str(delivery.first_delivery_date),
    accessories: (Array.isArray(o.accessories) ? o.accessories : []).map((a) => {
      const x = obj(a);
      return { accessoryId: int(x.accessory_id) ?? 0, name: str(x.name) ?? "", priceCents: cents(obj(x.price).amount) };
    }),
    printerRequired: int(o.printer_required) === 1,
    customsRequired: int(o.customes_required) === 1, // sic: "customes" in the API
    availableForPrivateIndividuals: int(o.available_for_private_individuals) !== 0,
    raw: s,
  };
}

/** `data.services_available[]`, sorted by total price (already sorted by the API; stable). */
export function parseQuote(data: unknown): QuoteResult {
  const list = obj(data).services_available;
  const services = (Array.isArray(list) ? list : []).map(parseService).filter((s) => s.serviceId > 0);
  services.sort((a, b) => a.priceTotalCents - b.priceTotalCents);
  return { services };
}

/** First value under one of `keys`, searched depth-first (objects and arrays). */
function deepFind(v: unknown, keys: string[], depth = 0): unknown {
  if (depth > 6) return undefined;
  if (Array.isArray(v)) {
    for (const x of v) {
      const r = deepFind(x, keys, depth + 1);
      if (r !== undefined) return r;
    }
  } else if (isObj(v)) {
    for (const k of keys) if (k in v && v[k] !== null && v[k] !== undefined) return v[k];
    for (const x of Object.values(v)) {
      const r = deepFind(x, keys, depth + 1);
      if (r !== undefined) return r;
    }
  }
  return undefined;
}

/**
 * Shipment id from the `save` response.
 * TODO(task0): verificare forma reale. Never observed: tried in order `data` itself (a number),
 * `data.shipment_id`, `data.id`, `data.shipment.{shipment_id,id}`, `data.shipments[0]`, then any
 * nested `shipment_id`.
 */
export function parseSave(data: unknown): SaveResult {
  const o = obj(data);
  const first = Array.isArray(o.shipments) ? o.shipments[0] : undefined;
  const candidates = [
    data,
    o.shipment_id,
    o.id,
    obj(o.shipment).shipment_id,
    obj(o.shipment).id,
    first,
    obj(first).shipment_id,
    obj(first).id,
    deepFind(data, ["shipment_id"]),
  ];
  for (const c of candidates) {
    const id = int(c);
    if (id !== null && id > 0) return { pfShipmentId: id, raw: data };
  }
  throw new PaccofacileError("server", ["SAVE_WITHOUT_SHIPMENT_ID"], { message: "Paccofacile: risposta di save senza id spedizione" });
}

/** Base64 documents found anywhere in the response (`{content, format, label}`), like scripts/paccofacile.py. */
function findDocuments(v: unknown, out: LabelDocument[] = [], depth = 0): LabelDocument[] {
  if (depth > 6) return out;
  if (Array.isArray(v)) v.forEach((x) => findDocuments(x, out, depth + 1));
  else if (isObj(v)) {
    if (typeof v.content === "string" && v.content.trim()) {
      const content = Buffer.from(v.content.replace(/^data:[^,]*,/, ""), "base64");
      if (content.length > 0) out.push({ kind: str(v.label) ?? "documento", format: (str(v.format) ?? "pdf").toLowerCase(), content });
    }
    for (const [k, x] of Object.entries(v)) if (k !== "content") findDocuments(x, out, depth + 1);
  }
  return out;
}

/**
 * Label documents. TODO(task0): verificare forma reale (array or object, `label` and `format`).
 * No document = not ready yet.
 */
export function parseLabel(data: unknown): LabelResult {
  const documents = findDocuments(data);
  return { ready: documents.length > 0, documents };
}

/**
 * Tracking numbers from the detail. TODO(task0): verificare forma reale. Accepts an array of
 * strings, an array of objects (`tracking_number` / `number` / `code`), or a comma-separated string.
 */
export function parseDetail(data: unknown): DetailResult {
  const raw = deepFind(data, ["tracking_numbers", "tracking_number", "trackingNumbers"]);
  const out: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === "string") v.split(/[,;\s]+/).forEach((t) => t.trim() && out.push(t.trim()));
    else if (typeof v === "number") out.push(String(v));
    else if (Array.isArray(v)) v.forEach(add);
    else if (isObj(v)) add(v.tracking_number ?? v.number ?? v.code ?? v.ldv ?? null);
  };
  add(raw);
  return { trackingNumbers: [...new Set(out)], raw: data };
}

function parseAccount(data: unknown): Account {
  const c = obj(obj(data).customer);
  const contact = obj(c.contact);
  const account = obj(c.account);
  return {
    customerId: str(c.customer_id) ?? "",
    firstname: str(c.firstname) ?? "",
    lastname: str(c.lastname) ?? "",
    email: str(contact.email),
    company: str(account.company) || null,
  };
}

function parseCredit(data: unknown): Credit {
  const o = obj(data);
  const credit = obj(o.credit);
  return { creditCents: cents(credit.value ?? 0), currency: str(credit.currency) ?? "EUR", pfcoin: int(obj(o.cashback).total) ?? 0 };
}

function parseCarriers(data: unknown): Carrier[] {
  return (Array.isArray(data) ? data : []).map((c) => {
    const o = obj(c);
    return {
      serviceId: int(o.service_id) ?? 0,
      serviceName: str(o.service_name) ?? "",
      carrierId: int(o.carrier_id) ?? 0,
      carrierName: str(o.carrier_name) ?? "",
      dove: int(o.dove),
      boxType: str(o.box_type),
      pickupType: int(o.pickup_type),
    };
  });
}

function parseLocalities(data: unknown): Locality[] {
  const items = obj(data).items;
  return (Array.isArray(items) ? items : []).map((i) => {
    const o = obj(i);
    return {
      postalCode: str(o.postal_code) ?? str(o.cap) ?? "",
      city: str(o.locality) ?? "",
      province: (str(o.StateOrProvinceCode) ?? "").toUpperCase(),
      isoCode: (str(o.iso_code) ?? "").toUpperCase(),
      localityId: str(o.locality_id),
    };
  });
}

/** `header.notification.code` for the log line ("" when absent or not JSON). */
function notificationCode(text: string): string {
  try {
    const c = obj(obj(obj(JSON.parse(text)).header).notification).code;
    return c === undefined || c === null ? "" : String(c);
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

/**
 * Typed Paccofacile client. Every response goes through `parseEnvelope`. Timeout 20 s; one retry
 * after 2 s on 429/503 for read-only calls only (never `save` / `buy`); `quote` cached 60 s per body.
 */
export function createPaccofacileClient(
  config: PaccofacileConfig,
  transport: Transport = fetch as unknown as Transport,
  opts: ClientOptions = {},
): PaccofacileClient {
  const env = opts.env ?? process.env;
  if (config.environment === "live" && !opts.skipLiveGuard && !liveAllowed(env)) {
    throw new PaccofacileError("credenziali", ["LIVE_BLOCKED"], { message: LIVE_BLOCKED_MESSAGE });
  }
  const log = opts.log ?? ((line: string) => console.info(line));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const cache = opts.quoteCache ?? sharedQuoteCache;
  const base = `${PACCOFACILE_BASE_URL}/${config.environment}/${VERSION}/`;
  const headers = {
    Authorization: `Bearer ${config.token}`,
    "Account-Number": config.accountNumber,
    "api-key": config.apiKey,
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  async function once(method: string, path: string, body: unknown): Promise<{ status: number; text: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = now();
    try {
      const res = await transport(base + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      return { status: res.status, text };
    } catch {
      const timedOut = controller.signal.aborted;
      log(`[paccofacile] ${method} ${path} ${timedOut ? "timeout" : "network-error"} ${now() - started}ms`);
      throw new PaccofacileError("rete", [], { message: timedOut ? "Paccofacile: timeout" : "Paccofacile: rete non raggiungibile" });
    } finally {
      clearTimeout(timer);
    }
  }

  async function call(method: "GET" | "POST", path: string, body: unknown, kind: { read: boolean; credentialsProbe?: boolean }): Promise<unknown> {
    let attempt = 0;
    for (;;) {
      const started = now();
      const res = await once(method, path, body);
      const code = notificationCode(res.text);
      log(`[paccofacile] ${method} ${path} ${res.status} ${now() - started}ms${code && code !== "0" ? ` code=${code}` : ""}`);
      if (kind.read && attempt === 0 && (res.status === 429 || res.status === 503)) {
        attempt++;
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      return parseEnvelope(res.status, res.text, { credentialsProbe: kind.credentialsProbe });
    }
  }

  const READ = { read: true };
  const PROBE = { read: true, credentialsProbe: true };
  const WRITE = { read: false };

  return {
    environment: config.environment,
    accountNumber: config.accountNumber,
    account: async () => parseAccount(await call("GET", "service/customers/account", undefined, PROBE)),
    credit: async () => parseCredit(await call("GET", "service/customers/credit", undefined, PROBE)),
    carriers: async () => parseCarriers(await call("GET", "service/carriers", undefined, PROBE)),
    validateLocality: async (q: LocalityQuery) =>
      parseLocalities(
        await call(
          "POST",
          "service/locality/validation",
          { iso_code: q.isoCode, search: q.search, ...(q.postalCode ? { postal_code: q.postalCode } : {}) },
          READ,
        ),
      ),
    async quote(body: QuoteBody, opts: { fresh?: boolean } = {}) {
      const key = `${config.environment}:${config.accountNumber}:${createHash("sha256").update(JSON.stringify(body)).digest("hex")}`;
      const t = now();
      const hit = cache.get(key);
      if (!opts.fresh && hit && t - hit.at < QUOTE_TTL_MS) return hit.value;
      const value = parseQuote(await call("POST", "service/shipment/quote", body, READ));
      if (cache.size > 200) for (const [k, v] of cache) if (t - v.at >= QUOTE_TTL_MS) cache.delete(k);
      cache.set(key, { at: t, value });
      return value;
    },
    save: async (body: SaveBody) => parseSave(await call("POST", "service/shipment/save", body, WRITE)),
    buy: async (body: BuyBody): Promise<BuyResult> => ({ raw: await call("POST", "service/shipment/buy", body, WRITE) }),
    async label(id: number): Promise<LabelResult> {
      try {
        return parseLabel(await call("GET", `service/shipment/${id}/label`, undefined, READ));
      } catch (e) {
        // TODO(task0): verificare come risponde `label` quando l'etichetta non è ancora pronta.
        // Until then a validation error that is not about the id means "not ready yet".
        if (e instanceof PaccofacileError && e.kind === "validazione" && !e.messages.includes("ERROR_SHIPMENT_ID")) {
          return { ready: false, documents: [] };
        }
        throw e;
      }
    },
    detail: async (id: number) => parseDetail(await call("GET", `service/shipment/${id}`, undefined, READ)),
  };
}
