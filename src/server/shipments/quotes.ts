/** Validation of the two parties for a courier, and the quotes (intake preview and job). */
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { emptyAddressParts, validateForShipping, type AddressParts, type FieldErrors, type ShipmentParty } from "@/domain/address";
import { buildQuoteBody, rankServices, type RankedService, type ShipmentDirection, type ShippingEnvironment } from "@/domain/shipping";
import { isTerminal } from "@/domain/status";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { JOB_CLOSED } from "@/server/job-edit";
import type { PaccofacileClient, QuoteService } from "@/server/paccofacile/types";
import { getSettings, type Settings } from "@/server/settings";
import { customerParty } from "@/server/shipment-draft";
import { LAB_INCOMPLETE, loadJob, requireClient, ShipmentAddressError, type JobRow, type ShipmentFieldErrors } from "./core";
import { directionInput, idInput, insuranceInput, parcelsInput } from "./inputs";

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

// ---------------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------------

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
export async function shippingParties(db: Db, jobId: string, direction: ShipmentDirection, client: PaccofacileClient, settings: Settings): Promise<Parties & { job: JobRow }> {
  const j = loadJob(db, jobId);
  const customerP = customerParty(j.customer);
  const lab = settings.shipping.lab;
  assertParties(customerP, lab, direction);
  return { customer: await checkLocality(client, customerP), lab, job: j };
}

export const partyRoute = (direction: ShipmentDirection, p: Parties) => {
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
