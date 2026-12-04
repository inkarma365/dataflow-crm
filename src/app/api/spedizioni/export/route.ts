import { getDb } from "@/db/client";
import { romeDateKey } from "@/domain/rome-time";
import { parseMonth } from "@/domain/shipment-list";
import { getSessionUser } from "@/lib/session";
import { jsonError } from "@/server/pdf-response";
import { getSettings } from "@/server/settings";
import { monthCsv } from "@/server/shipment-list";

export const runtime = "nodejs";

/**
 * GET /api/spedizioni/export[?mese=YYYY-MM] → the month's purchases of the current environment as
 * CSV (default: this month). Session required: it carries costs and margins.
 */
export async function GET(req: Request) {
  if (!(await getSessionUser())) return jsonError(401, "Non autenticato");
  const asked = new URL(req.url).searchParams.get("mese");
  const month = asked === null ? romeDateKey(new Date()).slice(0, 7) : parseMonth(asked);
  if (!month) return jsonError(400, "Mese non valido");
  const db = getDb();
  const environment = getSettings(db).shipping.environment;
  const suffix = environment === "sandbox" ? "-prova" : "";
  return new Response(monthCsv(db, month, environment), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="spedizioni-${month}${suffix}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
