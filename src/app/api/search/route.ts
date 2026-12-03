import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { searchAll } from "@/server/search";

/**
 * GET /api/search?q=…[&open=1] → SearchResult (⌘K; `open=1`: non-terminal jobs only). A route handler, not a server action: server
 * actions run one at a time per tab, so search would queue behind a slow mutation.
 */
export async function GET(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!(await getSessionUser())) return Response.json({ error: "Non autenticato" }, { status: 401, headers });
  const sp = new URL(req.url).searchParams;
  return Response.json(searchAll(getDb(), sp.get("q") ?? "", { openOnly: sp.get("open") === "1" }), { headers });
}
