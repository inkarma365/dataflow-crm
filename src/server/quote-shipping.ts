/**
 * The return not requested yet, priced for the quote (UX §6.2): the preferred courier's quote, else
 * the cheapest, with the parcels of the pickup (or of the job's devices). No write.
 */
import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { device, jobDevice, shipment } from "@/db/schema";
import { parcelsForQuote } from "@/domain/parcel-presets";
import { parcelsForJob } from "@/domain/shipping";
import type { Deps } from "@/server/deps";
import { UserError } from "@/server/errors";
import { getSettings } from "@/server/settings";
import { quoteShipment } from "@/server/shipments";

export const ESTIMATE_NO_SERVICE = "Nessun corriere disponibile per la stima: scrivi l'importo";

export async function estimateReturnShipping(db: Db, jobId: string, deps: Deps): Promise<{ cents: number; carrier: string }> {
  const pickup = db
    .select({ direction: shipment.direction, status: shipment.status, parcels: shipment.parcels })
    .from(shipment)
    .where(eq(shipment.jobId, jobId))
    .orderBy(asc(shipment.createdAt), asc(sql`rowid`))
    .all()
    .find((s) => s.direction === "ritiro" && s.status !== "annullata");
  let parcels = pickup?.parcels ?? [];
  if (parcels.length === 0) {
    const devices = db
      .select({ type: device.type })
      .from(jobDevice)
      .innerJoin(device, eq(device.id, jobDevice.deviceId))
      .where(eq(jobDevice.jobId, jobId))
      .all();
    parcels = parcelsForJob(devices, getSettings(db).shipping.parcelPresets);
  }
  const quote = await quoteShipment(db, { jobId, direction: "ritorno", parcels: parcelsForQuote(parcels) ?? parcels, insuranceCents: null }, deps);
  const best = quote.services.find((s) => s.preferred) ?? [...quote.services].sort((a, b) => a.priceTotalCents - b.priceTotalCents)[0];
  if (!best) throw new UserError(ESTIMATE_NO_SERVICE);
  return { cents: best.priceTotalCents, carrier: best.carrier };
}
