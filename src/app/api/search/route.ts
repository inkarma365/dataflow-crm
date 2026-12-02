import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { searchAll } from "@/server/search";

/**
 * GET /api/search?q=… → SearchResult (⌘K). A route handler, not a server action: server
 * actions run one at a time per tab, so search would queue behind a slow mutation.
 */
export async function GET(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!(await getSessionUser())) return Response.json({ error: "Non autenticato" }, { status: 401, headers });
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return Response.json(searchAll(getDb(), q), { headers });
}
