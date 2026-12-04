import { getSessionUser } from "@/lib/session";
import { getDeps } from "./deps";
import { placesLimiter, type autocompleteRequest } from "./places";

/** Shared body of the `/api/places/*` GET handlers: session (401 JSON), then the request, never cached. */
export async function placesRoute(req: Request, handle: typeof autocompleteRequest): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "Non autenticato" }, { status: 401, headers });
  const { status, body } = await handle(new URL(req.url).searchParams, { userId: user.id, client: getDeps().places, allow: placesLimiter(), now: Date.now() });
  return Response.json(body, { status, headers });
}
