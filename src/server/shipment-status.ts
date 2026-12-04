import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { note, shipment } from "@/db/schema";
import type { Status } from "@/domain/status";

/**
 * Shipments that follow the job status, called inside the status transaction (status.ts), like
 * event-cleanup.ts (kept apart from shipments.ts to avoid an import cycle through events.ts):
 * - riconsegnato: the return shipment already paid (label pending or ready) is delivered;
 * - annullato: drafts never sent to Paccofacile are cancelled (not one whose `save` is in flight:
 *   that request ends as `creata`, and `buy` refuses a closed job). Paid shipments stay as they are
 *   (a refund is asked on Paccofacile) and the label worker skips cancelled jobs.
 * One timeline note per change. Returns how many shipments changed.
 */
export function applyJobStatusToShipments(tx: Db, jobId: string, to: Status, now: Date, byUserId: string): number {
  if (to === "riconsegnato") {
    const ids = tx
      .select({ id: shipment.id })
      .from(shipment)
      .where(and(eq(shipment.jobId, jobId), eq(shipment.direction, "ritorno"), inArray(shipment.status, ["pagata", "etichetta_pronta"])))
      .all()
      .map((r) => r.id);
    if (ids.length === 0) return 0;
    tx.update(shipment)
      .set({ status: "consegnata", deliveredAt: now, labelNextAttemptAt: null, updatedAt: now })
      .where(inArray(shipment.id, ids))
      .run();
    tx.insert(note).values({ id: crypto.randomUUID(), jobId, authorId: byUserId, body: "Spedizione al cliente segnata come consegnata", createdAt: now }).run();
    return ids.length;
  }
  if (to === "annullato") {
    const ids = tx
      .select({ id: shipment.id })
      .from(shipment)
      .where(and(eq(shipment.jobId, jobId), eq(shipment.status, "bozza"), isNull(shipment.saveStartedAt)))
      .all()
      .map((r) => r.id);
    if (ids.length === 0) return 0;
    tx.update(shipment).set({ status: "annullata", labelNextAttemptAt: null, updatedAt: now }).where(inArray(shipment.id, ids)).run();
    const body = ids.length === 1 ? "Bozza di spedizione annullata con la pratica" : `${ids.length} bozze di spedizione annullate con la pratica`;
    tx.insert(note).values({ id: crypto.randomUUID(), jobId, authorId: byUserId, body, createdAt: now }).run();
    return ids.length;
  }
  return 0;
}
