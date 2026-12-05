/** "Paga e prenota", "Salva e paga dopo" and "Paga": the idempotent `save` → `buy`, and the rebooking of an expired pickup. */
import { and, eq, sql } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { jobAssignee, user } from "@/db/schema";
import { pickupNeedsCheck, pickupStillValid, RANGE_IN_SENTENCE } from "@/domain/pickup-dates";
import { romeDateKey } from "@/domain/rome-time";
import { buildQuoteBody, buildSaveBody, customerPrice, partiesFor, PICKUP_RANGE_LABELS, PICKUP_RANGES, PRICING_MODES, type PickupRange, type ShippingEnvironment } from "@/domain/shipping";
import { SHIPPING_ENVIRONMENTS } from "@/domain/shipping-types";
import { isTerminal } from "@/domain/status";
import { formatEuro } from "@/lib/format";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { createEvent } from "@/server/events";
import { JOB_CLOSED } from "@/server/job-edit";
import { PaccofacileError } from "@/server/paccofacile/errors";
import type { BuyBody, PaccofacileClient, QuoteService } from "@/server/paccofacile/types";
import { getSettings, type Settings } from "@/server/settings";
import {
  addSystemNote,
  assertSameOrigin,
  BILLING_MISSING,
  BUY_FAILED,
  BUY_UNCERTAIN,
  costText,
  definitelyFailed,
  done,
  environmentChanged,
  errorText,
  load,
  loadJob,
  logSafe,
  longPickupDate,
  NOTE_SUBJECT,
  recoverInterrupted,
  requireClient,
  SAVE_UNCERTAIN,
  serviceText,
  SHIPMENT_BUSY,
  ShipmentAddressError,
  statusError,
  subjectDone,
  update,
  withLock,
  type Shipment,
} from "./core";
import { idInput, insuranceInput, MAX_PRICE_CENTS, parcelsInput } from "./inputs";
import { labelStep } from "./labels";
import { sendShipmentEmail } from "./messages";
import { shippingParties } from "./quotes";
import { viewOf, type PickupProposal, type ShipmentResult } from "./view";

const creditShort = (credit: number, cost: number) => `Credito insufficiente: hai ${formatEuro(credit)}, servono ${formatEuro(cost)}.`;

/** First pickup a quoted service offers (the slot defaults to the morning), or null. */
const firstPickup = (service: QuoteService | undefined): { date: string; range: PickupRange } | null =>
  service?.pickupDate ? { date: service.pickupDate, range: service.pickupRange ?? "AM" } : null;

/** `buy` billing from the settings; mandatory in live (no silent default on money), sandbox falls back to ricevuta/mensile. */
function billingFor(settings: Settings, environment: ShippingEnvironment): Pick<BuyBody, "billing_type" | "billing_date"> {
  const b = settings.shipping.billing;
  if (environment === "live" && (!b.type || !b.date)) throw new UserError(BILLING_MISSING);
  return { billing_type: b.type ?? 1, billing_date: String(b.date ?? 1) as "1" | "2" };
}

// ---------------------------------------------------------------------------------------------
// Confirm (save + buy) and pay (buy only)
// ---------------------------------------------------------------------------------------------

const confirmInput = z
  .object({
    shipmentId: idInput,
    /** Prova or Reale as quoted on the sheet: the setting may have changed while it was open. */
    environment: z.enum(SHIPPING_ENVIRONMENTS, { error: "Aggiorna la pagina prima di pagare." }),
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
    if (v.environment !== client.environment) throw new UserError(environmentChanged(v.environment, client.environment));
    const billing = billingFor(settings, client.environment);
    const notify = v.notifyCustomer ?? true;

    if (s.status === "creata") {
      // already saved: only the customer price may change, then pay (never a second save)
      assertSameOrigin(s, client);
      assertSameSaved(s, v, raw.insuranceCents !== undefined, pickupNeedsCheck(s.pickupDate, deps.now()));
      const cost = s.costCents ?? 0;
      const priced = update(db, s.id, { pricingMode: v.pricingMode, customerPriceCents: customerPrice(v.pricingMode, cost, v.customerPriceCents ?? null), updatedAt: deps.now() });
      if (pickupNeedsCheck(priced.pickupDate, deps.now())) {
        const accept = v.pickupDate && v.expectedCostCents != null ? { pickupDate: v.pickupDate, pickupRange: v.pickupRange ?? "AM", costCents: v.expectedCostCents } : null;
        return rebookExpired(db, priced, { client, settings, billing, accept, shownCostCents: v.expectedCostCents ?? null, notify, payLater: v.payLater === true }, byUserId, deps);
      }
      return payLocked(db, priced, client, billing, byUserId, deps, notify, v.payLater === true);
    }
    return saveAndBuy(db, s, v, raw.insuranceCents !== undefined, { client, settings, billing, notify }, byUserId, deps);
  });
}

type ConfirmValues = z.output<typeof confirmInput>;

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
  const first = firstPickup(service);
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
  const { sender, recipient } = partiesFor(s.direction, p.customer, p.lab);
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
      pfAccount: client.accountNumber,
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
    const message = creditShort(credit, cost);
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
    assertSameOrigin(s, client);
    const settings = getSettings(db);
    const billing = billingFor(settings, client.environment);
    const notify = v.notifyCustomer ?? true;
    if (pickupNeedsCheck(s.pickupDate, deps.now())) {
      const shownCostCents = v.accept?.costCents ?? v.expectedCostCents;
      return rebookExpired(db, s, { client, settings, billing, accept: v.accept ?? null, shownCostCents, notify, payLater: false }, byUserId, deps);
    }
    return payLocked(db, s, client, billing, byUserId, deps, notify, false);
  });
}

export const PAY_CHANGED = "La spedizione è stata modificata da un'altra parte: niente è stato pagato. Aggiorna la pagina e controlla prezzo e data.";
export const PICKUP_EXPIRED_BEFORE_BUY = "La data di ritiro è passata mentre prenotavo: niente è stato pagato. Premi di nuovo «Paga» per scegliere la nuova data.";

export const PICKUP_GONE_NO_SERVICE = "La data di ritiro è passata e il corriere scelto non è più disponibile: scegli di nuovo il corriere.";
export const REBOOK_FAILED = "La data di ritiro è passata e non ho pagato nulla.";

type RebookCtx = PurchaseCtx & {
  accept: { pickupDate: string; pickupRange: PickupRange; costCents: number } | null;
  /** The amount written on the button the operator pressed. */
  shownCostCents: number | null;
  payLater: boolean;
};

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
  ctx: RebookCtx,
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
  ctx: RebookCtx,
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
  const first = firstPickup(service);
  if (service && s.pickupDate && pickupStillValid({ date: s.pickupDate, range: s.pickupRange ?? "AM" }, first, now)) {
    stage.stillValid = true;
    // the saved day still holds: pay only the saved price, and only if it is the one on the button
    if (ctx.shownCostCents != null && ctx.shownCostCents !== s.costCents) throw new UserError(PAY_CHANGED);
    return payLocked(db, s, client, billing, byUserId, deps, notify, payLater);
  }
  if (!service || !first) return abandonExpired(db, s, byUserId, deps);
  const cost = service.priceTotalCents;
  if (!accept || accept.pickupDate !== first.date || accept.pickupRange !== first.range || accept.costCents !== cost) {
    return requoteResult(db, s, { pickupDate: s.pickupDate, pickupRange: s.pickupRange, costCents: s.costCents }, service, first, deps);
  }
  const note = `Data di ritiro passata: nuova richiesta a Paccofacile per ${longPickupDate(first.date)} ${RANGE_IN_SENTENCE[first.range]}. ${unpaidLeftBehind(s.pfShipmentId)}`;
  return saveAndBuy(
    db,
    s,
    {
      shipmentId: s.id,
      environment: client.environment,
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
    const message = creditShort(credit, cost);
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
      addSystemNote(db, s.jobId, byUserId, `${subjectDone(s.direction, "creato")} ma non ${done(s.direction, "pagato")}: ${errorText(e)}`, at);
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
export function createReturnEvent(db: Db, s: Shipment, byUserId: string, deps: Deps) {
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
