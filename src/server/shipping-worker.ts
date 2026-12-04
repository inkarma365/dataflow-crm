import { rmSync } from "node:fs";
import { and, asc, eq, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { job, shipment } from "@/db/schema";
import type { Deps } from "@/server/deps";
import { labelAbsPath, recoverInterruptedShipments, workerLabelAttempt } from "@/server/shipments";

/**
 * In-process label worker (started by instrumentation.ts, Node runtime, unless SHIPPING_WORKER=off).
 * Every 2 minutes:
 * - interrupted purchases (a marker without its result and no running request) → `errore`;
 * - due label / tracking attempts (`labelNextAttemptAt <= now`) for paid shipments, skipping
 *   cancelled jobs (no download, no email);
 * - retention: label PDFs deleted 90 days after delivery or cancellation (`labelPurgedAt`).
 * The timer is unref'd and a tick never overlaps the previous one.
 */
export const SHIPPING_WORKER_INTERVAL_MS = 2 * 60_000;
export const LABEL_RETENTION_DAYS = 90;
/** Attempts per tick: a backlog drains over a few ticks instead of one long burst. */
const BATCH = 20;

export type ShippingTickResult = { recovered: number; attempted: number; purged: number };

/** Paid shipments whose next label / tracking attempt is due, oldest first, jobs not cancelled. */
function dueShipments(db: Db, now: Date): string[] {
  return db
    .select({ id: shipment.id })
    .from(shipment)
    .innerJoin(job, eq(job.id, shipment.jobId))
    .where(
      and(
        ne(job.status, "annullato"),
        isNotNull(shipment.pfShipmentId),
        isNull(shipment.labelPurgedAt),
        lte(shipment.labelNextAttemptAt, now),
        or(
          eq(shipment.status, "pagata"),
          and(eq(shipment.status, "etichetta_pronta"), sql`json_array_length(${shipment.trackingNumbers}) = 0`),
        ),
      ),
    )
    .orderBy(asc(shipment.labelNextAttemptAt))
    .limit(BATCH)
    .all()
    .map((r) => r.id);
}

/**
 * Deletes the label PDFs of shipments delivered or cancelled more than 90 days ago. A cancelled
 * shipment has no own date: its last update is the cancellation. Recipients' snapshots stay, like
 * the rest of the job.
 */
export function purgeOldLabels(db: Db, now: Date): number {
  const limit = new Date(now.getTime() - LABEL_RETENTION_DAYS * 24 * 60 * 60_000);
  const rows = db
    .select()
    .from(shipment)
    .where(
      and(
        isNull(shipment.labelPurgedAt),
        sql`json_array_length(${shipment.labelFiles}) > 0`,
        or(
          and(eq(shipment.status, "consegnata"), lte(sql`coalesce(${shipment.deliveredAt}, ${shipment.updatedAt})`, limit.getTime())),
          and(eq(shipment.status, "annullata"), lte(shipment.updatedAt, limit)),
        ),
      ),
    )
    .all();
  for (const r of rows) {
    for (const f of r.labelFiles) {
      const abs = labelAbsPath(f);
      if (abs) rmSync(abs, { force: true });
    }
  }
  if (rows.length) {
    db.update(shipment)
      .set({ labelFiles: [], labelPurgedAt: now })
      .where(inArray(shipment.id, rows.map((r) => r.id)))
      .run();
  }
  return rows.length;
}

/** One worker cycle. Errors of a single shipment are logged and do not stop the others. */
export async function shippingTick(db: Db, deps: Deps): Promise<ShippingTickResult> {
  const now = deps.now();
  const recovered = recoverInterruptedShipments(db, now);
  let attempted = 0;
  const due = dueShipments(db, now);
  if (due.length) {
    let client: ReturnType<Deps["shipping"]> = null;
    try {
      client = deps.shipping(db);
    } catch (e) {
      console.error("[shipping-worker] Paccofacile non disponibile:", e instanceof Error ? e.message : e);
    }
    if (client) {
      for (const id of due) {
        try {
          if (await workerLabelAttempt(db, id, client, deps)) attempted++;
        } catch (e) {
          console.error(`[shipping-worker] spedizione ${id}:`, e instanceof Error ? e.message : e);
        }
      }
    }
  }
  const purged = purgeOldLabels(db, deps.now());
  return { recovered, attempted, purged };
}

type WorkerState = { timer: ReturnType<typeof setInterval>; running: boolean };
const KEY = Symbol.for("dataflow.shippingWorker");

/**
 * Starts the timer once per process (globalThis: HMR and bundles share it). Returns a stop
 * function (tests). A tick still running when the next one is due is skipped.
 */
export function startShippingWorker(getDb: () => Db, getDeps: () => Deps, intervalMs = SHIPPING_WORKER_INTERVAL_MS): () => void {
  const g = globalThis as { [KEY]?: WorkerState };
  const stop = () => {
    const w = g[KEY];
    if (w) clearInterval(w.timer);
    delete g[KEY];
  };
  if (g[KEY]) return stop;
  const state: WorkerState = {
    running: false,
    timer: setInterval(() => {
      if (state.running) return;
      state.running = true;
      shippingTick(getDb(), getDeps())
        .catch((e) => console.error("[shipping-worker]", e instanceof Error ? e.message : e))
        .finally(() => {
          state.running = false;
        });
    }, intervalMs),
  };
  state.timer.unref?.();
  g[KEY] = state;
  return stop;
}
