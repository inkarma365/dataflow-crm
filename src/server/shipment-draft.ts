/**
 * The intake's "Salva e richiedi ritiro" (UX §3.1–3.4): the pickup `bozza` written inside the
 * `createJob` transaction. Kept apart from `shipments.ts` (which imports the job modules) so
 * `jobs.ts` can use it without an import cycle; no Paccofacile call here, so the job is saved
 * even when Paccofacile is down.
 */
import type { Db } from "@/db/client";
import { shipment, type customer } from "@/db/schema";
import { emptyAddressParts, type AddressParts, type ShipmentParty } from "@/domain/address";
import { parcelsForJob, partiesFor, type Parcel } from "@/domain/shipping";
import { getSettings } from "@/server/settings";

/** The customer as a shipment party (snapshot; validated for couriers at quote and confirmation). */
export function customerParty(c: typeof customer.$inferSelect): ShipmentParty {
  const parts: AddressParts = c.addressParts ?? emptyAddressParts();
  return {
    ...parts,
    name: (c.kind === "azienda" && c.companyName ? c.companyName : c.name).trim(),
    phone: c.phone ?? "",
    email: c.email?.trim() || null,
  };
}

export type PickupDraftInput = {
  /** From the intake block; the devices' presets when missing. */
  parcels?: Parcel[];
  insuranceCents?: number | null;
  /** The carrier of the preview quote, preselected in the sheet. */
  serviceId?: number | null;
};

/** Inserts the pickup `bozza` of a new job (pricing from the settings' default for pickups). */
export function insertPickupDraft(
  tx: Db,
  a: { jobId: string; customer: typeof customer.$inferSelect; deviceTypes: string[]; pickup: PickupDraftInput; byUserId: string; now: Date },
): string {
  const settings = getSettings(tx).shipping;
  const parcels = a.pickup.parcels?.length ? a.pickup.parcels : parcelsForJob(a.deviceTypes.map((type) => ({ type })), settings.parcelPresets);
  const { sender, recipient } = partiesFor("ritiro", customerParty(a.customer), settings.lab);
  const id = crypto.randomUUID();
  tx.insert(shipment)
    .values({
      id,
      jobId: a.jobId,
      direction: "ritiro",
      status: "bozza",
      environment: settings.environment,
      serviceId: a.pickup.serviceId ?? null,
      sender,
      recipient,
      parcels,
      insuranceCents: a.pickup.insuranceCents || null,
      pricingMode: settings.defaultPricing.ritiro,
      customerPriceCents: 0,
      createdById: a.byUserId,
      createdAt: a.now,
      updatedAt: a.now,
    })
    .run();
  return id;
}
