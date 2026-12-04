import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { job, shipment } from "@/db/schema";
import { getSessionUser } from "@/lib/session";
import { jsonError } from "@/server/pdf-response";
import { labelAbsPath } from "@/server/shipments";

export const runtime = "nodejs";

const NOT_AVAILABLE = "Etichetta non disponibile";

/**
 * GET /api/spedizioni/<id>/etichetta[?i=<n>] → the label PDF saved from Paccofacile, inline.
 * Session required (operators only; the customer gets it only as an email attachment).
 * Default: the LDV document, else the first one; `i` picks another document by index.
 * 404 when the shipment has no label (not ready yet, or removed by the 90-day retention).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSessionUser())) return jsonError(401, "Non autenticato");
  const { id } = await params;
  const row = getDb()
    .select({ files: shipment.labelFiles, purgedAt: shipment.labelPurgedAt, code: job.code })
    .from(shipment)
    .innerJoin(job, eq(job.id, shipment.jobId))
    .where(eq(shipment.id, id))
    .get();
  if (!row) return jsonError(404, "Spedizione non trovata");
  if (row.purgedAt || row.files.length === 0) return jsonError(404, NOT_AVAILABLE);

  const i = new URL(req.url).searchParams.get("i");
  const index = i !== null && /^\d{1,2}$/.test(i) ? Number(i) : null;
  const file =
    index !== null ? row.files[index] : (row.files.find((f) => f.kind.toUpperCase() === "LABEL_LDV") ?? row.files[0]);
  const abs = file ? labelAbsPath(file) : null;
  if (!abs) return jsonError(404, NOT_AVAILABLE);
  let buf: Buffer;
  try {
    buf = readFileSync(abs);
  } catch {
    return jsonError(404, NOT_AVAILABLE);
  }
  const suffix = index !== null && index > 0 ? `-${index + 1}` : "";
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(buf.length),
      "Content-Disposition": `inline; filename="etichetta-${row.code}${suffix}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
