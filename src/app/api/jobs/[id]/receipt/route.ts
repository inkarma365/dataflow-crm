import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { job } from "@/db/schema";
import { parseCopies, receiptFilename } from "@/domain/documents";
import { getSessionUser } from "@/lib/session";
import { renderReceipt } from "@/pdf/receipt";
import { jsonError, renderPdf } from "@/server/pdf-response";

export const runtime = "nodejs";

/** GET /api/jobs/<id>/receipt?copie=entrambe|cliente|laboratorio → A4 intake receipt, inline. Session required. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSessionUser())) return jsonError(401, "Non autenticato");
  const { id } = await params;
  const db = getDb();
  const row = db.select({ code: job.code }).from(job).where(eq(job.id, id)).get();
  if (!row) return jsonError(404, "Pratica non trovata");
  const copies = parseCopies(new URL(req.url).searchParams.get("copie"));
  return renderPdf(() => renderReceipt(db, id, { copies }), receiptFilename(row.code), "receipt");
}
