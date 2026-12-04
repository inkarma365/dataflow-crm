import { getSessionUser } from "@/lib/session";
import { getDeps } from "./deps";
import { placesLimiter, type autocompleteRequest } from "./places";

/** Largest JSON body accepted: a 120-character query or a place id, plus the session token. */
const BODY_MAX = 2048;

/**
 * Shared body of the `/api/places/*` POST handlers: session (401 JSON), then the request, never
 * cached. The typed address travels in the JSON body, not in the URL, so it never reaches the
 * access log (nginx logs `$request_uri` with its query).
 */
export async function placesRoute(req: Request, handle: typeof autocompleteRequest): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "Non autenticato" }, { status: 401, headers });
  const params = await bodyParams(req);
  if (!params) return Response.json({ error: "Richiesta non valida" }, { status: 400, headers });
  const { status, body } = await handle(params, { userId: user.id, client: getDeps().places, allow: placesLimiter(), now: Date.now() });
  return Response.json(body, { status, headers });
}

/** The JSON body `{ q?, id?, s }` as search params (string values only), or null when invalid. */
export async function bodyParams(req: Request): Promise<URLSearchParams | null> {
  // a declared length over the limit is refused before reading the body
  if (Number(req.headers.get("content-length") ?? 0) > BODY_MAX) return null;
  const text = await req.text().catch(() => "");
  if (!text || text.length > BODY_MAX) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(data)) if ((k === "q" || k === "id" || k === "s") && typeof v === "string") params.set(k, v);
  return params;
}
