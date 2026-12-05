/** The shipment as the job page sees it: internal, so cost and margin are included. */
import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { shipment } from "@/db/schema";
import type { ShipmentParty } from "@/domain/address";
import type { ShippingTemplateKey } from "@/domain/defaults";
import {
  customerEmailKind,
  DIRECTION_LABELS,
  displayStatus,
  margin,
  nextAction,
  SHIPMENT_STATUSES,
  type DisplayStatus,
  type NextActionKey,
  type Parcel,
  type PickupRange,
  type PricingMode,
  type ShipmentDirection,
  type ShipmentStatus,
  type ShippingEnvironment,
} from "@/domain/shipping";
import { trackingUrl } from "@/domain/tracking-links";
import type { Deps } from "@/server/deps";
import { isShipmentBusy, type Shipment } from "./core";
import { shipmentWhatsAppUrl } from "./messages";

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

/** The view returned by a request, with its WhatsApp link. */
export function viewOf(db: Db, s: Shipment, deps: Deps): ShipmentView {
  const now = deps.now();
  return toShipmentView(s, now, shipmentWhatsAppUrl(db, s, deps.baseUrl, now));
}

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
