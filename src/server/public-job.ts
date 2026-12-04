import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, device, job, jobDevice, shipment, statusEvent } from "@/db/schema";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import type { Settings } from "@/domain/defaults";
import { deviceTypeLabel } from "@/domain/intake";
import { romeDateKey } from "@/domain/rome-time";
import { expectedDelivery } from "@/domain/shipment-list";
import { displayStatus, type PickupRange, type ShipmentDirection, type ShippingEnvironment } from "@/domain/shipping";
import type { Status } from "@/domain/status";
import { trackingUrl } from "@/domain/tracking-links";
import { getSettings } from "@/server/settings";

/** Public tokens are 32 random bytes in base64url (43 chars); anything else is not looked up. */
const TOKEN_RE = /^[\w-]{20,100}$/;

export function isPublicToken(token: string): boolean {
  return TOKEN_RE.test(token);
}

/**
 * What the customer page may say about a booked shipment (UX §10.1), field by field. Never: addresses
 * or contacts, cost, price, margin, the label (it carries the customer's data: email only), ids.
 */
export type PublicShipment = {
  direction: ShipmentDirection;
  state: "prenotata" | "in_viaggio" | "consegnata";
  carrier: string | null;
  /** Rome day `YYYY-MM-DD`. */
  pickupDate: string | null;
  pickupRange: PickupRange | null;
  /** Expected delivery day, while still ahead and not delivered. */
  expectedDelivery: string | null;
  tracking: { number: string; url: string | null }[];
  /** A pickup whose label the customer prints: sent by email, or still to arrive. */
  labelByEmail: "inviata" | "in_arrivo" | null;
};

export type PublicJob = {
  code: string;
  workspace: Workspace;
  workspaceLabel: string;
  status: Status;
  statusChangedAt: Date;
  createdAt: Date;
  devices: { type: string; brand: string | null; model: string | null }[];
  /** Oldest first; `revised` marks a revised quote (preventivo_inviato → preventivo_inviato). */
  timeline: { status: Status; at: Date; revised: boolean }[];
  /** A quote was ever sent: the page keeps the quote panel mounted (outcome messages survive). */
  hasQuote: boolean;
  /**
   * Shown while the quote awaits an answer, or once the current version has one.
   * `response` carries no name, IP or channel.
   */
  quote: {
    amountCents: number;
    /** "di cui spedizione": what the customer pays for shipping, never costs; null without shipping. */
    shippingCents: number | null;
    description: string;
    version: number;
    sentAt: Date | null;
    canRespond: boolean;
    response: { decision: "approvato" | "rifiutato"; at: Date } | null;
  } | null;
  /** Shipments bought and not cancelled, oldest first. */
  shipments: PublicShipment[];
  company: Pick<Settings["company"], "name" | "legalName" | "vat" | "address" | "phone" | "email" | "website">;
};

/** Paid shipments of the job, in the current environment (test purchases never reach a customer once live). */
function publicShipments(db: Db, jobId: string, environment: ShippingEnvironment, hasEmail: boolean, now: Date): PublicShipment[] {
  const today = romeDateKey(now);
  return db
    .select({
      direction: shipment.direction,
      status: shipment.status,
      carrier: shipment.carrier,
      pickupDate: shipment.pickupDate,
      pickupRange: shipment.pickupRange,
      trackingNumbers: shipment.trackingNumbers,
      quoteSnapshot: shipment.quoteSnapshot,
      printerRequired: shipment.printerRequired,
      customerLabelSentAt: shipment.customerLabelSentAt,
    })
    .from(shipment)
    .where(and(eq(shipment.jobId, jobId), eq(shipment.environment, environment), inArray(shipment.status, ["pagata", "etichetta_pronta", "consegnata"])))
    .orderBy(asc(shipment.createdAt), asc(sql`rowid`))
    .all()
    .map((s) => {
      const shown = displayStatus(s, now);
      const state = shown === "consegnata" ? "consegnata" : shown === "in_transito" ? "in_viaggio" : "prenotata";
      const expected = state === "consegnata" ? null : expectedDelivery(s.pickupDate, s.quoteSnapshot);
      const printsIt = s.direction === "ritiro" && s.printerRequired && state === "prenotata";
      return {
        direction: s.direction,
        state,
        carrier: s.carrier,
        pickupDate: s.pickupDate,
        pickupRange: s.pickupRange,
        expectedDelivery: expected && expected >= today ? expected : null,
        tracking: s.trackingNumbers.map((n) => ({ number: n, url: trackingUrl(s.carrier, n) })),
        labelByEmail: !printsIt ? null : s.customerLabelSentAt ? "inviata" : hasEmail ? "in_arrivo" : null,
      };
    });
}

/**
 * Everything the customer page `/s/<token>` may show, and nothing else: code, workspace,
 * device type/brand/model, status history with dates, the quote, booked shipments (`PublicShipment`)
 * and the company contacts.
 * No ids, serials, secret, notes, problem description, customer contacts or operator names.
 */
export function loadPublicJob(db: Db, token: string, now: Date = new Date()): PublicJob | null {
  if (!isPublicToken(token)) return null;
  const j = db.select().from(job).where(eq(job.publicToken, token)).get();
  if (!j) return null;

  const devices = db
    .select({ type: device.type, brand: device.brand, model: device.model })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(eq(jobDevice.jobId, j.id))
    .orderBy(asc(jobDevice.position))
    .all()
    .map((d) => ({ type: deviceTypeLabel(d.type), brand: d.brand, model: d.model }));

  const timeline = db
    .select({ from: statusEvent.from, to: statusEvent.to, at: statusEvent.at })
    .from(statusEvent)
    .where(eq(statusEvent.jobId, j.id))
    .orderBy(asc(statusEvent.at), asc(sql`rowid`)) // rowid: insertion order for equal timestamps
    .all()
    .map((e) => ({ status: e.to, at: e.at, revised: e.from === e.to }));

  const answered = j.quoteResponse && j.quoteResponse.version === j.quoteVersion ? j.quoteResponse : null;
  const canRespond = j.status === "preventivo_inviato" && !answered;
  const quote =
    j.quoteVersion > 0 && j.quoteAmountCents != null && (canRespond || answered)
      ? {
          amountCents: j.quoteAmountCents,
          shippingCents: j.quoteShippingCents || null,
          description: j.quoteDescription ?? "",
          version: j.quoteVersion,
          sentAt: j.quoteSentAt,
          canRespond,
          response: answered ? { decision: answered.decision, at: new Date(answered.at) } : null,
        }
      : null;

  const settings = getSettings(db);
  const c = settings.company;
  // only whether the customer has an email: the address itself never leaves the server
  const hasEmail = !!db.select({ email: customer.email }).from(customer).where(eq(customer.id, j.customerId)).get()?.email?.trim();
  return {
    code: j.code,
    workspace: j.workspace,
    workspaceLabel: WORKSPACES[j.workspace].label,
    status: j.status,
    statusChangedAt: j.statusChangedAt,
    createdAt: j.createdAt,
    devices,
    timeline,
    hasQuote: j.quoteVersion > 0,
    quote,
    shipments: publicShipments(db, j.id, settings.shipping.environment, hasEmail, now),
    company: {
      name: c.name,
      legalName: c.legalName,
      vat: c.vat,
      address: c.address,
      phone: c.phone,
      email: c.email,
      website: c.website,
    },
  };
}
