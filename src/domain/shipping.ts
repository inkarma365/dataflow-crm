/**
 * Pure shipping domain: statuses (stored and derived), next action, parcels from the job's devices,
 * Paccofacile request bodies, customer price and margin, ranking of the quoted services.
 */
import type { AddressParts, ShipmentParty } from "./address";
import { shippingPhone } from "./address";
import { DEVICE_TYPES } from "./catalog";
import type { ShippingTemplateKey } from "./defaults";
import { romeDateKey } from "./rome-time";
import type {
  Parcel,
  ParcelPreset,
  PickupRange,
  PricingMode,
  ShipmentDirection,
  ShipmentStatus,
} from "./shipping-types";
import type { PfAddress, PfLocality, PfParcel, QuoteBody, QuoteService, SaveBody } from "@/server/paccofacile/types";

export * from "./shipping-types";

/** Stored statuses plus the derived "in_transito" (never stored, see `displayStatus`). */
export type DisplayStatus = ShipmentStatus | "in_transito";

export type StatusTone = "slate" | "amber" | "sky" | "teal" | "indigo" | "emerald" | "rose" | "muted";

/** Operator labels and pill tints (UX §5.3). Indigo for "In viaggio": blue is the RD workspace. */
export const SHIPMENT_STATUSES: Record<DisplayStatus, { label: string; tone: StatusTone }> = {
  bozza: { label: "Bozza", tone: "slate" },
  creata: { label: "Da pagare", tone: "amber" },
  pagata: { label: "Etichetta in preparazione", tone: "sky" },
  etichetta_pronta: { label: "Pronta per il ritiro", tone: "teal" },
  in_transito: { label: "In viaggio", tone: "indigo" },
  consegnata: { label: "Consegnata", tone: "emerald" },
  errore: { label: "Da controllare", tone: "rose" },
  annullata: { label: "Annullata", tone: "muted" },
};

export const DIRECTION_LABELS: Record<ShipmentDirection, string> = {
  ritiro: "Ritiro dal cliente",
  ritorno: "Spedizione al cliente",
};

export const PICKUP_RANGE_LABELS: Record<PickupRange, string> = { AM: "mattina", PM: "pomeriggio" };

type StatusInput = { status: ShipmentStatus; pickupDate: string | null; trackingNumbers: string[] };

/**
 * "In viaggio" is derived: label ready, pickup day already past in Europe/Rome (the courier may still
 * come later today) and at least one tracking number.
 */
export function displayStatus(s: StatusInput, now: Date): DisplayStatus {
  if (s.status === "etichetta_pronta" && s.pickupDate && s.pickupDate < romeDateKey(now) && s.trackingNumbers.length > 0) {
    return "in_transito";
  }
  return s.status;
}

/**
 * The customer email that makes sense for a shipment now (the card's "Invia etichetta al cliente" /
 * "Invia di nuovo l'email"), or null. The label goes out only when the customer has to print it.
 */
export function customerEmailKind(
  s: StatusInput & { direction: ShipmentDirection; printerRequired: boolean; hasLabel: boolean },
  now: Date,
): ShippingTemplateKey | null {
  if (s.status !== "pagata" && s.status !== "etichetta_pronta") return null;
  if (s.direction === "ritorno") return s.trackingNumbers.length > 0 ? "in_viaggio" : null;
  // picked up already: nothing left to announce
  if (displayStatus(s, now) === "in_transito") return null;
  return s.status === "etichetta_pronta" && s.printerRequired && s.hasLabel ? "etichetta" : "ritiro_prenotato";
}

export type NextActionKey = "completa" | "paga" | "riprova" | "stampa" | "invia_etichetta" | "traccia" | "dettagli";

const euroFmt = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", useGrouping: "always" });

/** Primary action of a shipment card (UX §5.3), or null when there is nothing left to do. */
export function nextAction(
  s: StatusInput & { direction: ShipmentDirection; costCents: number | null },
  now: Date,
): { key: NextActionKey; label: string } | null {
  switch (displayStatus(s, now)) {
    case "bozza":
      return { key: "completa", label: "Completa la richiesta" };
    case "creata":
      return { key: "paga", label: s.costCents !== null ? `Paga ${euroFmt.format(s.costCents / 100)}` : "Paga" };
    case "pagata":
      return { key: "riprova", label: "Riprova ora" };
    case "etichetta_pronta":
      return s.direction === "ritorno" ? { key: "stampa", label: "Stampa etichetta" } : { key: "invia_etichetta", label: "Invia etichetta al cliente" };
    case "in_transito":
      return { key: "traccia", label: "Traccia" };
    case "errore":
      return { key: "dettagli", label: "Vedi dettagli" };
    case "consegnata":
    case "annullata":
      return null;
  }
}

// ---------------------------------------------------------------------------
// Parcels
// ---------------------------------------------------------------------------

const FALLBACK_PRESET: ParcelPreset = {
  preset: "pacco_piccolo",
  parcel: { type: "pacco", weightGrams: 1000, lengthCm: 30, heightCm: 20, depthCm: 15 },
  perDiskGrams: null,
};

const ENVELOPE_RANK = { LETTERA: 0, PICCOLA: 1, MEDIA: 2 } as const;

/** Bigger parcel first: any box beats an envelope; boxes by weight then volume; envelopes by size. */
function parcelRank(p: Parcel): number {
  if (p.type === "busta") return ENVELOPE_RANK[p.size];
  return 1_000 + p.weightGrams * 1_000_000 + p.lengthCm * p.heightCm * p.depthCm;
}

const MULTI_DISK = new Set(Object.values(DEVICE_TYPES).flatMap((list) => list.filter((t) => t.multiDisk).map((t) => t.key)));

/**
 * The single parcel of a job (more parcels only from the editor): the biggest preset among the
 * devices' types; for a multi-disk type (NAS, RAID, server) the preset weight grows by
 * `perDiskGrams` for each disk of that type in the job (each disk is a device row).
 * Unknown types fall back to "altro", then to a small 1 kg box.
 */
export function parcelsForJob(devices: { type: string }[], presets: Record<string, ParcelPreset>): Parcel[] {
  const counts = new Map<string, number>();
  for (const d of devices) counts.set(d.type, (counts.get(d.type) ?? 0) + 1);
  if (counts.size === 0) counts.set("altro", 1);
  let best: Parcel | null = null;
  for (const [type, count] of counts) {
    const preset = (Object.hasOwn(presets, type) ? presets[type] : undefined) ?? presets.altro ?? FALLBACK_PRESET;
    let parcel: Parcel = preset.parcel;
    if (parcel.type === "pacco" && MULTI_DISK.has(type) && preset.perDiskGrams) {
      parcel = { ...parcel, weightGrams: parcel.weightGrams + preset.perDiskGrams * count };
    }
    if (!best || parcelRank(parcel) > parcelRank(best)) best = parcel;
  }
  return [{ ...best! }];
}

// ---------------------------------------------------------------------------
// Paccofacile bodies
// ---------------------------------------------------------------------------

/** ritiro: the customer sends to the lab; ritorno: the lab sends to the customer. */
export function partiesFor<T>(direction: ShipmentDirection, customer: T, lab: T): { sender: T; recipient: T } {
  return direction === "ritiro" ? { sender: customer, recipient: lab } : { sender: lab, recipient: customer };
}

/** Locality block; without a province code Paccofacile wants the country ISO code. */
function toLocality(a: AddressParts): PfLocality {
  const country = (a.country || "IT").toUpperCase();
  return {
    iso_code: country,
    postal_code: a.postalCode.trim(),
    city: a.city.trim(),
    StateOrProvinceCode: a.province.trim().toUpperCase() || country,
  };
}

/** Full address block for `save`. Intercom and courier notes go into `note`. */
function toAddress(p: ShipmentParty): PfAddress {
  const number = p.number?.trim();
  const km = p.kmNumber?.trim();
  return {
    ...toLocality(p),
    header_name: p.name.trim(),
    address: p.street.trim(),
    ...(number ? { building_number: number } : km ? { km_number: km } : {}),
    phone: shippingPhone(p.phone),
    email: p.email?.trim() ?? "",
    note: [p.intercom?.trim() && `Citofono: ${p.intercom.trim()}`, p.notes?.trim()].filter(Boolean).join(". "),
  };
}

/**
 * Insurance per parcel, in cents, summing exactly to `totalCents` (Paccofacile wants the total equal
 * to the sum of the parcels). Whole euros are spread evenly, the leftover cents go to the first
 * parcel, so most amounts stay whole and their sum is exact also as JSON numbers.
 * Verified live on 2026-12-04 in `quote`: decimal amounts (150.5) and a parcel insured for 0 are
 * accepted. TODO(task0): verificare lo stesso in `save`.
 */
export function splitInsurance(totalCents: number, parcels: number): number[] {
  if (parcels <= 0) return [];
  const euros = Math.floor(totalCents / 100);
  const rest = totalCents - euros * 100;
  const base = Math.floor(euros / parcels);
  const extra = euros % parcels;
  return Array.from({ length: parcels }, (_, i) => (base + (i < extra ? 1 : 0)) * 100 + (i === 0 ? rest : 0));
}

const money = (cents: number) => ({ amount: cents / 100, currency: "EUR" as const });

/** Parcel → Paccofacile: kg (min 1), dim1 = length, dim2 = height, dim3 = depth (cm, min 2). */
function toPfParcel(p: Parcel, insuranceCents: number | null): PfParcel {
  const assurance = insuranceCents !== null ? { accessory_assurance_amount: money(insuranceCents) } : {};
  if (p.type === "busta") return { shipment_type: 5, default_size: p.size, ...assurance };
  return {
    shipment_type: 1,
    weight: Math.max(1, p.weightGrams / 1000),
    dim1: Math.max(2, p.lengthCm),
    dim2: Math.max(2, p.heightCm),
    dim3: Math.max(2, p.depthCm),
    ...assurance,
  };
}

function shipmentService(parcels: Parcel[], insuranceCents: number | null): QuoteBody["shipment_service"] {
  const insured = insuranceCents !== null && insuranceCents > 0;
  const split = insured ? splitInsurance(insuranceCents, parcels.length) : [];
  return {
    parcels: parcels.map((p, i) => toPfParcel(p, insured ? split[i] : null)),
    accessories: insured ? [{ service_id: 7, amount_total: money(insuranceCents) }] : [],
    package_content_type: "GOODS",
  };
}

export type ShipmentBodyInput<A extends AddressParts = AddressParts> = {
  direction: ShipmentDirection;
  customer: A;
  lab: A;
  parcels: Parcel[];
  /** Insured value (total); null or 0 = no insurance. */
  insuranceCents: number | null;
};

/** `quote` body: localities and parcels only, no personal data (safe before the job exists). */
export function buildQuoteBody(input: ShipmentBodyInput): QuoteBody {
  const { sender, recipient } = partiesFor(input.direction, input.customer, input.lab);
  return {
    shipment_service: shipmentService(input.parcels, input.insuranceCents),
    pickup: toLocality(sender),
    destination: toLocality(recipient),
  };
}

/** `save` body: same parcels and accessories as the quote, full addresses, our shipment id as reference. */
export function buildSaveBody(
  input: ShipmentBodyInput<ShipmentParty> & {
    shipmentId: string;
    serviceId: number;
    pickupDate: string;
    pickupRange: PickupRange;
    /** Printed on the label: delivery notes. */
    note?: string;
    content?: string;
  },
): SaveBody {
  const { sender, recipient } = partiesFor(input.direction, input.customer, input.lab);
  return {
    shipment_service: {
      ...shipmentService(input.parcels, input.insuranceCents),
      service_id: input.serviceId,
      pickup_date: input.pickupDate,
      pickup_range: input.pickupRange,
    },
    pickup: toAddress(sender),
    destination: toAddress(recipient),
    additional_information: { reference: input.shipmentId, note: input.note ?? "", content: input.content ?? "Dispositivo elettronico" },
  };
}

// ---------------------------------------------------------------------------
// Costs
// ---------------------------------------------------------------------------

/** What the customer pays: 0 (gratis), the real cost (costo) or the typed price (libero). */
export function customerPrice(mode: PricingMode, costCents: number, freeCents: number | null): number {
  switch (mode) {
    case "gratis":
      return 0;
    case "costo":
      return costCents;
    case "libero":
      return Math.max(0, freeCents ?? 0);
  }
}

/** Customer price − real cost. Negative is allowed (shown, never blocked); null while the cost is unknown. */
export function margin(customerPriceCents: number, costCents: number | null): number | null {
  return costCents === null ? null : customerPriceCents - costCents;
}

// ---------------------------------------------------------------------------
// Quoted services
// ---------------------------------------------------------------------------

export type ServiceBadge = "Preferito" | "Più economico" | "Ritiro prima";

export type RankedService = QuoteService & { badge: ServiceBadge | null; preferred: boolean };

const pickupKey = (s: QuoteService) => (s.pickupDate ? `${s.pickupDate}${s.pickupRange === "PM" ? "1" : "0"}` : "~");

/**
 * Services in price order (stable; the preferred one is not moved), one badge per row:
 * "Preferito" for `preferredId`, "Più economico" for the cheapest, "Ritiro prima" for the cheapest
 * of those with an earlier pickup than the cheapest service (none when the cheapest is also the first).
 */
export function rankServices(services: QuoteService[], preferredId: number | null): RankedService[] {
  const sorted = [...services].sort((a, b) => a.priceTotalCents - b.priceTotalCents);
  const ranked: RankedService[] = sorted.map((s) => ({ ...s, preferred: s.serviceId === preferredId, badge: s.serviceId === preferredId ? "Preferito" : null }));
  if (ranked.length === 0) return ranked;
  if (!ranked[0].badge) ranked[0].badge = "Più economico";
  const earliest = ranked.reduce((min, s) => (pickupKey(s) < min ? pickupKey(s) : min), pickupKey(ranked[0]));
  if (earliest < pickupKey(ranked[0])) {
    const first = ranked.find((s) => pickupKey(s) === earliest && !s.badge);
    if (first) first.badge = "Ritiro prima";
  }
  return ranked;
}

// ---------------------------------------------------------------------------
// Credit (UX §5.7)
// ---------------------------------------------------------------------------

/** "Credito basso" below this when there is no cost history yet (about 3 cheap shipments). */
export const LOW_CREDIT_FALLBACK_CENTS = 1500;

export type CreditLevel = "ok" | "basso" | "esaurito";

/**
 * esaurito at 0; basso under 3 × the average real cost (the fallback without an average);
 * `shipmentsLeft` ("Basta per circa N spedizioni.") only with at least 3 costs in the average.
 */
export function creditLevel(
  creditCents: number,
  average: { cents: number; samples: number } | null = null,
): { level: CreditLevel; shipmentsLeft: number | null } {
  const avg = average && average.cents > 0 ? average : null;
  const level: CreditLevel = creditCents <= 0 ? "esaurito" : creditCents < (avg ? avg.cents * 3 : LOW_CREDIT_FALLBACK_CENTS) ? "basso" : "ok";
  const shipmentsLeft = avg && avg.samples >= 3 ? Math.floor(creditCents / avg.cents) : null;
  return { level, shipmentsLeft };
}

// ---------------------------------------------------------------------------
// Job page helpers (UX §5.1–5.4)
// ---------------------------------------------------------------------------

/**
 * Position on the route (UX §5.2): 0 = not booked yet (all dashed, no truck), 1 = Prenotata,
 * 2 = In viaggio, 3 = Consegnata. `error`: drawn in destructive where it stopped.
 */
export function routeStage(s: DisplayStatus, purchased = false): { stage: 0 | 1 | 2 | 3; error: boolean; cancelled: boolean } {
  switch (s) {
    case "bozza":
    case "creata":
      return { stage: 0, error: false, cancelled: false };
    case "pagata":
    case "etichetta_pronta":
      return { stage: 1, error: false, cancelled: false };
    case "in_transito":
      return { stage: 2, error: false, cancelled: false };
    case "consegnata":
      return { stage: 3, error: false, cancelled: false };
    case "errore":
      return { stage: purchased ? 1 : 0, error: true, cancelled: false };
    case "annullata":
      return { stage: 0, error: false, cancelled: true };
  }
}

/** Job statuses from which a pickup still on its way is probably in the lab (UX §5.4). */
const PAST_INTAKE = new Set(["in_diagnosi", "preventivo_inviato", "approvato", "rifiutato", "in_lavorazione", "pronto", "riconsegnato"]);

/**
 * "Segnare il ritiro come consegnato? [Sì]": the id of a paid pickup not delivered yet, when the
 * job is in diagnosis or later; null otherwise.
 */
export function arrivedProposal(jobStatus: string, shipments: { id: string; direction: ShipmentDirection; status: ShipmentStatus }[]): string | null {
  if (!PAST_INTAKE.has(jobStatus)) return null;
  const pickup = shipments.find((s) => s.direction === "ritiro" && (s.status === "pagata" || s.status === "etichetta_pronta"));
  return pickup?.id ?? null;
}

/** "Pronto" follow-up: the job came by courier (intake mode or a pickup shipment) → prepare the return. */
export function returnsByCourier(intakeMode: string, shipments: { direction: ShipmentDirection; status: ShipmentStatus }[]): boolean {
  return intakeMode === "corriere" || shipments.some((s) => s.direction === "ritiro" && s.status !== "annullata");
}

/**
 * Ways out of `errore` after the operator checked on Paccofacile (each writes a timeline note):
 * - no Paccofacile id: "non_creata" → bozza (the request can be sent again);
 * - with an id: "non_pagata" → creata ("Paga"), "pagata" → pagata (the label is fetched).
 * Cancelling here ("Annulla qui") is always possible and is a separate action.
 */
export type ErrorResolution = "non_creata" | "non_pagata" | "pagata";

export function errorResolutions(s: { status: ShipmentStatus; pfShipmentId: number | null }): ErrorResolution[] {
  if (s.status !== "errore") return [];
  return s.pfShipmentId ? ["non_pagata", "pagata"] : ["non_creata"];
}

/**
 * Operator-only cost line (UX §6.1): "Costo 6,79 € a carico di Dataflow." (gratis),
 * "Costo 6,79 €, al cliente 6,79 €." (al costo), "Costo 6,79 €, al cliente 10,00 €, margine +3,21 €."
 * (prezzo libero). `negative` marks a margin below zero (shown in destructive). Never public.
 */
export function pricingLine(
  mode: PricingMode,
  costCents: number,
  customerCents: number,
  euro: (cents: number) => string,
): { text: string; margin: string | null; negative: boolean } {
  const cost = `Costo ${euro(costCents)}`;
  if (mode === "gratis") return { text: `${cost} a carico di Dataflow.`, margin: null, negative: false };
  if (mode === "costo") return { text: `${cost}, al cliente ${euro(customerCents)}.`, margin: null, negative: false };
  const m = customerCents - costCents;
  return { text: `${cost}, al cliente ${euro(customerCents)}, margine`, margin: `${m < 0 ? "−" : "+"}${euro(Math.abs(m))}`, negative: m < 0 };
}

/**
 * Accessible name of a carrier row (UX §13): "GLS, ritiro mercoledì 9 dicembre mattina, consegna in
 * 2 giorni, 6,79 euro, più economico".
 */
export function serviceSpokenName(
  s: { carrier: string; name: string; pickupDate: string | null; pickupRange: PickupRange | null; deliveryDays: number | null; priceTotalCents: number; badge: string | null },
  longDay: (key: string) => string,
): string {
  const parts = [s.carrier === s.name || !s.name ? s.carrier : `${s.carrier} ${s.name}`];
  if (s.pickupDate) parts.push(`ritiro ${longDay(s.pickupDate)}${s.pickupRange ? ` ${PICKUP_RANGE_LABELS[s.pickupRange]}` : ""}`);
  if (s.deliveryDays) parts.push(deliveryText(s.deliveryDays));
  const euros = Math.floor(s.priceTotalCents / 100);
  const cents = s.priceTotalCents % 100;
  parts.push(cents ? `${euros},${String(cents).padStart(2, "0")} euro` : `${euros} euro`);
  if (s.badge) parts.push(s.badge.toLowerCase());
  return parts.join(", ");
}

/** "consegna in 1 giorno" / "consegna in 2 giorni". */
export function deliveryText(days: number): string {
  return `consegna in ${days} ${days === 1 ? "giorno" : "giorni"}`;
}
