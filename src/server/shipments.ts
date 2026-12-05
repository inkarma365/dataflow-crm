import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { customer, device, job, jobAssignee, jobDevice, note, shipment, user } from "@/db/schema";
import { emptyAddressParts, validateForShipping, type AddressParts, type FieldErrors, type ShipmentParty } from "@/domain/address";
import { SHIPPING_TEMPLATE_LABELS, type ShippingTemplateKey } from "@/domain/defaults";
import { buildWhatsAppUrl } from "@/domain/phone";
import { pickupNeedsCheck, pickupStillValid } from "@/domain/pickup-dates";
import { romeDateKey, romeToUtc } from "@/domain/rome-time";
import {
  buildQuoteBody,
  buildSaveBody,
  customerEmailKind,
  customerPrice,
  DIRECTION_LABELS,
  displayStatus,
  errorResolutions,
  margin,
  nextAction,
  PICKUP_RANGE_LABELS,
  PICKUP_RANGES,
  PRICING_MODES,
  parcelsForJob,
  rankServices,
  SHIPMENT_DIRECTIONS,
  SHIPMENT_STATUSES,
  type DisplayStatus,
  type ErrorResolution,
  type LabelFile,
  type NextActionKey,
  type Parcel,
  type PickupRange,
  type PricingMode,
  type RankedService,
  type ShipmentDirection,
  type ShipmentStatus,
  type ShippingEnvironment,
} from "@/domain/shipping";
import { isTerminal } from "@/domain/status";
import { renderTemplate } from "@/domain/templates";
import { trackingUrl } from "@/domain/tracking-links";
import { formatEuro } from "@/lib/format";
import { uploadsDir } from "@/server/attachments";
import type { Deps } from "@/server/deps";
import { UserError, userMessage } from "@/server/errors";
import { createEvent } from "@/server/events";
import { JOB_CLOSED } from "@/server/job-edit";
import { PaccofacileError, paccofacileUserMessage } from "@/server/paccofacile/errors";
import type { BuyBody, PaccofacileClient, QuoteService } from "@/server/paccofacile/types";
import { getSettings, parcelSchema, type Settings } from "@/server/settings";
import { customerParty } from "@/server/shipment-draft";
import { jobMessageContext } from "@/server/status";

export { customerParty };

/**
 * Shipment services: quotes, drafts, the idempotent purchase (save → buy), labels, delivery and
 * cancellation. Purchase rules (spec "Flusso di acquisto"):
 * - one in-memory lock per shipment on globalThis (instrumentation and routes are separate bundles,
 *   one pm2 process): a second request while one runs gets SHIPMENT_BUSY;
 * - persistent markers committed before every external call (`saveStartedAt` → save →
 *   `pfShipmentId`; `buyStartedAt` → buy → `purchasedAt`). node:sqlite is synchronous, so no
 *   transaction is ever open during an HTTP call;
 * - a marker left without its result (crash, pm2 reload, network cut after the request left)
 *   moves the shipment to `errore`: `save` and `buy` are never retried automatically, and a
 *   shipment with `pfShipmentId` never calls `save` again;
 * - a label not ready is normal: retried with backoff, never an error.
 */

export type Shipment = typeof shipment.$inferSelect;

export const SHIPPING_NOT_CONFIGURED = "Spedizioni non configurate. Chiedi a un amministratore di collegare Paccofacile.";
export const SHIPMENT_BUSY = "Richiesta già in corso";
export const SHIPMENT_NOT_FOUND = "Spedizione non trovata";
/** `save` left without an answer: the shipment may exist on Paccofacile (no search by reference). */
export const SAVE_UNCERTAIN = "Verifica su Paccofacile prima di riprovare: la spedizione potrebbe essere stata creata.";
/** `buy` left without an answer: never retried automatically (no double charge). */
export const BUY_UNCERTAIN = "Pagamento da verificare: controlla su Paccofacile se la spedizione risulta pagata prima di riprovare.";
export const BUY_FAILED = "Spedizione creata ma non pagata. Il credito non è stato scalato.";
export const LAB_INCOMPLETE = "Completa i dati del laboratorio in Impostazioni › Spedizioni.";
export const BILLING_MISSING =
  "Scegli il documento d'acquisto e la frequenza della fattura in Impostazioni › Spedizioni prima di pagare in Reale.";

/** Author of the notes written by the label worker (job-page shows "Sistema"). */
export const SYSTEM_ACTOR = "sistema";

/** Label retry delays in minutes: 1, 2, 5, 10, then every 30; stops 24 h after the purchase. */
export const LABEL_BACKOFF_MINUTES = [1, 2, 5, 10, 30] as const;
export const LABEL_GIVE_UP_MS = 24 * 60 * 60_000;

const MAX_INSURANCE_CENTS = 5_000_000; // 50.000,00 €
const MAX_PRICE_CENTS = 1_000_000; // 10.000,00 €

/** Field errors of the two parties, for inline messages (customer form / lab settings). */
export type ShipmentFieldErrors = { customer?: FieldErrors; lab?: FieldErrors };

/** An address or contact is not good enough for a courier: `fields` says which, in Italian. */
export class ShipmentAddressError extends UserError {
  readonly fields: ShipmentFieldErrors;
  constructor(message: string, fields: ShipmentFieldErrors) {
    super(message);
    this.name = "ShipmentAddressError";
    this.fields = fields;
  }
}

// ---------------------------------------------------------------------------------------------
// Lock (globalThis: shared by every bundle of the single Node process)
// ---------------------------------------------------------------------------------------------

const LOCKS = Symbol.for("dataflow.shipmentLocks");

function locks(): Set<string> {
  const g = globalThis as { [LOCKS]?: Set<string> };
  return (g[LOCKS] ??= new Set());
}

/** A purchase, label download or change is running for this shipment in this process. */
export function isShipmentBusy(id: string): boolean {
  return locks().has(id);
}

/** Taken synchronously before the first await: a second call in the same tick already sees it. */
async function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const held = locks();
  if (held.has(id)) throw new UserError(SHIPMENT_BUSY);
  held.add(id);
  try {
    return await fn();
  } finally {
    held.delete(id);
  }
}

// ---------------------------------------------------------------------------------------------
// View (job page: internal, so cost and margin are included; never secrets or file paths)
// ---------------------------------------------------------------------------------------------

export type ShipmentView = {
  id: string;
  jobId: string;
  direction: ShipmentDirection;
  /** "Ritiro dal cliente" / "Spedizione al cliente". */
  directionLabel: string;
  status: ShipmentStatus;
  /** Stored status, or "in_transito" (derived). */
  displayStatus: DisplayStatus;
  statusLabel: string;
  environment: ShippingEnvironment;
  pfShipmentId: number | null;
  serviceId: number | null;
  carrier: string | null;
  serviceName: string | null;
  /** Rome day `YYYY-MM-DD`. */
  pickupDate: string | null;
  pickupRange: PickupRange | null;
  sender: ShipmentParty;
  recipient: ShipmentParty;
  parcels: Parcel[];
  insuranceCents: number | null;
  /** Real cost (VAT included), known from the save; fixed at purchase. */
  costCents: number | null;
  pricingMode: PricingMode;
  customerPriceCents: number;
  /** Customer price − cost (negative allowed); null while the cost is unknown. */
  marginCents: number | null;
  trackingNumbers: string[];
  /** Carrier tracking page of the first number, or null. */
  trackingUrl: string | null;
  /** In a pickup the customer prints the label. */
  printerRequired: boolean;
  /** `/api/spedizioni/<id>/etichetta` while a label PDF is stored. */
  labelUrl: string | null;
  /** The label PDFs were deleted by the retention (90 days after delivery/cancellation). */
  labelPurged: boolean;
  labelAttempts: number;
  labelNextAttemptAt: Date | null;
  /** Paid, no label and no more automatic retries (24 h passed): show the "aprila da Paccofacile" notice. */
  labelStalled: boolean;
  /** Last failure, in Italian. */
  lastError: string | null;
  nextAction: { key: NextActionKey; label: string } | null;
  /** A request on this shipment is running right now. */
  busy: boolean;
  customerNotifiedAt: Date | null;
  customerLabelSentAt: Date | null;
  /** The email the operator can (re)send now, or null. */
  emailKind: ShippingTemplateKey | null;
  /** wa.me message about the booked pickup / the departing parcel (needs `baseUrl`; null without a valid phone). */
  whatsappUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
  purchasedAt: Date | null;
  deliveredAt: Date | null;
};

export function toShipmentView(s: Shipment, now: Date, whatsappUrl: string | null = null): ShipmentView {
  const status = { status: s.status, pickupDate: s.pickupDate, trackingNumbers: s.trackingNumbers };
  const shown = displayStatus(status, now);
  const hasLabel = s.labelFiles.length > 0 && !s.labelPurgedAt;
  return {
    id: s.id,
    jobId: s.jobId,
    direction: s.direction,
    directionLabel: DIRECTION_LABELS[s.direction],
    status: s.status,
    displayStatus: shown,
    statusLabel: SHIPMENT_STATUSES[shown].label,
    environment: s.environment,
    pfShipmentId: s.pfShipmentId,
    serviceId: s.serviceId,
    carrier: s.carrier,
    serviceName: s.serviceName,
    pickupDate: s.pickupDate,
    pickupRange: s.pickupRange,
    sender: s.sender,
    recipient: s.recipient,
    parcels: s.parcels,
    insuranceCents: s.insuranceCents,
    costCents: s.costCents,
    pricingMode: s.pricingMode,
    customerPriceCents: s.customerPriceCents,
    marginCents: margin(s.customerPriceCents, s.costCents),
    trackingNumbers: s.trackingNumbers,
    trackingUrl: trackingUrl(s.carrier, s.trackingNumbers[0]),
    printerRequired: s.printerRequired,
    labelUrl: hasLabel ? `/api/spedizioni/${s.id}/etichetta` : null,
    labelPurged: !!s.labelPurgedAt,
    labelAttempts: s.labelAttempts,
    labelNextAttemptAt: s.labelNextAttemptAt,
    labelStalled: s.status === "pagata" && s.labelNextAttemptAt === null,
    lastError: s.lastError,
    nextAction: nextAction({ ...status, direction: s.direction, costCents: s.costCents }, now),
    busy: isShipmentBusy(s.id),
    customerNotifiedAt: s.customerNotifiedAt,
    customerLabelSentAt: s.customerLabelSentAt,
    emailKind: customerEmailKind({ ...status, direction: s.direction, printerRequired: s.printerRequired, hasLabel }, now),
    whatsappUrl,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    purchasedAt: s.purchasedAt,
    deliveredAt: s.deliveredAt,
  };
}

/** Shipments of a job, oldest first. */
export function listJobShipments(db: Db, jobId: string, now: Date = new Date(), baseUrl?: string): ShipmentView[] {
  return db
    .select()
    .from(shipment)
    .where(eq(shipment.jobId, jobId))
    .orderBy(asc(shipment.createdAt), asc(sql`rowid`))
    .all()
    .map((s) => toShipmentView(s, now, baseUrl ? shipmentWhatsAppUrl(db, s, baseUrl, now) : null));
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function load(db: Db, id: string): Shipment {
  const row = db.select().from(shipment).where(eq(shipment.id, id)).get();
  if (!row) throw new UserError(SHIPMENT_NOT_FOUND);
  return row;
}

function update(db: Db, id: string, set: Partial<typeof shipment.$inferInsert>): Shipment {
  return db.update(shipment).set(set).where(eq(shipment.id, id)).returning().get()!;
}

function addSystemNote(db: Db, jobId: string, actor: string, body: string, now: Date) {
  db.insert(note).values({ id: crypto.randomUUID(), jobId, authorId: actor, body, createdAt: now }).run();
}

function requireClient(db: Db, deps: Deps): PaccofacileClient {
  const client = deps.shipping(db);
  if (!client) throw new UserError(SHIPPING_NOT_CONFIGURED);
  return client;
}

const ENV_LABEL: Record<ShippingEnvironment, string> = { sandbox: "Prova", live: "Reale" };

function assertSameEnvironment(s: Shipment, client: PaccofacileClient) {
  if (s.environment !== client.environment) {
    throw new UserError(
      `Questa spedizione è stata creata in ${ENV_LABEL[s.environment]}, ora le spedizioni sono in ${ENV_LABEL[client.environment]}: annullala e creane una nuova.`,
    );
  }
}

type JobRow = { id: string; code: string; status: typeof job.$inferSelect.status };

function loadJob(db: Db, jobId: string): JobRow & { customer: typeof customer.$inferSelect } {
  const row = db
    .select({ id: job.id, code: job.code, status: job.status, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, jobId))
    .get();
  if (!row) throw new UserError("Pratica non trovata");
  return row;
}

const hasErrors = (e: FieldErrors) => Object.keys(e).length > 0;

/** Both parties must satisfy `validateForShipping`; Italian messages per field (UX §8.4, §12.5). */
function assertParties(customerP: ShipmentParty, lab: ShipmentParty, direction: ShipmentDirection) {
  const c = validateForShipping(customerP);
  const l = validateForShipping(lab);
  if (!hasErrors(c) && !hasErrors(l)) return;
  const fields: ShipmentFieldErrors = {};
  if (hasErrors(c)) fields.customer = c;
  if (hasErrors(l)) fields.lab = l;
  let message = LAB_INCOMPLETE;
  if (hasErrors(c)) {
    const keys = Object.keys(c);
    message =
      keys.length === 1 && keys[0] === "phone"
        ? "Il corriere ha bisogno di un telefono del cliente."
        : direction === "ritiro"
          ? "Serve l'indirizzo completo per richiedere il ritiro."
          : "Serve l'indirizzo completo del cliente per spedire.";
  }
  throw new ShipmentAddressError(message, fields);
}

/**
 * `locality/validation` on the customer's CAP and city (Italy). Verified live on 2026-12-04: a CAP
 * that does not belong to the city (e.g. Comacchio + 44029, Porto Garibaldi's CAP) gives no items,
 * so no result mostly means "CAP and city do not match". Neither Google field is always right: a
 * frazione with its own CAP passes only by its name (Porto Garibaldi 44029, not Comacchio), another
 * only by the comune (Roma 00121, not Ostia). So on no result the CAP alone is searched (verified:
 * `search` = the CAP lists its localities) and the names go in the message for the operator to pick.
 * The province code returned by Paccofacile
 * replaces ours: it uses mixed Sardinian codes (Olbia SS, Carbonia SU, Sanluri VS), while the quote
 * ignores the province altogether.
 */
async function checkLocality(client: PaccofacileClient, party: ShipmentParty): Promise<ShipmentParty> {
  if ((party.country || "IT").toUpperCase() !== "IT") return party;
  const items = await client.validateLocality({ isoCode: "IT", search: party.city.trim(), postalCode: party.postalCode.trim() });
  if (items.length === 0) {
    const names = await localitiesOfCap(client, party.postalCode.trim());
    if (names.length > 0) {
      throw new ShipmentAddressError(`CAP e città del cliente non corrispondono. Per il CAP ${party.postalCode.trim()} il corriere conosce: ${names.join(", ")}. Correggi la città.`, {
        customer: { city: `Per il CAP ${party.postalCode.trim()}: ${names.join(", ")}.` },
      });
    }
    throw new ShipmentAddressError(LOCALITY_MISMATCH, {
      customer: { postalCode: "Controlla il CAP.", city: "Controlla la città." },
    });
  }
  const match = items.find((i) => i.postalCode === party.postalCode.trim()) ?? items[0];
  return /^[A-Z]{2}$/.test(match.province) ? { ...party, province: match.province } : party;
}

export const LOCALITY_MISMATCH = "CAP e città del cliente non corrispondono, o la località non è servita. Controllali.";

/** The localities Paccofacile knows for a CAP, for the message only: a failure gives none. */
async function localitiesOfCap(client: PaccofacileClient, cap: string): Promise<string[]> {
  if (!/^\d{5}$/.test(cap)) return [];
  const items = await client.validateLocality({ isoCode: "IT", search: cap, postalCode: cap }).catch(() => []);
  const names = items.filter((i) => i.postalCode === cap).map((i) => titleCase(i.city));
  return [...new Set(names)].slice(0, 8);
}

/** "LIDO DEGLI ESTENSI" → "Lido degli Estensi": articles and prepositions stay lower case. */
function titleCase(s: string): string {
  const small = new Set(["di", "del", "dei", "degli", "della", "delle", "dello", "da", "in", "al", "allo", "alla", "sul", "sulla", "e", "d", "l", "nell", "dell", "all", "sull"]);
  return s
    .trim()
    .toLowerCase()
    .replace(/\p{L}+/gu, (w, at: number) => (at > 0 && small.has(w) ? w : w[0].toUpperCase() + w.slice(1)));
}

/**
 * What a failure looks like in the server log: kind and codes only. Provider messages (SMTP,
 * Paccofacile) may repeat the recipient's email, name or address, so they are never logged.
 */
export function logSafe(e: unknown): string {
  if (e instanceof PaccofacileError) return `Paccofacile ${e.kind}${e.httpStatus ? ` HTTP ${e.httpStatus}` : ""}${e.code != null ? ` code=${e.code}` : ""}`;
  if (e instanceof Error) {
    const code = (e as { code?: unknown; responseCode?: unknown }).responseCode ?? (e as { code?: unknown }).code;
    return `${e.name}${typeof code === "string" || typeof code === "number" ? ` ${code}` : ""}`;
  }
  return typeof e;
}

/** `buy` billing from the settings; mandatory in live (no silent default on money), sandbox falls back to ricevuta/mensile. */
function billingFor(settings: Settings, environment: ShippingEnvironment): Pick<BuyBody, "billing_type" | "billing_date"> {
  const b = settings.shipping.billing;
  if (environment === "live" && (!b.type || !b.date)) throw new UserError(BILLING_MISSING);
  return { billing_type: b.type ?? 1, billing_date: String(b.date ?? 1) as "1" | "2" };
}

/** Paccofacile answered with a definite refusal: nothing was created or charged. */
function definitelyFailed(e: unknown): e is PaccofacileError {
  return e instanceof PaccofacileError && (e.kind === "validazione" || e.kind === "credenziali" || e.kind === "credito");
}

function errorText(e: unknown): string {
  if (e instanceof PaccofacileError) return paccofacileUserMessage(e);
  if (e instanceof UserError) return e.message;
  return "Paccofacile non risponde. Riprova tra poco.";
}

const dayMonth = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}`;

const longDateFmt = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", weekday: "long", day: "numeric", month: "long" });

/** `2026-12-09` → "mercoledì 9 dicembre" (UX §12: dates in sentences). */
export function longPickupDate(key: string): string {
  return longDateFmt.format(romeToUtc(key, "12:00"));
}

/** Time slot in a sentence: "in mattinata" / "nel pomeriggio". */
export const PICKUP_RANGE_TEXT: Record<PickupRange, string> = { AM: "in mattinata", PM: "nel pomeriggio" };

/** "Ritiro" / "Spedizione al cliente" at the start of a timeline note. */
const NOTE_SUBJECT: Record<ShipmentDirection, string> = { ritiro: "Ritiro", ritorno: "Spedizione al cliente" };

/** Subject + participle agreeing with it: "Ritiro annullato" / "Spedizione al cliente annullata". */
function subjectDone(d: ShipmentDirection, participle: string): string {
  return `${NOTE_SUBJECT[d]} ${d === "ritiro" ? participle : participle.replace(/o$/, "a")}`;
}

const OF_SHIPMENT: Record<ShipmentDirection, string> = { ritiro: "del ritiro", ritorno: "della spedizione al cliente" };

function costText(s: Shipment): string {
  const cost = s.costCents === null ? "costo sconosciuto" : `costo ${formatEuro(s.costCents)}`;
  const customerText = s.customerPriceCents === 0 ? "al cliente gratis" : `al cliente ${formatEuro(s.customerPriceCents)}`;
  return `${cost}, ${customerText}`;
}

/** "GLS, 09/12 mattina". */
function serviceText(s: Shipment): string {
  const when = s.pickupDate ? `, ${dayMonth(s.pickupDate)}${s.pickupRange ? ` ${PICKUP_RANGE_LABELS[s.pickupRange]}` : ""}` : "";
  return `${s.carrier ?? "corriere"}${when}`;
}

function statusError(s: Shipment): string {
  switch (s.status) {
    case "pagata":
    case "etichetta_pronta":
      return "La spedizione è già pagata.";
    case "consegnata":
    case "annullata":
      return "La spedizione è conclusa.";
    case "errore":
      return s.lastError ?? "La spedizione è da controllare.";
    case "bozza":
      return "Completa prima la richiesta.";
    case "creata":
      return "La spedizione è già creata: va solo pagata.";
  }
}

/**
 * A marker left without its result means the process stopped during the call (crash, reload):
 * the outcome is unknown, so the shipment goes to `errore` and nothing is retried automatically.
 * Call only while holding the lock (a running call holds it too). Returns the updated row.
 */
function recoverInterrupted(db: Db, s: Shipment, now: Date, actor: string): Shipment {
  let message: string | null = null;
  if ((s.status === "bozza" || s.status === "creata") && s.saveStartedAt && !s.pfShipmentId) message = SAVE_UNCERTAIN;
  else if (s.status === "creata" && s.buyStartedAt && !s.purchasedAt) message = BUY_UNCERTAIN;
  if (!message) return s;
  const row = update(db, s.id, { status: "errore", lastError: message, labelNextAttemptAt: null, updatedAt: now });
  addSystemNote(db, s.jobId, actor, `${NOTE_SUBJECT[s.direction]} da controllare: ${message}`, now);
  return row;
}

/** Shipments with an interrupted marker and no running request (worker, at every tick). */
export function recoverInterruptedShipments(db: Db, now: Date): number {
  const rows = db
    .select()
    .from(shipment)
    .where(
      sql`(${shipment.saveStartedAt} is not null and ${shipment.pfShipmentId} is null and ${shipment.status} in ('bozza', 'creata'))
        or (${shipment.buyStartedAt} is not null and ${shipment.purchasedAt} is null and ${shipment.status} = 'creata')`,
    )
    .all();
  let n = 0;
  for (const r of rows) {
    if (isShipmentBusy(r.id)) continue;
    if (recoverInterrupted(db, r, now, SYSTEM_ACTOR).status === "errore") n++;
  }
  return n;
}

// ---------------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------------

const parcelsInput = z.array(parcelSchema, { error: "Colli non validi" }).min(1, "Aggiungi almeno un collo").max(10, "Al massimo 10 colli");
const insuranceInput = z
  .number({ error: "Valore assicurato non valido" })
  .int("Valore assicurato non valido")
  .min(0, "Valore assicurato non valido")
  .max(MAX_INSURANCE_CENTS, `Il valore assicurato non può superare ${formatEuro(MAX_INSURANCE_CENTS)}`)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));
const idInput = z.string().min(1).max(100);
const directionInput = z.enum(SHIPMENT_DIRECTIONS, { error: "Tipo di spedizione non valido" });

const localityInput = z
  .object({
    postalCode: z.string().trim().min(1, "Manca il CAP.").max(15),
    city: z.string().trim().min(1, "Manca la città.").max(30),
    province: z.string().trim().max(60).default(""),
    country: z.string().trim().max(2).default("IT"),
  })
  .strict();

export type LocalityInput = z.input<typeof localityInput>;

function localityParts(l: z.output<typeof localityInput>): AddressParts {
  return { ...emptyAddressParts(), postalCode: l.postalCode, city: l.city, province: l.province.toUpperCase(), country: (l.country || "IT").toUpperCase() };
}

/** A quoted service for the UI: ranked, without the raw Paccofacile object. */
export type QuotedService = Omit<RankedService, "raw">;

function forUi(services: QuoteService[], preferredId: number | null): QuotedService[] {
  return rankServices(services, preferredId).map(({ raw, ...s }) => {
    void raw;
    return s;
  });
}

// ---------------------------------------------------------------------------------------------
// Quotes
// ---------------------------------------------------------------------------------------------

const previewInput = z
  .object({ fromLocality: localityInput, toLocality: localityInput.nullable().optional(), parcels: parcelsInput, insuranceCents: insuranceInput })
  .strict();
export type QuotePreviewInput = z.input<typeof previewInput>;
export type QuotePreviewResult = { services: QuotedService[]; environment: ShippingEnvironment };

/**
 * Quote before the job exists (intake): localities and parcels only, no personal data.
 * `toLocality` defaults to the lab (a pickup at the customer's).
 */
export async function quotePreview(db: Db, raw: QuotePreviewInput, deps: Deps): Promise<QuotePreviewResult> {
  const v = previewInput.parse(raw);
  const client = requireClient(db, deps);
  const settings = getSettings(db);
  const to = v.toLocality ? localityParts(v.toLocality) : settings.shipping.lab;
  if (!to.postalCode.trim() || !to.city.trim()) throw new UserError(LAB_INCOMPLETE);
  const body = buildQuoteBody({ direction: "ritiro", customer: localityParts(v.fromLocality), lab: to, parcels: v.parcels, insuranceCents: v.insuranceCents });
  const quote = await client.quote(body);
  return { services: forUi(quote.services, settings.shipping.preferredServiceId), environment: client.environment };
}

const quoteInput = z
  .object({ jobId: idInput, direction: directionInput, parcels: parcelsInput, insuranceCents: insuranceInput })
  .strict();
export type QuoteShipmentInput = z.input<typeof quoteInput>;

export type ShipmentQuote = {
  services: QuotedService[];
  environment: ShippingEnvironment;
  /** "Da Mario Rossi, Ferrara a Dataflow, Ferrara". */
  from: { name: string; city: string };
  to: { name: string; city: string };
};

type Parties = { customer: ShipmentParty; lab: ShipmentParty };

/** Customer and lab, validated for a courier, the customer's locality checked with Paccofacile. */
async function shippingParties(db: Db, jobId: string, direction: ShipmentDirection, client: PaccofacileClient, settings: Settings): Promise<Parties & { job: JobRow }> {
  const j = loadJob(db, jobId);
  const customerP = customerParty(j.customer);
  const lab = settings.shipping.lab;
  assertParties(customerP, lab, direction);
  return { customer: await checkLocality(client, customerP), lab, job: j };
}

const partyRoute = (direction: ShipmentDirection, p: Parties) => {
  const sender = direction === "ritiro" ? p.customer : p.lab;
  const recipient = direction === "ritiro" ? p.lab : p.customer;
  return { sender, recipient };
};

/**
 * Live quote for a job's shipment: validates both parties (`validateForShipping`, field errors in
 * Italian) and the customer's locality, then quotes. Nothing is saved. Services in price order.
 */
export async function quoteShipment(db: Db, raw: QuoteShipmentInput, deps: Deps): Promise<ShipmentQuote> {
  const v = quoteInput.parse(raw);
  const settings = getSettings(db);
  const client = requireClient(db, deps);
  const p = await shippingParties(db, v.jobId, v.direction, client, settings);
  if (isTerminal(p.job.status)) throw new UserError(JOB_CLOSED);
  const quote = await client.quote(buildQuoteBody({ direction: v.direction, customer: p.customer, lab: p.lab, parcels: v.parcels, insuranceCents: v.insuranceCents }));
  const { sender, recipient } = partyRoute(v.direction, p);
  return {
    services: forUi(quote.services, settings.shipping.preferredServiceId),
    environment: client.environment,
    from: { name: sender.name, city: sender.city },
    to: { name: recipient.name, city: recipient.city },
  };
}

// ---------------------------------------------------------------------------------------------
// Draft
// ---------------------------------------------------------------------------------------------

const draftInput = z
  .object({
    jobId: idInput,
    direction: directionInput,
    parcels: parcelsInput.optional(),
    insuranceCents: insuranceInput,
    pricingMode: z.enum(PRICING_MODES).optional(),
    customerPriceCents: z.number().int().min(0).max(MAX_PRICE_CENTS).nullable().optional(),
  })
  .strict();
export type CreateDraftInput = z.input<typeof draftInput>;

/**
 * A `bozza` for the job (sheet closed without confirming, or the intake's "Salva e richiedi
 * ritiro"). Parcels default to the job's devices (a return copies the pickup's parcels); pricing
 * to the settings' default for the direction. Addresses are snapshots of now and are refreshed at
 * confirmation. An existing untouched draft of the same direction is reused (double tap).
 */
export function createDraft(db: Db, raw: CreateDraftInput, byUserId: string, deps: Deps): ShipmentView {
  const v = draftInput.parse(raw);
  const now = deps.now();
  const settings = getSettings(db);
  const j = loadJob(db, v.jobId);
  if (isTerminal(j.status)) throw new UserError(JOB_CLOSED);
  const existing = db.select().from(shipment).where(eq(shipment.jobId, v.jobId)).orderBy(asc(shipment.createdAt)).all();
  let parcels = v.parcels;
  if (!parcels) {
    const pickup = existing.find((s) => s.direction === "ritiro" && s.status !== "annullata");
    if (v.direction === "ritorno" && pickup) parcels = pickup.parcels;
    else {
      const devices = db.select({ type: device.type }).from(jobDevice).innerJoin(device, eq(device.id, jobDevice.deviceId)).where(eq(jobDevice.jobId, v.jobId)).all();
      parcels = parcelsForJob(devices, settings.shipping.parcelPresets);
    }
  }
  const pricingMode = v.pricingMode ?? settings.shipping.defaultPricing[v.direction];
  const { sender, recipient } = partyRoute(v.direction, { customer: customerParty(j.customer), lab: settings.shipping.lab });
  const values = {
    parcels,
    insuranceCents: v.insuranceCents,
    pricingMode,
    customerPriceCents: pricingMode === "libero" ? (v.customerPriceCents ?? 0) : 0,
    sender,
    recipient,
    environment: settings.shipping.environment,
    updatedAt: now,
  };
  const reusable = existing.find((s) => s.direction === v.direction && s.status === "bozza" && !s.saveStartedAt && !isShipmentBusy(s.id));
  if (!reusable && existing.some((s) => s.direction === v.direction && isActive(s))) throw new UserError(ALREADY_ACTIVE[v.direction]);
  const row = reusable
    ? update(db, reusable.id, values)
    : db
        .insert(shipment)
        .values({ id: crypto.randomUUID(), jobId: v.jobId, direction: v.direction, status: "bozza", createdById: byUserId, createdAt: now, ...values })
        .returning()
        .get();
  return viewOf(db, row, deps);
}

// ---------------------------------------------------------------------------------------------
// Confirm (save + buy) and pay (buy only)
// ---------------------------------------------------------------------------------------------

const confirmInput = z
  .object({
    shipmentId: idInput,
    serviceId: z.number({ error: "Scegli il corriere" }).int().positive("Scegli il corriere"),
    pickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data di ritiro non valida").nullable().optional(),
    pickupRange: z.enum(PICKUP_RANGES).nullable().optional(),
    pricingMode: z.enum(PRICING_MODES, { error: "Scegli quanto paga il cliente" }),
    customerPriceCents: z.number().int().min(0, "Prezzo al cliente non valido").max(MAX_PRICE_CENTS, "Prezzo al cliente troppo alto").nullable().optional(),
    parcels: parcelsInput.optional(),
    insuranceCents: insuranceInput,
    /** The price shown on the button ("Paga 6,79 € e prenota"): a different quote is not bought. */
    expectedCostCents: z.number().int().min(0).nullable().optional(),
    /** "Invia email al cliente" (default on): the "Ritiro prenotato" email at purchase. */
    notifyCustomer: z.boolean().optional(),
    /** "Salva e paga dopo": save only (status `creata`). */
    payLater: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.pricingMode !== "libero" || v.customerPriceCents != null, { message: "Indica il prezzo al cliente", path: ["customerPriceCents"] })
  // paying needs the price the operator saw: without it a different quote could be bought
  .refine((v) => v.payLater === true || v.expectedCostCents != null, { message: "Aggiorna la pagina prima di pagare.", path: ["expectedCostCents"] });
export type ConfirmShipmentInput = z.input<typeof confirmInput>;

export type ShipmentResult = {
  shipment: ShipmentView;
  /** An email went to the customer during this request. */
  emailSent: boolean;
  /** Credit read before buying (null when not read). */
  creditCents: number | null;
  /**
   * Nothing was saved or paid: the pickup chosen (or saved) is gone. The operator confirms the
   * first pickup available now and its price ("Usa questa data" / "Paga 7,20 € e prenota").
   */
  requote?: PickupProposal;
};

export type PickupProposal = {
  previous: { pickupDate: string | null; pickupRange: PickupRange | null; costCents: number | null };
  next: { serviceId: number; carrier: string; pickupDate: string; pickupRange: PickupRange; costCents: number };
};

/**
 * "Paga e prenota" (or "Salva e paga dopo"): re-quotes to fix the chosen service's price, then
 * `save` (once ever) and `buy` with persistent markers. Insufficient credit: `save` yes, `buy`
 * no → `creata` ("Da pagare"). On `creata` it skips `save` and only buys.
 * Failures: refused `save` → `bozza` with `lastError`; refused `buy` → `creata` with `lastError`;
 * no answer → `errore` (never retried automatically). These throw a UserError after recording.
 */
export async function confirmShipment(db: Db, raw: ConfirmShipmentInput, byUserId: string, deps: Deps): Promise<ShipmentResult> {
  const v = confirmInput.parse(raw);
  return withLock(v.shipmentId, async () => {
    const s = recoverInterrupted(db, load(db, v.shipmentId), deps.now(), byUserId);
    if (s.status !== "bozza" && s.status !== "creata") throw new UserError(statusError(s));
    const settings = getSettings(db);
    const client = requireClient(db, deps);
    const billing = billingFor(settings, client.environment);
    const notify = v.notifyCustomer ?? true;

    if (s.status === "creata") {
      // already saved: only the customer price may change, then pay (never a second save)
      assertSameEnvironment(s, client);
      assertSameSaved(s, v, raw.insuranceCents !== undefined, pickupNeedsCheck(s.pickupDate, deps.now()));
      const cost = s.costCents ?? 0;
      const priced = update(db, s.id, { pricingMode: v.pricingMode, customerPriceCents: customerPrice(v.pricingMode, cost, v.customerPriceCents ?? null), updatedAt: deps.now() });
      if (pickupNeedsCheck(priced.pickupDate, deps.now())) {
        const accept = v.pickupDate && v.expectedCostCents != null ? { pickupDate: v.pickupDate, pickupRange: v.pickupRange ?? "AM", costCents: v.expectedCostCents } : null;
        return rebookExpired(db, priced, { client, settings, billing, accept, notify, payLater: v.payLater === true }, byUserId, deps);
      }
      return payLocked(db, priced, client, billing, byUserId, deps, notify, v.payLater === true);
    }
    return saveAndBuy(db, s, v, raw.insuranceCents !== undefined, { client, settings, billing, notify }, byUserId, deps);
  });
}

type ConfirmValues = z.output<typeof confirmInput>;

/** A shipment that is (or may be) on Paccofacile and not finished: a second one would book twice. */
function isActive(s: Shipment): boolean {
  if (s.status === "bozza") return !!s.saveStartedAt || isShipmentBusy(s.id);
  return s.status === "creata" || s.status === "pagata" || s.status === "etichetta_pronta" || s.status === "errore";
}

export const ALREADY_ACTIVE: Record<ShipmentDirection, string> = {
  ritiro: "Questa pratica ha già un ritiro in corso: aprilo dalla scheda Spedizioni, oppure annullalo prima di richiederne un altro.",
  ritorno: "Questa pratica ha già una spedizione al cliente in corso: aprila dalla scheda Spedizioni, oppure annullala prima di prepararne un'altra.",
};

export const SAVED_DIFFERENT =
  "Questa spedizione è già stata creata su Paccofacile con un altro corriere, collo o prezzo (forse da un'altra finestra): ricarica la pagina.";

/**
 * Confirm on a `creata` shipment pays what was saved on Paccofacile: a request for another service,
 * other parcels, insurance or price (e.g. a second browser tab still on the old draft) is refused.
 * The price is not compared when the pickup day must be checked again (`requote` decides it).
 */
function assertSameSaved(s: Shipment, v: ConfirmValues, insuranceGiven: boolean, pickupCheck: boolean) {
  const sameParcels = !v.parcels || JSON.stringify(v.parcels) === JSON.stringify(s.parcels);
  const sameInsurance = !insuranceGiven || (v.insuranceCents ?? null) === (s.insuranceCents ?? null);
  const samePrice = pickupCheck || v.expectedCostCents == null || v.expectedCostCents === s.costCents;
  if (v.serviceId !== s.serviceId || !sameParcels || !sameInsurance || !samePrice) throw new UserError(SAVED_DIFFERENT);
}
type PurchaseCtx = {
  client: PaccofacileClient;
  settings: Settings;
  billing: Pick<BuyBody, "billing_type" | "billing_date">;
  notify: boolean;
  /** Rebooking an expired pickup: the `creata` row stays untouched until the new `save` starts. */
  rebook?: { note: string };
};

/**
 * `save` (once ever) then `buy`, on a `bozza` (lock held). A chosen pickup that is past, or earlier
 * than the first slot the fresh quote offers, is not sent: the result carries `requote` instead.
 * With `ctx.rebook` the row is a `creata` one whose pickup expired: a changed price is a new
 * `requote` too (the operator is on a confirmation, not on a sheet with live prices).
 */
async function saveAndBuy(
  db: Db,
  draftRow: Shipment,
  v: ConfirmValues,
  insuranceGiven: boolean,
  ctx: PurchaseCtx,
  byUserId: string,
  deps: Deps,
): Promise<ShipmentResult> {
  let s = draftRow;
  const { client, settings, billing, notify } = ctx;
    const parcels = v.parcels ?? s.parcels;
    const insuranceCents = insuranceGiven ? v.insuranceCents : s.insuranceCents;
    const p = await shippingParties(db, s.jobId, s.direction, client, settings);
    if (isTerminal(p.job.status)) throw new UserError(JOB_CLOSED);
    // fresh: the operator saw a cached quote, the price and day that get paid are checked now
    const quote = await client.quote(buildQuoteBody({ direction: s.direction, customer: p.customer, lab: p.lab, parcels, insuranceCents }), { fresh: true });
    const service = quote.services.find((x) => x.serviceId === v.serviceId);
    if (!service && ctx.rebook) return abandonExpired(db, s, byUserId, deps);
    if (!service) throw new UserError("Il corriere scelto non è più disponibile per questa spedizione: scegline un altro.");
    const cost = service.priceTotalCents;
    const first = service.pickupDate ? { date: service.pickupDate, range: service.pickupRange ?? ("AM" as const) } : null;
    // rebooking needs a confirmed day from the fresh quote: without one the accepted day is unchecked
    if (ctx.rebook && !first) return abandonExpired(db, s, byUserId, deps);
    if (v.pickupDate && !first && !pickupStillValid({ date: v.pickupDate, range: v.pickupRange ?? "AM" }, null, deps.now())) {
      throw new UserError("La data di ritiro scelta è passata: scegline un'altra.");
    }
    const gone = !!v.pickupDate && !!first && !pickupStillValid({ date: v.pickupDate, range: v.pickupRange ?? "AM" }, first, deps.now());
    const repriced = v.expectedCostCents != null && v.expectedCostCents !== cost;
    if (first && (gone || (ctx.rebook && repriced))) {
      // never book a day that is gone: propose the first one available now (UX §8.6)
      const previous = ctx.rebook
        ? { pickupDate: s.pickupDate, pickupRange: s.pickupRange, costCents: s.costCents }
        : { pickupDate: v.pickupDate!, pickupRange: v.pickupRange ?? ("AM" as const), costCents: v.expectedCostCents ?? null };
      return requoteResult(db, s, previous, service, first, deps);
    }
    if (v.expectedCostCents != null && v.expectedCostCents !== cost) {
      throw new UserError(`Il prezzo è cambiato: ora ${formatEuro(cost)} (prima ${formatEuro(v.expectedCostCents)}).`);
    }
    const pickupDate = v.pickupDate ?? service.pickupDate;
    const pickupRange = v.pickupRange ?? service.pickupRange ?? "AM";
    if (!pickupDate) throw new UserError("Paccofacile non indica una data di ritiro per questo corriere: scegline un altro.");
    const credit = v.payLater ? null : (await client.credit()).creditCents;
    const { sender, recipient } = partyRoute(s.direction, p);
    const body = buildSaveBody({
      direction: s.direction,
      customer: p.customer,
      lab: p.lab,
      parcels,
      insuranceCents,
      shipmentId: s.id,
      serviceId: service.serviceId,
      pickupDate,
      pickupRange,
    });

    // marker committed before the call; the state is re-checked in the same transaction
    const now = deps.now();
    s = db.transaction((txn) => {
      const tx = txn as unknown as Db;
      const cur = load(tx, s.id);
      const expected = ctx.rebook
        ? cur.status === "creata" && cur.pfShipmentId === draftRow.pfShipmentId && !cur.buyStartedAt
        : cur.status === "bozza" && !cur.saveStartedAt && !cur.pfShipmentId;
      if (!expected) throw new UserError(SHIPMENT_BUSY);
      if (ctx.rebook) addSystemNote(tx, cur.jobId, byUserId, ctx.rebook.note, now);
      return update(tx, s.id, {
        status: "bozza",
        pfShipmentId: null,
        buyStartedAt: null,
        saveStartedAt: now,
        environment: client.environment,
        sender,
        recipient,
        parcels,
        insuranceCents,
        serviceId: service.serviceId,
        carrier: service.carrier,
        serviceName: service.name,
        pickupDate,
        pickupRange,
        printerRequired: service.printerRequired,
        quoteSnapshot: service.raw,
        costCents: cost,
        pricingMode: v.pricingMode,
        customerPriceCents: customerPrice(v.pricingMode, cost, v.customerPriceCents ?? null),
        lastError: null,
        updatedAt: now,
      });
    });

    let pfShipmentId: number;
    try {
      pfShipmentId = (await client.save(body)).pfShipmentId;
    } catch (e) {
      const at = deps.now();
      if (definitelyFailed(e)) {
        const message = errorText(e);
        update(db, s.id, { saveStartedAt: null, status: "bozza", lastError: message, updatedAt: at });
        addSystemNote(db, s.jobId, byUserId, `${subjectDone(s.direction, "non creato")} su Paccofacile: ${message}`, at);
        throw new UserError(message);
      }
      console.error(`[shipments] save senza esito per ${s.id}:`, logSafe(e));
      update(db, s.id, { status: "errore", lastError: SAVE_UNCERTAIN, updatedAt: at });
      addSystemNote(db, s.jobId, byUserId, `${NOTE_SUBJECT[s.direction]} da controllare: ${SAVE_UNCERTAIN}`, at);
      throw new UserError(SAVE_UNCERTAIN);
    }
    s = update(db, s.id, { pfShipmentId, status: "creata", updatedAt: deps.now() });

    if (credit !== null && credit < cost) {
      const message = `Credito insufficiente: hai ${formatEuro(credit)}, servono ${formatEuro(cost)}.`;
      s = update(db, s.id, { lastError: message });
      addSystemNote(db, s.jobId, byUserId, `${subjectDone(s.direction, "creato")} su Paccofacile, da pagare: ${s.carrier}, ${costText(s)}. ${message}`, deps.now());
      return { shipment: viewOf(db, s, deps), emailSent: false, creditCents: credit };
    }
    if (v.payLater) {
      addSystemNote(db, s.jobId, byUserId, `${subjectDone(s.direction, "creato")} su Paccofacile, da pagare: ${s.carrier}, ${costText(s)}`, deps.now());
      return { shipment: viewOf(db, s, deps), emailSent: false, creditCents: null };
    }
    return buyLocked(db, s, client, billing, byUserId, deps, notify, credit);
}

const slotInput = {
  pickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data di ritiro non valida"),
  pickupRange: z.enum(PICKUP_RANGES),
};

const payInput = z
  .object({
    shipmentId: idInput,
    notifyCustomer: z.boolean().optional(),
    /** The new pickup and price of a `requote` the operator accepted ("Paga 7,20 € e prenota"). */
    accept: z.object({ ...slotInput, costCents: z.number().int().min(0) }).strict().optional(),
    /** The cost the card shows on "Paga": another tab may have rebooked it at another price. */
    expectedCostCents: z.number({ error: "Aggiorna la pagina prima di pagare." }).int().min(0).nullable(),
  })
  .strict();
export type PayShipmentInput = z.input<typeof payInput>;

/**
 * "Paga" on a `creata` shipment: `buy` only (never `save`), after a credit check. When the pickup
 * day saved on Paccofacile is today or past, a fresh quote decides: still bookable → pay; gone →
 * `requote` with the first pickup and price available now, and nothing is paid until the operator
 * accepts them (`accept`). Never pays a pickup day that is gone.
 */
export async function payShipment(db: Db, raw: PayShipmentInput, byUserId: string, deps: Deps): Promise<ShipmentResult> {
  const v = payInput.parse(raw);
  return withLock(v.shipmentId, async () => {
    const s = recoverInterrupted(db, load(db, v.shipmentId), deps.now(), byUserId);
    // a stale tab may still offer "Paga" on a shipment that went back to draft: say why
    if (s.status === "bozza" && s.lastError) throw new UserError(`La spedizione è tornata in bozza, da richiedere di nuovo. ${s.lastError}`);
    if (s.status !== "creata" || !s.pfShipmentId) throw new UserError(statusError(s));
    if (v.expectedCostCents !== s.costCents) throw new UserError(PAY_CHANGED);
    const client = requireClient(db, deps);
    assertSameEnvironment(s, client);
    const settings = getSettings(db);
    const billing = billingFor(settings, client.environment);
    const notify = v.notifyCustomer ?? true;
    if (pickupNeedsCheck(s.pickupDate, deps.now())) {
      return rebookExpired(db, s, { client, settings, billing, accept: v.accept ?? null, notify, payLater: false }, byUserId, deps);
    }
    return payLocked(db, s, client, billing, byUserId, deps, notify, false);
  });
}

export const PAY_CHANGED = "La spedizione è stata modificata da un'altra parte: niente è stato pagato. Aggiorna la pagina e controlla prezzo e data.";
export const PICKUP_EXPIRED_BEFORE_BUY = "La data di ritiro è passata mentre prenotavo: niente è stato pagato. Premi di nuovo «Paga» per scegliere la nuova data.";

export const PICKUP_GONE_NO_SERVICE = "La data di ritiro è passata e il corriere scelto non è più disponibile: scegli di nuovo il corriere.";
export const REBOOK_FAILED = "La data di ritiro è passata e non ho pagato nulla.";

/**
 * A `creata` shipment whose pickup day is today or past (lock held). Re-quotes the same service:
 * - the saved pickup is still bookable → normal payment;
 * - the service is gone → back to `bozza` (nothing was paid) and an error asking for a new choice;
 * - otherwise → `requote` (no write) until `accept` matches the fresh first pickup and price; then
 *   the unpaid Paccofacile shipment is left behind (no cost: never bought) and a new one is saved
 *   with the new day and bought. This is the only case where a shipment saves a second time.
 * Until that new `save` starts the row stays `creata`: a day or price that moved again gives a new
 * `requote`, any other failure is recorded on the row and says that nothing was paid.
 */
async function rebookExpired(
  db: Db,
  s: Shipment,
  ctx: PurchaseCtx & { accept: { pickupDate: string; pickupRange: PickupRange; costCents: number } | null; payLater: boolean },
  byUserId: string,
  deps: Deps,
): Promise<ShipmentResult> {
  const stage = { stillValid: false };
  try {
    return await rebookQuoted(db, s, ctx, byUserId, deps, stage);
  } catch (e) {
    if (!(e instanceof UserError || e instanceof PaccofacileError)) throw e;
    // the day turned out to be still bookable: a failure in the plain payment is not about the date
    if (stage.stillValid) throw e;
    const cur = load(db, s.id);
    // after the new `save` started (or the service vanished) the failure is already recorded
    if (cur.status !== "creata" || cur.pfShipmentId !== s.pfShipmentId || cur.buyStartedAt) throw e;
    // `payLocked` records its own message (credit): keep it as it is
    if (cur.lastError && cur.lastError === errorText(e)) throw e;
    const message = `${REBOOK_FAILED} ${errorText(e)}`;
    update(db, s.id, { lastError: message, updatedAt: deps.now() });
    if (e instanceof ShipmentAddressError) throw new ShipmentAddressError(message, e.fields);
    throw new UserError(message);
  }
}

async function rebookQuoted(
  db: Db,
  s: Shipment,
  ctx: PurchaseCtx & { accept: { pickupDate: string; pickupRange: PickupRange; costCents: number } | null; payLater: boolean },
  byUserId: string,
  deps: Deps,
  stage: { stillValid: boolean },
): Promise<ShipmentResult> {
  const { client, settings, billing, accept, notify, payLater } = ctx;
  const p = await shippingParties(db, s.jobId, s.direction, client, settings);
  if (isTerminal(p.job.status)) throw new UserError(JOB_CLOSED);
  const quote = await client.quote(buildQuoteBody({ direction: s.direction, customer: p.customer, lab: p.lab, parcels: s.parcels, insuranceCents: s.insuranceCents }), { fresh: true });
  const service = quote.services.find((x) => x.serviceId === s.serviceId);
  const now = deps.now();
  const first = service?.pickupDate ? { date: service.pickupDate, range: service.pickupRange ?? ("AM" as const) } : null;
  if (service && s.pickupDate && pickupStillValid({ date: s.pickupDate, range: s.pickupRange ?? "AM" }, first, now)) {
    stage.stillValid = true;
    return payLocked(db, s, client, billing, byUserId, deps, notify, payLater);
  }
  if (!service || !first) return abandonExpired(db, s, byUserId, deps);
  const cost = service.priceTotalCents;
  if (!accept || accept.pickupDate !== first.date || accept.pickupRange !== first.range || accept.costCents !== cost) {
    return requoteResult(db, s, { pickupDate: s.pickupDate, pickupRange: s.pickupRange, costCents: s.costCents }, service, first, deps);
  }
  const note = `Data di ritiro passata: nuova richiesta a Paccofacile per ${longPickupDate(first.date)} ${PICKUP_RANGE_TEXT[first.range]}. ${unpaidLeftBehind(s.pfShipmentId)}`;
  return saveAndBuy(
    db,
    s,
    {
      shipmentId: s.id,
      serviceId: service.serviceId,
      pickupDate: first.date,
      pickupRange: first.range,
      pricingMode: s.pricingMode,
      customerPriceCents: s.pricingMode === "libero" ? s.customerPriceCents : null,
      parcels: s.parcels,
      insuranceCents: s.insuranceCents,
      expectedCostCents: cost,
      notifyCustomer: notify,
      payLater,
    },
    true,
    { client, settings, billing, notify, rebook: { note } },
    byUserId,
    deps,
  );
}

function requoteResult(
  db: Db,
  s: Shipment,
  previous: PickupProposal["previous"],
  service: QuoteService,
  first: { date: string; range: PickupRange },
  deps: Deps,
): ShipmentResult {
  return {
    shipment: viewOf(db, s, deps),
    emailSent: false,
    creditCents: null,
    requote: {
      previous,
      next: { serviceId: service.serviceId, carrier: service.carrier, pickupDate: first.date, pickupRange: first.range, costCents: service.priceTotalCents },
    },
  };
}

/** The expired pickup cannot be proposed again: back to `bozza`, with the reason on the row. */
function abandonExpired(db: Db, s: Shipment, byUserId: string, deps: Deps): never {
  const now = deps.now();
  resetToDraft(db, s, now);
  update(db, s.id, { lastError: PICKUP_GONE_NO_SERVICE });
  addSystemNote(db, s.jobId, byUserId, `${NOTE_SUBJECT[s.direction]} da rifare: data di ritiro passata e ${s.carrier ?? "il corriere"} non più disponibile. ${unpaidLeftBehind(s.pfShipmentId)}`, now);
  throw new UserError(PICKUP_GONE_NO_SERVICE);
}

const unpaidLeftBehind = (pfId: number | null) =>
  pfId ? `La spedizione Paccofacile n. ${pfId}, mai pagata, resta lì senza costi.` : "";

/** Back to an editable draft: the Paccofacile id and the markers are cleared (only for unpaid shipments). */
function resetToDraft(db: Db, s: Shipment, now: Date): Shipment {
  return update(db, s.id, { status: "bozza", pfShipmentId: null, saveStartedAt: null, buyStartedAt: null, lastError: null, updatedAt: now });
}

async function payLocked(
  db: Db,
  s: Shipment,
  client: PaccofacileClient,
  billing: Pick<BuyBody, "billing_type" | "billing_date">,
  byUserId: string,
  deps: Deps,
  notify: boolean,
  payLater: boolean,
): Promise<ShipmentResult> {
  if (isTerminal(loadJob(db, s.jobId).status)) throw new UserError(JOB_CLOSED);
  if (payLater) return { shipment: viewOf(db, s, deps), emailSent: false, creditCents: null };
  const credit = (await client.credit()).creditCents;
  const cost = s.costCents ?? 0;
  if (credit < cost) {
    const message = `Credito insufficiente: hai ${formatEuro(credit)}, servono ${formatEuro(cost)}.`;
    update(db, s.id, { lastError: message, updatedAt: deps.now() });
    throw new UserError(message);
  }
  return buyLocked(db, s, client, billing, byUserId, deps, notify, credit);
}

/** `buy` with its marker, then the purchase side effects and the first label attempt. Lock held. */
async function buyLocked(
  db: Db,
  saved: Shipment,
  client: PaccofacileClient,
  billing: Pick<BuyBody, "billing_type" | "billing_date">,
  byUserId: string,
  deps: Deps,
  notify: boolean,
  credit: number | null,
): Promise<ShipmentResult> {
  const now = deps.now();
  const s = db.transaction((txn) => {
    const tx = txn as unknown as Db;
    const cur = load(tx, saved.id);
    if (cur.status !== "creata" || !cur.pfShipmentId || cur.buyStartedAt) throw new UserError(SHIPMENT_BUSY);
    // the job may have been closed while `save` was running: never pay for a closed job
    if (isTerminal(loadJob(tx, cur.jobId).status)) throw new UserError(JOB_CLOSED);
    // the day may have passed (midnight in Rome) during `credit` / `save`: "Paga" will re-quote it
    if (cur.pickupDate && cur.pickupDate < romeDateKey(now)) throw new UserError(PICKUP_EXPIRED_BEFORE_BUY);
    return update(tx, saved.id, { buyStartedAt: now, lastError: null, updatedAt: now });
  });
  try {
    await client.buy({ shipments: [s.pfShipmentId!], ...billing, payment_method: "CREDIT" });
  } catch (e) {
    const at = deps.now();
    if (definitelyFailed(e)) {
      const message = `${BUY_FAILED} ${errorText(e)}`;
      update(db, s.id, { buyStartedAt: null, status: "creata", lastError: message, updatedAt: at });
      addSystemNote(db, s.jobId, byUserId, `${subjectDone(s.direction, "creato")} ma non ${s.direction === "ritiro" ? "pagato" : "pagata"}: ${errorText(e)}`, at);
      throw new UserError(message);
    }
    console.error(`[shipments] buy senza esito per ${s.id}:`, logSafe(e));
    update(db, s.id, { status: "errore", lastError: BUY_UNCERTAIN, updatedAt: at });
    addSystemNote(db, s.jobId, byUserId, `${NOTE_SUBJECT[s.direction]} da controllare: ${BUY_UNCERTAIN}`, at);
    throw new UserError(BUY_UNCERTAIN);
  }
  const at = deps.now();
  let paid = update(db, s.id, { status: "pagata", purchasedAt: at, labelAttempts: 0, labelNextAttemptAt: at, lastError: null, updatedAt: at });
  addSystemNote(db, s.jobId, byUserId, `${s.direction === "ritiro" ? "Ritiro prenotato" : "Spedizione al cliente prenotata"}: ${serviceText(paid)}, ${costText(paid)}`, at);

  if (paid.direction === "ritorno") createReturnEvent(db, paid, byUserId, deps);
  let emailSent = false;
  if (paid.direction === "ritiro" && notify) {
    emailSent = await sendShipmentEmail(db, paid, "ritiro_prenotato", deps, byUserId);
    if (emailSent) paid = update(db, paid.id, { customerNotifiedAt: deps.now() });
  }
  const label = await labelStep(db, paid.id, client, byUserId, deps);
  return { shipment: viewOf(db, label.shipment, deps), emailSent: emailSent || label.emailSent, creditCents: credit };
}

/**
 * Return purchase: an all-day `consegna` event on the pickup day for the job's (active) assignees,
 * or for the operator when nobody is assigned (UX §4.3). A failure never undoes the purchase.
 */
function createReturnEvent(db: Db, s: Shipment, byUserId: string, deps: Deps) {
  if (!s.pickupDate) return;
  try {
    const assignees = db
      .select({ id: jobAssignee.userId })
      .from(jobAssignee)
      .innerJoin(user, eq(user.id, jobAssignee.userId))
      .where(and(eq(jobAssignee.jobId, s.jobId), sql`coalesce(${user.banned}, 0) = 0`))
      .all()
      .map((a) => a.id);
    const range = s.pickupRange ? `, ${PICKUP_RANGE_LABELS[s.pickupRange]}` : "";
    createEvent(
      db,
      {
        title: `Corriere ${s.carrier ?? ""} in laboratorio${range}`.replace(/\s+/g, " "),
        kind: "consegna",
        allDay: true,
        date: s.pickupDate,
        workspace: null,
        jobId: s.jobId,
        assigneeIds: assignees.length ? assignees : [byUserId],
      },
      byUserId,
      deps,
    );
  } catch (e) {
    console.error(`[shipments] evento di ritiro non creato per ${s.id}:`, logSafe(e));
  }
}

// ---------------------------------------------------------------------------------------------
// Emails and WhatsApp
// ---------------------------------------------------------------------------------------------

/**
 * "Avvisa su WhatsApp": date and time slot of a booked pickup, or the departure and tracking of a
 * return ("in arrivo" until the carrier gives one). Null otherwise, or without a valid phone.
 */
export function shipmentWhatsAppUrl(db: Db, s: Shipment, baseUrl: string, now: Date): string | null {
  if (s.status !== "pagata" && s.status !== "etichetta_pronta") return null;
  if (s.direction === "ritiro" && displayStatus(s, now) === "in_transito") return null;
  const text = getSettings(db).shippingTemplates[s.direction === "ritiro" ? "ritiro_prenotato" : "in_viaggio"].whatsapp;
  const ctx = jobMessageContext(db, s.jobId, baseUrl);
  if (!text || !ctx) return null;
  const vars = { ...ctx.vars, ...shippingVars(s, ctx.vars.link) };
  return buildWhatsAppUrl(ctx.customer.phone, renderTemplate(text, { ...vars, tracking: vars.tracking || "in arrivo" }));
}

/** The view returned by a request, with its WhatsApp link. */
function viewOf(db: Db, s: Shipment, deps: Deps): ShipmentView {
  const now = deps.now();
  return toShipmentView(s, now, shipmentWhatsAppUrl(db, s, deps.baseUrl, now));
}

export const NO_SHIPMENT_EMAIL = "Per questa spedizione non c'è un'email da inviare ora.";
export const CUSTOMER_WITHOUT_EMAIL = "Il cliente non ha un'email.";

/**
 * "Invia etichetta al cliente" / "Invia di nuovo l'email": the email that fits the shipment now
 * (`customerEmailKind`), the label PDF attached only to the label one. A failed send is an error.
 */
export async function sendShipmentNotice(db: Db, raw: { shipmentId: string }, byUserId: string, deps: Deps): Promise<ShipmentResult> {
  const v = idOnly.parse(raw);
  return withLock(v.shipmentId, async () => {
    const s = load(db, v.shipmentId);
    const j = loadJob(db, s.jobId);
    if (j.status === "annullato") throw new UserError("La pratica è annullata.");
    const kind = toShipmentView(s, deps.now()).emailKind;
    if (!kind) throw new UserError(NO_SHIPMENT_EMAIL);
    if (!j.customer.email?.trim()) throw new UserError(CUSTOMER_WITHOUT_EMAIL);
    const docs = kind === "etichetta" ? labelAttachments(s, j.code) : undefined;
    if (docs && docs.length === 0) throw new UserError("Il file dell'etichetta non c'è più: scaricala da Paccofacile.");
    if (!(await sendShipmentEmail(db, s, kind, deps, byUserId, docs))) throw new UserError("Email non inviata. Riprova tra poco.");
    const at = deps.now();
    const row = update(db, s.id, kind === "etichetta" ? { customerLabelSentAt: at } : { customerNotifiedAt: at });
    addSystemNote(db, s.jobId, byUserId, `Email «${SHIPPING_TEMPLATE_LABELS[kind]}» inviata al cliente`, at);
    return { shipment: viewOf(db, row, deps), emailSent: true, creditCents: null };
  });
}

/** Shipping placeholders: never cost or margin. `{{link_tracking}}` falls back to the public page. */
export function shippingVars(s: Pick<Shipment, "carrier" | "pickupDate" | "pickupRange" | "trackingNumbers">, publicLink: string): Record<string, string> {
  return {
    corriere: s.carrier ?? "",
    data_ritiro: s.pickupDate ? longPickupDate(s.pickupDate) : "",
    fascia: s.pickupRange ? PICKUP_RANGE_TEXT[s.pickupRange] : "",
    tracking: s.trackingNumbers.join(", "),
    link_tracking: trackingUrl(s.carrier, s.trackingNumbers[0]) ?? publicLink,
  };
}

/**
 * Sends a shipping template to the customer (no email → false). A failed send is logged and leaves
 * a timeline note; it never fails the shipment step.
 */
async function sendShipmentEmail(
  db: Db,
  s: Shipment,
  key: ShippingTemplateKey,
  deps: Deps,
  actor: string,
  attachments?: { filename: string; content: Buffer }[],
): Promise<boolean> {
  const ctx = jobMessageContext(db, s.jobId, deps.baseUrl);
  const to = ctx?.customer.email?.trim();
  if (!ctx || !to) return false;
  const tpl = getSettings(db).shippingTemplates[key];
  const vars = { ...ctx.vars, ...shippingVars(s, ctx.vars.link) };
  try {
    await deps.mailer.send({ to, subject: renderTemplate(tpl.subject, vars), text: renderTemplate(tpl.body, vars), ...(attachments ? { attachments } : {}) });
    return true;
  } catch (e) {
    console.error(`[shipments] email "${key}" non inviata per ${ctx.job.code}:`, logSafe(e));
    addSystemNote(db, s.jobId, actor, `Email al cliente non inviata (${key === "etichetta" ? "etichetta" : key === "in_viaggio" ? "spedizione in viaggio" : "ritiro prenotato"}): riprova più tardi.`, deps.now());
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------------

/** Next attempt after `attempts` failed ones, or null once 24 h have passed since the purchase. */
export function nextLabelAttempt(attempts: number, purchasedAt: Date | null, now: Date): Date | null {
  if (purchasedAt && now.getTime() - purchasedAt.getTime() >= LABEL_GIVE_UP_MS) return null;
  const minutes = LABEL_BACKOFF_MINUTES[Math.min(Math.max(attempts, 1), LABEL_BACKOFF_MINUTES.length) - 1];
  return new Date(now.getTime() + minutes * 60_000);
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "documento";

/** Writes the PDFs under `${DATA_DIR}/uploads/<jobId>/spedizioni/`; paths stored relative to the uploads dir. */
function writeLabelFiles(s: Shipment, docs: { kind: string; format: string; content: Buffer }[]): LabelFile[] {
  const pdfs = docs.filter((d) => d.content.toString("latin1", 0, 5) === "%PDF-");
  if (pdfs.length === 0) return [];
  const rel = path.posix.join(s.jobId, "spedizioni");
  const dir = path.join(uploadsDir(), rel);
  mkdirSync(dir, { recursive: true });
  return pdfs.map((d, i) => {
    const name = `${s.id}-${i + 1}-${slug(d.kind)}.pdf`;
    writeFileSync(path.join(dir, name), d.content);
    return { kind: d.kind, path: path.posix.join(rel, name) };
  });
}

type LabelStepResult = { shipment: Shipment; emailSent: boolean };

/**
 * One label attempt (lock held). For `pagata`: `label` → PDFs saved → `detail` for the tracking →
 * `etichetta_pronta`. For `etichetta_pronta` without tracking: `detail` only. Not ready / failed:
 * backoff (never an error); after 24 h the automatic retries stop (status unchanged, UI notice).
 * Jobs cancelled (`annullato`): nothing downloaded or written.
 * Emails, once each: pickup with `printerRequired` → "Ecco l'etichetta" with the PDF
 * (`customerLabelSentAt`); return with its first tracking → "In viaggio" (`customerNotifiedAt`).
 */
async function labelStep(db: Db, id: string, client: PaccofacileClient, actor: string, deps: Deps): Promise<LabelStepResult> {
  let s = load(db, id);
  const j = loadJob(db, s.jobId);
  if (j.status === "annullato" || s.labelPurgedAt || !s.pfShipmentId) return { shipment: s, emailSent: false };
  const needLabel = s.status === "pagata";
  const needTracking = s.status === "etichetta_pronta" && s.trackingNumbers.length === 0;
  const labelEmailDue = s.direction === "ritiro" && s.printerRequired && !s.customerLabelSentAt && s.labelFiles.length > 0 && s.status === "etichetta_pronta";
  if (!needLabel && !needTracking && !labelEmailDue) return { shipment: s, emailSent: false };
  const now = deps.now();
  const attempts = s.labelAttempts + 1;

  const retryLater = () => {
    const next = nextLabelAttempt(attempts, s.purchasedAt, now);
    if (next === null && s.labelNextAttemptAt !== null && needLabel) {
      addSystemNote(db, s.jobId, actor, "Paccofacile non ha ancora preparato l'etichetta dopo 24 ore: aprila da Paccofacile.", now);
    }
    return update(db, s.id, { labelAttempts: attempts, labelNextAttemptAt: next, updatedAt: now });
  };

  // a shipment of the other environment (Prova / Reale): its id means nothing to this client
  if ((needLabel || needTracking) && s.environment !== client.environment) return { shipment: retryLater(), emailSent: false };
  let files: LabelFile[] | null = null;
  if (needLabel) {
    try {
      const res = await client.label(s.pfShipmentId);
      if (res.ready) files = writeLabelFiles(s, res.documents);
    } catch (e) {
      console.error(`[shipments] etichetta non disponibile per ${s.id}:`, logSafe(e));
    }
    if (!files || files.length === 0) return { shipment: retryLater(), emailSent: false };
  }

  let tracking = s.trackingNumbers;
  if (needLabel || needTracking) {
    try {
      const d = await client.detail(s.pfShipmentId);
      if (d.trackingNumbers.length) tracking = d.trackingNumbers;
    } catch (e) {
      console.error(`[shipments] dettaglio non disponibile per ${s.id}:`, logSafe(e));
    }
    const firstTracking = s.trackingNumbers.length === 0 && tracking.length > 0;
    // the job may have moved on during the calls (riconsegnato → consegnata, annullata): keep that
    const moved = load(db, s.id).status !== s.status;
    s = update(db, s.id, {
      ...(files ? { labelFiles: files, ...(moved ? {} : { status: "etichetta_pronta" as const }) } : {}),
      trackingNumbers: tracking,
      labelAttempts: attempts,
      labelNextAttemptAt: tracking.length ? null : nextLabelAttempt(attempts, s.purchasedAt, now),
      updatedAt: now,
    });
    if (files) addSystemNote(db, s.jobId, actor, `Etichetta pronta: ${NOTE_SUBJECT[s.direction].toLowerCase()} con ${s.carrier ?? "il corriere"}${tracking.length ? `, tracking ${tracking.join(", ")}` : ""}`, now);
    else if (firstTracking) addSystemNote(db, s.jobId, actor, `Tracking ${OF_SHIPMENT[s.direction]}: ${tracking.join(", ")}`, now);

    if (s.direction === "ritorno" && firstTracking && !s.customerNotifiedAt) {
      if (await sendShipmentEmail(db, s, "in_viaggio", deps, actor)) {
        s = update(db, s.id, { customerNotifiedAt: deps.now() });
        addSystemNote(db, s.jobId, actor, "Email «In viaggio» inviata al cliente", deps.now());
        return { shipment: s, emailSent: true };
      }
      return { shipment: s, emailSent: false };
    }
  }

  if (s.direction === "ritiro" && s.printerRequired && !s.customerLabelSentAt && s.labelFiles.length > 0) {
    const docs = labelAttachments(s, loadJob(db, s.jobId).code);
    if (docs.length && (await sendShipmentEmail(db, s, "etichetta", deps, actor, docs))) {
      s = update(db, s.id, { customerLabelSentAt: deps.now() });
      addSystemNote(db, s.jobId, actor, "Etichetta inviata al cliente via email", deps.now());
      return { shipment: s, emailSent: true };
    }
  }
  return { shipment: s, emailSent: false };
}

/** The stored label PDFs as email attachments (missing files are skipped). */
function labelAttachments(s: Shipment, code: string): { filename: string; content: Buffer }[] {
  const out: { filename: string; content: Buffer }[] = [];
  s.labelFiles.forEach((f, i) => {
    const abs = labelAbsPath(f);
    if (!abs) return;
    try {
      out.push({ filename: `etichetta-${code}${s.labelFiles.length > 1 ? `-${i + 1}` : ""}.pdf`, content: readFileSync(abs) });
    } catch {
      // file removed meanwhile: nothing to attach
    }
  });
  return out;
}

/** Absolute path of a stored label, or null when it would leave the uploads dir. */
export function labelAbsPath(f: LabelFile): string | null {
  const root = uploadsDir();
  const abs = path.resolve(/*turbopackIgnore: true*/ root, f.path);
  return abs.startsWith(root + path.sep) ? abs : null;
}

const refreshInput = z.object({ shipmentId: idInput }).strict();
export type RefreshLabelInput = z.input<typeof refreshInput>;

/** "Riprova ora" (and every opening of the card): one label / tracking attempt now. */
export async function refreshLabel(db: Db, raw: RefreshLabelInput, byUserId: string, deps: Deps): Promise<ShipmentResult> {
  const v = refreshInput.parse(raw);
  return withLock(v.shipmentId, async () => {
    const s = recoverInterrupted(db, load(db, v.shipmentId), deps.now(), byUserId);
    if (loadJob(db, s.jobId).status === "annullato") throw new UserError("La pratica è annullata: l'etichetta non si scarica più.");
    const client = requireClient(db, deps);
    const r = await labelStep(db, s.id, client, byUserId, deps);
    return { shipment: viewOf(db, r.shipment, deps), emailSent: r.emailSent, creditCents: null };
  });
}

/**
 * Worker: one attempt for a due shipment, unless a request on it is running (then it is left for
 * the next tick). Returns whether an attempt was made.
 */
export async function workerLabelAttempt(db: Db, id: string, client: PaccofacileClient, deps: Deps): Promise<boolean> {
  if (isShipmentBusy(id)) return false;
  await withLock(id, () => labelStep(db, id, client, SYSTEM_ACTOR, deps));
  return true;
}

// ---------------------------------------------------------------------------------------------
// Delivered / cancelled
// ---------------------------------------------------------------------------------------------

const idOnly = z.object({ shipmentId: idInput }).strict();

/** "Pacco arrivato" / "Segna come consegnata": only a paid shipment (UX §5.4). */
export async function markDelivered(db: Db, raw: { shipmentId: string }, byUserId: string, deps: Deps): Promise<ShipmentView> {
  const v = idOnly.parse(raw);
  return withLock(v.shipmentId, async () => {
    const s = load(db, v.shipmentId);
    if (s.status === "consegnata") throw new UserError("La spedizione è già consegnata.");
    if (!s.purchasedAt || s.status === "annullata") throw new UserError("Si può segnare come consegnata solo una spedizione pagata.");
    const now = deps.now();
    const row = update(db, s.id, { status: "consegnata", deliveredAt: now, labelNextAttemptAt: null, updatedAt: now });
    addSystemNote(db, s.jobId, byUserId, s.direction === "ritiro" ? "Ritiro consegnato: pacco arrivato in laboratorio" : "Spedizione al cliente consegnata", now);
    return viewOf(db, row, deps);
  });
}

/**
 * Cancels the shipment here (Paccofacile has no cancellation API). Before the purchase nothing was
 * charged; after it the refund is asked on Paccofacile (`refundOnPaccofacile`).
 */
export async function cancelShipment(
  db: Db,
  raw: { shipmentId: string },
  byUserId: string,
  deps: Deps,
): Promise<{ shipment: ShipmentView; refundOnPaccofacile: boolean }> {
  const v = idOnly.parse(raw);
  return withLock(v.shipmentId, async () => {
    const now = deps.now();
    // a `buy` interrupted by a restart (worker not passed yet) may have been charged: as `errore`
    // it counts as paid below, so the note asks for the refund on Paccofacile
    const s = recoverInterrupted(db, load(db, v.shipmentId), now, byUserId);
    if (s.status === "consegnata" || s.status === "annullata") throw new UserError("La spedizione è conclusa.");
    const row = update(db, s.id, { status: "annullata", labelNextAttemptAt: null, updatedAt: now });
    const paid = !!s.purchasedAt || (!!s.buyStartedAt && s.status === "errore");
    addSystemNote(
      db,
      s.jobId,
      byUserId,
      paid ? `${subjectDone(s.direction, "annullato")} qui: per il rimborso chiedi l'annullamento su Paccofacile` : subjectDone(s.direction, "annullato"),
      now,
    );
    return { shipment: viewOf(db, row, deps), refundOnPaccofacile: paid };
  });
}

const resolveInput = z.object({ shipmentId: idInput, outcome: z.enum(["non_creata", "non_pagata", "pagata"]) }).strict();
export type ResolveShipmentErrorInput = z.input<typeof resolveInput>;

/** Past participle for the notes, agreeing with the subject ("pagato" / "pagata"). */
const done = (d: ShipmentDirection, participle: string) => (d === "ritiro" ? participle : participle.replace(/o$/, "a"));

/**
 * Way out of `errore` after the operator checked the shipment on Paccofacile (never automatic):
 * - "non_creata" (no Paccofacile id): back to `bozza`, the request can be sent again;
 * - "non_pagata" (with an id): `creata`, so "Paga" buys it (no second save);
 * - "pagata" (with an id): `pagata`, purchase recorded and the label fetched (worker and now).
 * "Annulla qui" is `cancelShipment`. Each choice writes a timeline note.
 */
export async function resolveShipmentError(db: Db, raw: ResolveShipmentErrorInput, byUserId: string, deps: Deps): Promise<ShipmentResult> {
  const v = resolveInput.parse(raw);
  const outcome: ErrorResolution = v.outcome;
  return withLock(v.shipmentId, async () => {
    const s = load(db, v.shipmentId);
    if (s.status !== "errore") throw new UserError("La spedizione non è più da controllare: aggiorna la pagina.");
    if (!errorResolutions(s).includes(outcome)) {
      throw new UserError(
        outcome === "non_creata"
          ? "Questa spedizione ha già un numero Paccofacile: indica se risulta pagata o no."
          : "Questa spedizione non ha un numero Paccofacile: non può risultare creata o pagata qui.",
      );
    }
    const now = deps.now();
    const d = s.direction;
    const subject = NOTE_SUBJECT[d];
    if (outcome === "non_creata") {
      const row = update(db, s.id, { status: "bozza", saveStartedAt: null, buyStartedAt: null, lastError: null, updatedAt: now });
      addSystemNote(db, s.jobId, byUserId, `Verificato su Paccofacile: ${subject.toLowerCase()} non ${done(d, "creato")}. Torna in bozza: si può richiedere di nuovo.`, now);
      return { shipment: viewOf(db, row, deps), emailSent: false, creditCents: null };
    }
    if (outcome === "non_pagata") {
      const row = update(db, s.id, { status: "creata", buyStartedAt: null, lastError: null, updatedAt: now });
      addSystemNote(db, s.jobId, byUserId, `Verificato su Paccofacile: ${subject.toLowerCase()} ${done(d, "creato")} ma non ${done(d, "pagato")}. Da pagare.`, now);
      return { shipment: viewOf(db, row, deps), emailSent: false, creditCents: null };
    }
    let row = update(db, s.id, {
      status: "pagata",
      purchasedAt: s.buyStartedAt ?? now,
      labelAttempts: 0,
      labelNextAttemptAt: now,
      lastError: null,
      updatedAt: now,
    });
    addSystemNote(db, s.jobId, byUserId, `Verificato su Paccofacile: ${subject.toLowerCase()} ${done(d, "pagato")}. Recupero l'etichetta.`, now);
    if (row.direction === "ritorno") createReturnEvent(db, row, byUserId, deps);
    let emailSent = false;
    const client = deps.shipping(db);
    if (client && client.environment === row.environment) {
      try {
        const r = await labelStep(db, row.id, client, byUserId, deps);
        row = r.shipment;
        emailSent = r.emailSent;
      } catch (e) {
        console.error(`[shipments] etichetta non scaricata dopo la verifica per ${row.id}:`, logSafe(e));
      }
    }
    return { shipment: viewOf(db, row, deps), emailSent, creditCents: null };
  });
}

// ---------------------------------------------------------------------------------------------
// Errors for server actions
// ---------------------------------------------------------------------------------------------

export type ShipmentFailure = { error: string; fieldErrors?: ShipmentFieldErrors };

/**
 * Message for the UI: Paccofacile errors in Italian (`paccofacileUserMessage`), address problems
 * with their inline field errors, user errors verbatim, anything else generic (and logged).
 */
export function shipmentFailure(e: unknown, context: string): ShipmentFailure {
  if (e instanceof ShipmentAddressError) return { error: e.message, fieldErrors: e.fields };
  if (e instanceof PaccofacileError) {
    console.error(`[${context}] Paccofacile ${e.kind}`);
    return { error: paccofacileUserMessage(e) };
  }
  return { error: userMessage(e, context) };
}
