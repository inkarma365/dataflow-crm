/**
 * Shared by the shipment modules: the row type, the Italian messages, the per-shipment lock, the
 * row and job helpers, the texts of the timeline notes and the recovery of interrupted calls.
 */
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, job, note, shipment } from "@/db/schema";
import type { FieldErrors } from "@/domain/address";
import { romeToUtc } from "@/domain/rome-time";
import { PICKUP_RANGE_LABELS, type ShipmentDirection, type ShippingEnvironment } from "@/domain/shipping";
import { formatEuro } from "@/lib/format";
import type { Deps } from "@/server/deps";
import { UserError, userMessage } from "@/server/errors";
import { PaccofacileError, paccofacileUserMessage } from "@/server/paccofacile/errors";
import type { PaccofacileClient } from "@/server/paccofacile/types";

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
export async function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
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
// Helpers
// ---------------------------------------------------------------------------------------------

export function load(db: Db, id: string): Shipment {
  const row = db.select().from(shipment).where(eq(shipment.id, id)).get();
  if (!row) throw new UserError(SHIPMENT_NOT_FOUND);
  return row;
}

export function update(db: Db, id: string, set: Partial<typeof shipment.$inferInsert>): Shipment {
  return db.update(shipment).set(set).where(eq(shipment.id, id)).returning().get()!;
}

export function addSystemNote(db: Db, jobId: string, actor: string, body: string, now: Date) {
  db.insert(note).values({ id: crypto.randomUUID(), jobId, authorId: actor, body, createdAt: now }).run();
}

export function requireClient(db: Db, deps: Deps): PaccofacileClient {
  const client = deps.shipping(db);
  if (!client) throw new UserError(SHIPPING_NOT_CONFIGURED);
  return client;
}

const ENV_LABEL: Record<ShippingEnvironment, string> = { sandbox: "Prova", live: "Reale" };

/** The environment on the sheet (or card) is no longer the current one: nothing is saved or paid. */
export const environmentChanged = (shown: ShippingEnvironment, now: ShippingEnvironment) =>
  `Le spedizioni sono passate da ${ENV_LABEL[shown]} a ${ENV_LABEL[now]} mentre la scheda era aperta: niente è stato pagato. Controlla di nuovo prezzo e corriere.`;

export const OTHER_ACCOUNT = "Questa spedizione è stata creata con un altro account Paccofacile: annullala e creane una nuova.";

const otherAccount = (s: Shipment, client: PaccofacileClient) => s.pfAccount !== null && s.pfAccount !== client.accountNumber;

/** The client that saved the shipment (Prova / Reale and account): its Paccofacile id means nothing to another one. */
export function sameOrigin(s: Shipment, client: PaccofacileClient): boolean {
  return s.environment === client.environment && !otherAccount(s, client);
}

export function assertSameOrigin(s: Shipment, client: PaccofacileClient) {
  if (s.environment !== client.environment) {
    throw new UserError(
      `Questa spedizione è stata creata in ${ENV_LABEL[s.environment]}, ora le spedizioni sono in ${ENV_LABEL[client.environment]}: annullala e creane una nuova.`,
    );
  }
  if (otherAccount(s, client)) throw new UserError(OTHER_ACCOUNT);
}

export type JobRow = { id: string; code: string; status: typeof job.$inferSelect.status };

export function loadJob(db: Db, jobId: string): JobRow & { customer: typeof customer.$inferSelect } {
  const row = db
    .select({ id: job.id, code: job.code, status: job.status, customer })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, jobId))
    .get();
  if (!row) throw new UserError("Pratica non trovata");
  return row;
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

/** Paccofacile answered with a definite refusal: nothing was created or charged. */
export function definitelyFailed(e: unknown): e is PaccofacileError {
  return e instanceof PaccofacileError && (e.kind === "validazione" || e.kind === "credenziali" || e.kind === "credito");
}

export function errorText(e: unknown): string {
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

/** "Ritiro" / "Spedizione al cliente" at the start of a timeline note. */
export const NOTE_SUBJECT: Record<ShipmentDirection, string> = { ritiro: "Ritiro", ritorno: "Spedizione al cliente" };

/** Past participle for the notes, agreeing with the subject ("pagato" / "pagata"). */
export const done = (d: ShipmentDirection, participle: string) => (d === "ritiro" ? participle : participle.replace(/o$/, "a"));

/** Subject + participle agreeing with it: "Ritiro annullato" / "Spedizione al cliente annullata". */
export function subjectDone(d: ShipmentDirection, participle: string): string {
  return `${NOTE_SUBJECT[d]} ${done(d, participle)}`;
}

export const OF_SHIPMENT: Record<ShipmentDirection, string> = { ritiro: "del ritiro", ritorno: "della spedizione al cliente" };

export function costText(s: Shipment): string {
  const cost = s.costCents === null ? "costo sconosciuto" : `costo ${formatEuro(s.costCents)}`;
  const customerText = s.customerPriceCents === 0 ? "al cliente gratis" : `al cliente ${formatEuro(s.customerPriceCents)}`;
  return `${cost}, ${customerText}`;
}

/** "GLS, 09/12 mattina". */
export function serviceText(s: Shipment): string {
  const when = s.pickupDate ? `, ${dayMonth(s.pickupDate)}${s.pickupRange ? ` ${PICKUP_RANGE_LABELS[s.pickupRange]}` : ""}` : "";
  return `${s.carrier ?? "corriere"}${when}`;
}

export function statusError(s: Shipment): string {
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
export function recoverInterrupted(db: Db, s: Shipment, now: Date, actor: string): Shipment {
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
