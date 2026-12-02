import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { getSessionUser } from "@/lib/session";
import { checkSerial } from "@/server/devices";
import { toSerialCheckDto } from "@/server/intake";

/** GET /api/devices/check?serial= → JSON `SerialCheckDto` (session required, 401 otherwise). */
export async function GET(request: NextRequest) {
  // Same check as requireUser(), but an API answers 401 instead of redirecting to /login.
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "Non autenticato" }, { status: 401 });
  const serial = (request.nextUrl.searchParams.get("serial") ?? "").slice(0, 200);
  return Response.json(toSerialCheckDto(checkSerial(getDb(), serial)), {
    headers: { "Cache-Control": "no-store" },
  });
}
