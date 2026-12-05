/** The `bozza` of a job's shipment, before anything is sent to Paccofacile. */
import { asc, eq } from "drizzle-orm";
import { z } from "@/lib/zod-it";
import type { Db } from "@/db/client";
import { device, jobDevice, shipment } from "@/db/schema";
import { parcelsForJob, PRICING_MODES, type ShipmentDirection } from "@/domain/shipping";
import { isTerminal } from "@/domain/status";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { JOB_CLOSED } from "@/server/job-edit";
import { getSettings } from "@/server/settings";
import { customerParty } from "@/server/shipment-draft";
import { isShipmentBusy, loadJob, update, type Shipment } from "./core";
import { directionInput, idInput, insuranceInput, MAX_PRICE_CENTS, parcelsInput } from "./inputs";
import { partyRoute } from "./quotes";
import { viewOf, type ShipmentView } from "./view";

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

/** A shipment that is (or may be) on Paccofacile and not finished: a second one would book twice. */
function isActive(s: Shipment): boolean {
  if (s.status === "bozza") return !!s.saveStartedAt || isShipmentBusy(s.id);
  return s.status === "creata" || s.status === "pagata" || s.status === "etichetta_pronta" || s.status === "errore";
}

export const ALREADY_ACTIVE: Record<ShipmentDirection, string> = {
  ritiro: "Questa pratica ha già un ritiro in corso: aprilo dalla scheda Spedizioni, oppure annullalo prima di richiederne un altro.",
  ritorno: "Questa pratica ha già una spedizione al cliente in corso: aprila dalla scheda Spedizioni, oppure annullala prima di prepararne un'altra.",
};
