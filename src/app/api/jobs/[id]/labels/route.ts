import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { job } from "@/db/schema";
import { labelsFilename } from "@/domain/documents";
import { getSessionUser } from "@/lib/session";
import { renderLabels } from "@/pdf/labels";
import { jsonError, renderPdf } from "@/server/pdf-response";

export const runtime = "nodejs";

/** GET /api/jobs/<id>/labels → A4 sheet of cut-out device labels, inline. Session required. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSessionUser())) return jsonError(401, "Non autenticato");
  const { id } = await params;
  const db = getDb();
  const row = db.select({ code: job.code }).from(job).where(eq(job.id, id)).get();
  if (!row) return jsonError(404, "Pratica non trovata");
  return renderPdf(() => renderLabels(db, id), labelsFilename(row.code), "labels");
}
